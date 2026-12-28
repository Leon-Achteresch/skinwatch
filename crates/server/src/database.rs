use std::error::Error as _;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use chrono::{DateTime, NaiveDate, Utc};
use skinwatch_core::types::{PricePoint, UnixMs};
use skinwatch_engine::{ARCHIVE_REFUSED, ArchivedPrices, EngineError, Price, PriceArchive};
use tokio::sync::Mutex;
use tokio::time::timeout;
use tokio_postgres::{Client, Config, Error, NoTls};

const CONNECT_LIMIT: Duration = Duration::from_secs(5);
const SETUP_LIMIT: Duration = Duration::from_secs(30);
const WRITE_LIMIT: Duration = Duration::from_secs(90);
const MIGRATION_LOCK: i64 = 0x736b_696e_7761;

const SESSION: &str = "SET timezone TO 'UTC'; SET statement_timeout TO '60s'";

const MIGRATIONS: [&str; 1] = ["
    CREATE TABLE skinwatch.items (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        name text NOT NULL UNIQUE
    );
    CREATE TABLE skinwatch.markets (
        id smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        name text NOT NULL UNIQUE,
        updated_at timestamptz NOT NULL,
        fetched_at timestamptz NOT NULL
    );
    CREATE TABLE skinwatch.prices (
        item_id integer NOT NULL REFERENCES skinwatch.items,
        market_id smallint NOT NULL REFERENCES skinwatch.markets,
        ask_cents integer,
        ask_count integer,
        bid_cents integer,
        bid_count integer,
        checked_at timestamptz,
        PRIMARY KEY (market_id, item_id)
    ) WITH (fillfactor = 80);
    CREATE TABLE skinwatch.history (
        item_id integer NOT NULL REFERENCES skinwatch.items,
        day date NOT NULL,
        asks integer[] NOT NULL,
        bids integer[] NOT NULL,
        PRIMARY KEY (item_id, day)
    );
"];

const CLOSE_TO_OTHERS: &str = "
    REVOKE ALL ON SCHEMA skinwatch FROM PUBLIC;
    REVOKE ALL ON ALL TABLES IN SCHEMA skinwatch FROM PUBLIC;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA skinwatch FROM PUBLIC;
    DO $$
    DECLARE
        name text;
    BEGIN
        FOR name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
            EXECUTE format('REVOKE ALL ON SCHEMA skinwatch FROM %I', name);
            EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA skinwatch FROM %I', name);
            EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA skinwatch FROM %I', name);
        END LOOP;
        FOR name IN SELECT tablename FROM pg_tables WHERE schemaname = 'skinwatch' LOOP
            EXECUTE format('ALTER TABLE skinwatch.%I ENABLE ROW LEVEL SECURITY', name);
        END LOOP;
    END
    $$;
";

const KEEP_DAY: &str = "
    WITH seen AS MATERIALIZED (
        SELECT p.item_id, p.market_id, p.ask_cents, p.bid_cents
        FROM skinwatch.prices p JOIN skinwatch.markets m ON m.id = p.market_id
        WHERE m.fetched_at::date = $1 AND (p.checked_at IS NULL OR p.checked_at::date = $1)
    )
    INSERT INTO skinwatch.history (item_id, day, asks, bids)
    SELECT item_id, $1, array_agg(ask_cents ORDER BY market_id), array_agg(bid_cents ORDER BY market_id)
    FROM (SELECT DISTINCT item_id FROM seen) AS item
    CROSS JOIN (SELECT generate_series(1, max(id))::smallint AS market_id FROM skinwatch.markets) AS market
    LEFT JOIN seen USING (item_id, market_id)
    GROUP BY item_id
    ON CONFLICT DO NOTHING
";

const ADD_ITEMS: &str = "
    INSERT INTO skinwatch.items (name)
    SELECT fresh.name FROM unnest($1::text[]) AS fresh (name)
    WHERE NOT EXISTS (SELECT 1 FROM skinwatch.items known WHERE known.name = fresh.name)
    ON CONFLICT DO NOTHING
";

const REPLACE_PRICES: &str = "
    WITH fresh AS MATERIALIZED (
        SELECT items.id AS item_id, given.*
        FROM unnest($2::text[], $3::int[], $4::int[], $5::int[], $6::int[], $7::timestamptz[])
            AS given (name, ask_cents, ask_count, bid_cents, bid_count, checked_at)
        JOIN skinwatch.items USING (name)
    ),
    gone AS (
        DELETE FROM skinwatch.prices old
        WHERE market_id = $1 AND NOT EXISTS (SELECT 1 FROM fresh WHERE fresh.item_id = old.item_id)
    )
    INSERT INTO skinwatch.prices (item_id, market_id, ask_cents, ask_count, bid_cents, bid_count, checked_at)
    SELECT item_id, $1, fresh.ask_cents, fresh.ask_count, fresh.bid_cents, fresh.bid_count, fresh.checked_at
    FROM fresh LEFT JOIN (SELECT * FROM skinwatch.prices WHERE market_id = $1) old USING (item_id)
    WHERE old.market_id IS NULL
        OR (old.ask_cents, old.ask_count, old.bid_cents, old.bid_count, old.checked_at)
            IS DISTINCT FROM (fresh.ask_cents, fresh.ask_count, fresh.bid_cents, fresh.bid_count, fresh.checked_at)
    ON CONFLICT (market_id, item_id) DO UPDATE SET
        ask_cents = excluded.ask_cents,
        ask_count = excluded.ask_count,
        bid_cents = excluded.bid_cents,
        bid_count = excluded.bid_count,
        checked_at = excluded.checked_at
";

const LATEST: &str = "
    SELECT i.name, p.ask_cents, p.ask_count, p.bid_cents, p.bid_count, p.checked_at
    FROM skinwatch.prices p JOIN skinwatch.items i ON i.id = p.item_id
    WHERE p.market_id = $1
";

const HISTORY: &str = "
    SELECT (h.day + time '12:00')::timestamptz AS at, m.name, kept.ask_cents, kept.bid_cents
    FROM skinwatch.items i
    JOIN skinwatch.history h ON h.item_id = i.id AND h.day >= $2::timestamptz::date
    CROSS JOIN unnest(h.asks, h.bids) WITH ORDINALITY AS kept (ask_cents, bid_cents, market_id)
    JOIN skinwatch.markets m ON m.id = kept.market_id
    WHERE i.name = $1 AND (kept.ask_cents IS NOT NULL OR kept.bid_cents IS NOT NULL)
    UNION ALL
    SELECT coalesce(p.checked_at, m.fetched_at), m.name, p.ask_cents, p.bid_cents
    FROM skinwatch.items i
    CROSS JOIN skinwatch.markets m
    JOIN skinwatch.prices p ON p.market_id = m.id AND p.item_id = i.id
    WHERE i.name = $1 AND m.fetched_at >= $2
        AND m.fetched_at::date = (SELECT max(fetched_at)::date FROM skinwatch.markets)
        AND (p.checked_at IS NULL OR p.checked_at::date = m.fetched_at::date)
    ORDER BY 1, 2
";

pub struct PriceDatabase {
    config: Config,
    writer: Mutex<Option<Client>>,
    reader: Mutex<Option<Arc<Client>>>,
}

fn failed(error: Error) -> EngineError {
    let message = match (error.as_db_error(), error.source()) {
        (Some(refused), _) => format!("{} ({})", refused.message(), refused.code().code()),
        (None, Some(cause)) => format!("{error}: {cause}"),
        (None, None) => error.to_string(),
    };
    EngineError::new("archive", message)
}

fn not_stored(error: Error) -> EngineError {
    let refused = error
        .code()
        .is_some_and(|state| matches!(&state.code()[..2], "22" | "23" | "54"));
    let error = failed(error);
    if refused {
        EngineError::new(ARCHIVE_REFUSED, error.message)
    } else {
        error
    }
}

fn too_slow() -> EngineError {
    EngineError::new("archive", "Die Antwort dauert zu lange.")
}

fn time(at: UnixMs) -> DateTime<Utc> {
    DateTime::from_timestamp_millis(at).unwrap_or_default()
}

fn small<T: TryInto<i32>>(value: Option<T>) -> Option<i32> {
    value.and_then(|value| value.try_into().ok())
}

fn count(value: Option<i32>) -> Option<u32> {
    value.and_then(|value| value.try_into().ok())
}

impl PriceDatabase {
    pub fn new(mut config: Config) -> Self {
        config
            .application_name("skinwatch")
            .connect_timeout(CONNECT_LIMIT)
            .tcp_user_timeout(Duration::from_secs(30))
            .keepalives_idle(Duration::from_secs(30))
            .keepalives_interval(Duration::from_secs(10))
            .keepalives_retries(3);
        Self {
            config,
            writer: Mutex::default(),
            reader: Mutex::default(),
        }
    }

    async fn connect(&self) -> Result<Client, EngineError> {
        let open = async {
            let (mut client, connection) = self.config.connect(NoTls).await.map_err(failed)?;
            tokio::spawn(connection);
            client.batch_execute(SESSION).await.map_err(failed)?;
            migrate(&mut client).await?;
            Ok(client)
        };
        timeout(SETUP_LIMIT, open).await.map_err(|_| too_slow())?
    }

    async fn reader(&self) -> Result<Arc<Client>, EngineError> {
        let mut reader = self.reader.lock().await;
        if let Some(client) = reader.as_ref().filter(|client| !client.is_closed()) {
            return Ok(Arc::clone(client));
        }
        Ok(Arc::clone(reader.insert(Arc::new(self.connect().await?))))
    }
}

async fn migrate(client: &mut Client) -> Result<(), EngineError> {
    let transaction = client.transaction().await.map_err(failed)?;
    transaction
        .execute("SELECT pg_advisory_xact_lock($1)", &[&MIGRATION_LOCK])
        .await
        .map_err(failed)?;
    transaction
        .batch_execute(
            "SET LOCAL client_min_messages TO warning;
             CREATE SCHEMA IF NOT EXISTS skinwatch;
             CREATE TABLE IF NOT EXISTS skinwatch.migrations (version integer PRIMARY KEY)",
        )
        .await
        .map_err(failed)?;
    let done: i64 = transaction
        .query_one("SELECT count(*) FROM skinwatch.migrations", &[])
        .await
        .map_err(failed)?
        .get(0);
    let done = usize::try_from(done).unwrap_or(usize::MAX);
    if done > MIGRATIONS.len() {
        return Err(EngineError::new(
            "archive",
            "Die Tabellen stammen von einer neueren Skinwatch-Version. Bitte aktualisiere den Server.",
        ));
    }
    if done == MIGRATIONS.len() {
        return transaction.commit().await.map_err(failed);
    }
    for (version, migration) in (1_i32..).zip(MIGRATIONS).skip(done) {
        transaction.batch_execute(migration).await.map_err(failed)?;
        transaction
            .execute("INSERT INTO skinwatch.migrations VALUES ($1)", &[&version])
            .await
            .map_err(failed)?;
    }
    transaction
        .batch_execute(CLOSE_TO_OTHERS)
        .await
        .map_err(failed)?;
    transaction.commit().await.map_err(failed)
}

async fn write(client: &mut Client, prices: &ArchivedPrices) -> Result<(), Error> {
    let updated_at = time(prices.updated_at);
    let fetched_at = time(prices.fetched_at);
    let mut names = Vec::with_capacity(prices.prices.len());
    let mut asks = Vec::with_capacity(names.capacity());
    let mut ask_counts = Vec::with_capacity(names.capacity());
    let mut bids = Vec::with_capacity(names.capacity());
    let mut bid_counts = Vec::with_capacity(names.capacity());
    let mut checked = Vec::with_capacity(names.capacity());
    for (name, price) in prices
        .prices
        .iter()
        .filter(|(name, _)| !name.contains('\0'))
    {
        names.push(&**name);
        asks.push(small(price.ask_cents));
        ask_counts.push(small(price.ask_count));
        bids.push(small(price.bid_cents));
        bid_counts.push(small(price.bid_count));
        checked.push((price.fetched_at != prices.updated_at).then(|| time(price.fetched_at)));
    }

    let transaction = client.transaction().await?;
    let last_day: Option<NaiveDate> = transaction
        .query_one("SELECT max(fetched_at)::date FROM skinwatch.markets", &[])
        .await?
        .get(0);
    if let Some(day) = last_day.filter(|day| *day < fetched_at.date_naive()) {
        transaction.execute(KEEP_DAY, &[&day]).await?;
    }
    let known = transaction
        .query_opt(
            "UPDATE skinwatch.markets SET updated_at = $2, fetched_at = $3 WHERE name = $1 RETURNING id",
            &[&prices.market_id, &updated_at, &fetched_at],
        )
        .await?;
    let market: i16 = match known {
        Some(row) => row.get(0),
        None => transaction
            .query_one(
                "INSERT INTO skinwatch.markets (name, updated_at, fetched_at) VALUES ($1, $2, $3) RETURNING id",
                &[&prices.market_id, &updated_at, &fetched_at],
            )
            .await?
            .get(0),
    };
    transaction.execute(ADD_ITEMS, &[&names]).await?;
    transaction
        .execute(
            REPLACE_PRICES,
            &[
                &market,
                &names,
                &asks,
                &ask_counts,
                &bids,
                &bid_counts,
                &checked,
            ],
        )
        .await?;
    transaction.commit().await
}

#[async_trait]
impl PriceArchive for PriceDatabase {
    async fn store(&self, prices: &ArchivedPrices) -> Result<(), EngineError> {
        let mut writer = self.writer.lock().await;
        let mut client = match writer.take().filter(|client| !client.is_closed()) {
            Some(client) => client,
            None => self.connect().await?,
        };
        let result = timeout(WRITE_LIMIT, write(&mut client, prices))
            .await
            .map_err(|_| too_slow())?;
        *writer = Some(client);
        result.map_err(not_stored)
    }

    async fn latest(&self, market_id: &str) -> Result<Option<ArchivedPrices>, EngineError> {
        let client = self.reader().await?;
        let market = client
            .query_opt(
                "SELECT id, updated_at, fetched_at FROM skinwatch.markets WHERE name = $1",
                &[&market_id],
            )
            .await
            .map_err(failed)?;
        let Some(market) = market else {
            return Ok(None);
        };
        let updated_at = market.get::<_, DateTime<Utc>>(1).timestamp_millis();
        let rows = client
            .query(LATEST, &[&market.get::<_, i16>(0)])
            .await
            .map_err(failed)?;
        let prices = rows.iter().map(|row| {
            let checked_at: Option<DateTime<Utc>> = row.get(5);
            let price = Price {
                ask_cents: row.get::<_, Option<i32>>(1).map(Into::into),
                ask_count: count(row.get(2)),
                bid_cents: row.get::<_, Option<i32>>(3).map(Into::into),
                bid_count: count(row.get(4)),
                fetched_at: checked_at.map_or(updated_at, |at| at.timestamp_millis()),
            };
            (row.get::<_, &str>(0).into(), price)
        });
        Ok(Some(ArchivedPrices {
            market_id: market_id.into(),
            updated_at,
            fetched_at: market.get::<_, DateTime<Utc>>(2).timestamp_millis(),
            prices: Arc::new(prices.collect()),
        }))
    }

    async fn history(&self, name: &str, since: UnixMs) -> Result<Vec<PricePoint>, EngineError> {
        let client = self.reader().await?;
        let rows = client
            .query(HISTORY, &[&name, &time(since)])
            .await
            .map_err(failed)?;
        let points = rows.iter().map(|row| PricePoint {
            at: row.get::<_, DateTime<Utc>>(0).timestamp_millis(),
            market_id: row.get(1),
            ask_cents: row.get::<_, Option<i32>>(2).map(Into::into),
            bid_cents: row.get::<_, Option<i32>>(3).map(Into::into),
        });
        Ok(points.collect())
    }
}

#[cfg(test)]
mod tests {
    use std::net::Ipv4Addr;

    use skinwatch_engine::Prices;
    use tokio::net::{TcpListener, TcpStream};
    use tokio::task::JoinHandle;
    use tokio_postgres::config::Host;

    use super::*;

    const URL: &str = "SKINWATCH_TEST_DATABASE_URL";
    const DAY: UnixMs = 24 * 60 * 60 * 1000;
    const START: UnixMs = 1_798_416_000_000;

    async fn admin(config: &Config) -> Client {
        let (client, connection) = config.connect(NoTls).await.unwrap();
        tokio::spawn(connection);
        client
    }

    async fn empty_database() -> Option<(Config, Client)> {
        let Ok(url) = std::env::var(URL) else {
            eprintln!("übersprungen: {URL} fehlt");
            return None;
        };
        let config: Config = url.parse().unwrap();
        let local = |host: &Host| matches!(host, Host::Tcp(name) if name == "127.0.0.1" || name == "localhost");
        assert!(
            config.get_hosts().iter().all(local),
            "nur eine lokale Datenbank"
        );
        let client = admin(&config).await;
        client
            .batch_execute("SELECT pg_advisory_lock(1); DROP SCHEMA IF EXISTS skinwatch CASCADE")
            .await
            .unwrap();
        Some((config, client))
    }

    fn ask(cents: i64, fetched_at: UnixMs) -> Price {
        Price {
            ask_cents: Some(cents),
            ask_count: Some(3),
            bid_cents: None,
            bid_count: None,
            fetched_at,
        }
    }

    fn prices(market: &str, at: UnixMs, prices: &[(&str, i64)]) -> ArchivedPrices {
        let prices = prices.iter();
        ArchivedPrices {
            market_id: market.into(),
            updated_at: at,
            fetched_at: at,
            prices: Arc::new(
                prices
                    .map(|(name, cents)| ((*name).into(), ask(*cents, at)))
                    .collect(),
            ),
        }
    }

    fn shown(points: &[PricePoint]) -> Vec<(i64, &str, Option<i64>)> {
        points
            .iter()
            .map(|point| (point.at - START, &*point.market_id, point.ask_cents))
            .collect()
    }

    async fn number(client: &Client, sql: &str) -> i64 {
        client.query_one(sql, &[]).await.unwrap().get(0)
    }

    #[tokio::test]
    async fn tables_are_created_once_and_closed_to_other_roles() {
        let Some((config, client)) = empty_database().await else {
            return;
        };
        let databases = [0; 4].map(|_| PriceDatabase::new(config.clone()));
        let connected = futures::future::join_all(databases.iter().map(PriceDatabase::connect));
        assert!(connected.await.iter().all(Result::is_ok));
        assert_eq!(
            number(&client, "SELECT count(*) FROM skinwatch.migrations").await,
            1
        );
        let open = "SELECT count(*) FROM pg_class c, unnest(ARRAY['anon', 'authenticated', 'service_role']) AS role
            WHERE c.relnamespace = 'skinwatch'::regnamespace AND (
                has_schema_privilege(role, 'skinwatch', 'USAGE')
                OR c.relkind = 'r' AND (has_table_privilege(role, c.oid, 'SELECT') OR NOT c.relrowsecurity)
                OR c.relkind = 'S' AND has_sequence_privilege(role, c.oid, 'USAGE'))";
        assert_eq!(number(&client, open).await, 0);

        client
            .batch_execute("INSERT INTO skinwatch.migrations VALUES (99)")
            .await
            .unwrap();
        let refused = databases[0].connect().await.err().unwrap();
        assert!(refused.message.contains("neueren"));
    }

    #[tokio::test]
    async fn a_refused_batch_names_the_reason_and_leaves_the_connection_usable() {
        let Some((mut config, _client)) = empty_database().await else {
            return;
        };
        let database = PriceDatabase::new(config.clone());
        let noise = (0..9_000_u32).map(|index| {
            char::from_u32(0x4e00 + index.wrapping_mul(2_654_435_761) % 20_000).unwrap()
        });
        let long: String = noise.collect();
        let refused = database.store(&prices("a", START, &[(&long, 1)])).await;
        let refused = refused.unwrap_err();
        assert_eq!(refused.code, ARCHIVE_REFUSED);
        assert!(refused.message.contains("(54000)"), "{}", refused.message);
        database
            .store(&prices("b", START, &[("B", 2)]))
            .await
            .unwrap();
        assert!(database.latest("a").await.unwrap().is_none());

        config.dbname("gibt_es_nicht");
        let lost = PriceDatabase::new(config).latest("a").await.err().unwrap();
        assert_eq!(lost.code, "archive");
        assert!(lost.message.contains("(3D000)"), "{}", lost.message);
    }

    #[tokio::test]
    async fn only_changed_prices_are_written() {
        let Some((config, client)) = empty_database().await else {
            return;
        };
        let database = PriceDatabase::new(config);
        let first = prices(
            "csfloat",
            START,
            &[("A", 100), ("B", 200), ("C", 300), ("nul\0", 1)],
        );
        database.store(&first).await.unwrap();
        let rows = "SELECT i.name, p.ask_cents, p.xmin::text || p.xmax::text || p.ctid::text
            FROM skinwatch.prices p JOIN skinwatch.items i ON i.id = p.item_id ORDER BY 1";
        let read = async || {
            let rows = client.query(rows, &[]).await.unwrap();
            let row = |row: &tokio_postgres::Row| (row.get(0), row.get(1), row.get(2));
            rows.iter().map(row).collect::<Vec<(String, i32, String)>>()
        };
        let before = read().await;
        assert_eq!(before.len(), 3);

        let next = prices(
            "csfloat",
            START + 900_000,
            &[("A", 100), ("B", 250), ("D", 400)],
        );
        database.store(&next).await.unwrap();
        let after = read().await;
        assert_eq!(after[0], before[0]);
        assert_ne!(after[1].2, before[1].2);
        let shown: Vec<_> = after.iter().map(|row| (&*row.0, row.1)).collect();
        assert_eq!(shown, [("A", 100), ("B", 250), ("D", 400)]);
        assert_eq!(
            number(&client, "SELECT max(id)::bigint FROM skinwatch.items").await,
            4
        );
    }

    #[tokio::test]
    async fn history_keeps_one_row_per_item_and_day() {
        let Some((config, client)) = empty_database().await else {
            return;
        };
        let database = PriceDatabase::new(config);
        let store = async |market, at, cents| {
            let batch = prices(market, START + at, &[("A", cents), ("B", cents)]);
            database.store(&batch).await.unwrap();
        };
        store("csfloat", 1, 100).await;
        store("skinport", 2, 110).await;
        store("csfloat", DAY - 1, 120).await;
        assert_eq!(
            number(&client, "SELECT count(*) FROM skinwatch.history").await,
            0
        );
        store("csfloat", DAY, 130).await;
        store("csfloat", DAY + 5, 140).await;
        store("skinport", DAY + 6, 150).await;
        store("csfloat", 4 * DAY + 7, 160).await;
        assert_eq!(
            number(&client, "SELECT count(*) FROM skinwatch.history").await,
            4
        );

        let noon = DAY / 2;
        let points = database.history("A", START).await.unwrap();
        assert_eq!(
            shown(&points),
            [
                (noon, "csfloat", Some(120)),
                (noon, "skinport", Some(110)),
                (DAY + noon, "csfloat", Some(140)),
                (DAY + noon, "skinport", Some(150)),
                (4 * DAY + 7, "csfloat", Some(160)),
            ]
        );
        let points = database.history("A", START + 2 * DAY).await.unwrap();
        assert_eq!(shown(&points), [(4 * DAY + 7, "csfloat", Some(160))]);
        assert!(database.history("Z", START).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn prices_asked_one_by_one_belong_to_the_day_they_were_asked() {
        let Some((config, _client)) = empty_database().await else {
            return;
        };
        let database = PriceDatabase::new(config);
        let both = |updated_at: UnixMs| ArchivedPrices {
            market_id: "steam".into(),
            updated_at,
            fetched_at: updated_at,
            prices: Arc::new(Prices::from([
                ("A".into(), ask(100, START)),
                ("B".into(), ask(200, updated_at)),
            ])),
        };
        database.store(&both(START)).await.unwrap();
        database.store(&both(START + DAY)).await.unwrap();
        database.store(&both(START + 2 * DAY)).await.unwrap();
        let points = database.history("A", START).await.unwrap();
        assert_eq!(shown(&points), [(DAY / 2, "steam", Some(100))]);
        assert_eq!(database.history("B", START).await.unwrap().len(), 3);

        let restarted = database.latest("steam").await.unwrap().unwrap();
        let expected = both(START + 2 * DAY);
        assert_eq!(restarted.prices, expected.prices);
        assert_eq!(restarted.updated_at, expected.updated_at);
        assert!(database.latest("skinport").await.unwrap().is_none());
    }

    async fn forward(port: u16, to: (String, u16)) -> (u16, JoinHandle<()>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
            .await
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let running = tokio::spawn(async move {
            let mut open = tokio::task::JoinSet::new();
            while let Ok((mut from, _)) = listener.accept().await {
                let mut to = TcpStream::connect(to.clone()).await.unwrap();
                open.spawn(async move {
                    let _ = tokio::io::copy_bidirectional(&mut from, &mut to).await;
                });
            }
        });
        (port, running)
    }

    #[tokio::test]
    async fn a_lost_database_is_used_again_when_it_is_back() {
        let Some((config, _client)) = empty_database().await else {
            return;
        };
        let to = (
            "127.0.0.1".to_owned(),
            config.get_ports().first().copied().unwrap_or(5432),
        );
        let (port, running) = forward(0, to.clone()).await;
        let mut through = Config::new();
        through
            .host("127.0.0.1")
            .port(port)
            .user(config.get_user().unwrap())
            .password(config.get_password().unwrap_or_default())
            .dbname(config.get_dbname().unwrap_or("postgres"));
        let database = PriceDatabase::new(through);
        database
            .store(&prices("a", START, &[("A", 1)]))
            .await
            .unwrap();
        assert_eq!(database.history("A", START).await.unwrap().len(), 1);

        running.abort();
        let _ = running.await;
        let next = prices("a", START + 5, &[("A", 2)]);
        let lost = database.store(&next).await.unwrap_err();
        assert_eq!(lost.code, "archive");
        assert!(database.history("A", START).await.is_err());

        let (_, running) = forward(port, to).await;
        database.store(&next).await.unwrap();
        let points = database.history("A", START).await.unwrap();
        assert_eq!(shown(&points), [(5, "a", Some(2))]);
        running.abort();
    }
}
