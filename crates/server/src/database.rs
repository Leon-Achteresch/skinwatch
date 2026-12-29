use std::error::Error as _;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use chrono::{DateTime, NaiveDate, Utc};
use skinwatch_core::types::{PricePoint, UnixMs};
use skinwatch_engine::{
    ARCHIVE_REFUSED, AccountArchive, AccountData, ArchivedPrices, EngineError, Price, PriceArchive,
};
use tokio::sync::Mutex;
use tokio::time::timeout;
use tokio_postgres::{Client, Config, Error, NoTls};

use crate::account_tables;

pub const OWNER: &str = "owner";
const CONNECT_LIMIT: Duration = Duration::from_secs(5);
const SETUP_LIMIT: Duration = Duration::from_secs(30);
const WRITE_LIMIT: Duration = Duration::from_secs(90);
const MIGRATION_LOCK: i64 = 0x736b_696e_7761;

const SESSION: &str = "SET timezone TO 'UTC'; SET statement_timeout TO '60s'";

const MIGRATIONS: [&str; 4] = [
    "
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
",
    "
    CREATE TABLE skinwatch.instances (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        code text NOT NULL UNIQUE,
        kind text NOT NULL CHECK (kind IN ('mac', 'server')),
        first_seen_at timestamptz NOT NULL,
        last_seen_at timestamptz NOT NULL,
        markets text[] NOT NULL
    );
    ALTER TABLE skinwatch.markets ADD COLUMN instance_id integer REFERENCES skinwatch.instances;
    ALTER TABLE skinwatch.prices ADD COLUMN instance_id integer REFERENCES skinwatch.instances;
    CREATE TABLE skinwatch.entries (
        id bigint PRIMARY KEY,
        side text NOT NULL CHECK (side IN ('sell', 'buy')),
        name text NOT NULL,
        quantity integer NOT NULL,
        target_cents bigint,
        alert_enabled boolean NOT NULL,
        armed boolean NOT NULL,
        in_plan boolean NOT NULL,
        created_at timestamptz NOT NULL,
        UNIQUE (side, name)
    );
    CREATE TABLE skinwatch.alerts (
        id bigint PRIMARY KEY,
        entry_id bigint NOT NULL REFERENCES skinwatch.entries ON DELETE CASCADE,
        market_name text NOT NULL,
        total_cents bigint NOT NULL,
        target_cents bigint NOT NULL,
        url text NOT NULL,
        at timestamptz NOT NULL,
        seen boolean NOT NULL
    );
    CREATE INDEX alerts_by_entry ON skinwatch.alerts (entry_id);
    CREATE TABLE skinwatch.loadouts (
        id bigint PRIMARY KEY,
        name text NOT NULL,
        budget_cents bigint,
        slots jsonb NOT NULL
    );
    CREATE TABLE skinwatch.settings (
        name text PRIMARY KEY,
        value jsonb NOT NULL
    );
    CREATE TABLE skinwatch.market_settings (
        market text PRIMARY KEY,
        enabled boolean,
        fees jsonb
    );
    CREATE TABLE skinwatch.steam_account (
        steam_id text PRIMARY KEY,
        name text NOT NULL,
        avatar_url text,
        verified boolean NOT NULL,
        inventory_at timestamptz,
        inventory_hidden integer
    );
    CREATE TABLE skinwatch.inventory (
        place integer PRIMARY KEY,
        asset_id text NOT NULL,
        name text NOT NULL,
        image_url text,
        quantity integer NOT NULL,
        marketable boolean NOT NULL,
        tradable boolean NOT NULL,
        tradable_after timestamptz,
        float_value double precision,
        paint_seed integer,
        stickers jsonb NOT NULL,
        charm text,
        inspect_url text
    );
    CREATE TABLE skinwatch.purchases (
        id bigint PRIMARY KEY,
        name text NOT NULL,
        float_value double precision,
        paint_seed integer,
        quantity integer NOT NULL,
        price_cents bigint NOT NULL,
        bought_at timestamptz,
        sold_cents bigint,
        sold_at timestamptz
    );
    CREATE TABLE skinwatch.depot_days (
        day date PRIMARY KEY,
        wait_cents bigint NOT NULL,
        instant_cents bigint NOT NULL,
        moved_cents bigint,
        pieces integer NOT NULL,
        unpriced integer NOT NULL
    );
    CREATE TABLE skinwatch.notices (
        key text PRIMARY KEY,
        kind text NOT NULL,
        title text NOT NULL,
        text text NOT NULL,
        name text,
        at timestamptz NOT NULL,
        seen boolean NOT NULL
    );
",
    "
    ALTER TABLE skinwatch.alerts DROP CONSTRAINT alerts_entry_id_fkey;
    ALTER TABLE skinwatch.entries DROP CONSTRAINT entries_side_name_key;
    DROP INDEX skinwatch.alerts_by_entry;
    DO $$
    DECLARE
        part record;
    BEGIN
        FOR part IN SELECT * FROM (VALUES
            ('entries', 'id'), ('alerts', 'id'), ('loadouts', 'id'), ('settings', 'name'),
            ('market_settings', 'market'), ('steam_account', 'steam_id'), ('inventory', 'place'),
            ('purchases', 'id'), ('depot_days', 'day'), ('notices', 'key')
        ) AS known (name, key) LOOP
            EXECUTE format(
                'ALTER TABLE skinwatch.%I ADD COLUMN account text NOT NULL DEFAULT %L',
                part.name, 'owner'
            );
            EXECUTE format(
                'ALTER TABLE skinwatch.%I ALTER COLUMN account DROP DEFAULT,
                    DROP CONSTRAINT %I, ADD PRIMARY KEY (account, %I)',
                part.name, part.name || '_pkey', part.key
            );
        END LOOP;
    END
    $$;
    ALTER TABLE skinwatch.entries ADD UNIQUE (account, side, name);
    ALTER TABLE skinwatch.alerts ADD FOREIGN KEY (account, entry_id)
        REFERENCES skinwatch.entries (account, id) ON DELETE CASCADE;
    CREATE INDEX alerts_by_entry ON skinwatch.alerts (account, entry_id);
",
    "
    ALTER TABLE skinwatch.inventory DROP CONSTRAINT inventory_pkey;
    ALTER TABLE skinwatch.inventory RENAME COLUMN account TO former;
    ALTER TABLE skinwatch.inventory ADD COLUMN name_tag text, ADD COLUMN account text;
    UPDATE skinwatch.inventory SET account = former;
    ALTER TABLE skinwatch.inventory DROP COLUMN former, ALTER COLUMN account SET NOT NULL,
        ADD PRIMARY KEY (account, place);
",
];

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
    INSERT INTO skinwatch.prices
        (item_id, market_id, ask_cents, ask_count, bid_cents, bid_count, checked_at, instance_id)
    SELECT item_id, $1, fresh.ask_cents, fresh.ask_count, fresh.bid_cents, fresh.bid_count, fresh.checked_at, $8
    FROM fresh LEFT JOIN (SELECT * FROM skinwatch.prices WHERE market_id = $1) old USING (item_id)
    WHERE old.market_id IS NULL
        OR (old.ask_cents, old.ask_count, old.bid_cents, old.bid_count, old.checked_at)
            IS DISTINCT FROM (fresh.ask_cents, fresh.ask_count, fresh.bid_cents, fresh.bid_count, fresh.checked_at)
    ON CONFLICT (market_id, item_id) DO UPDATE SET
        ask_cents = excluded.ask_cents,
        ask_count = excluded.ask_count,
        bid_cents = excluded.bid_cents,
        bid_count = excluded.bid_count,
        checked_at = excluded.checked_at,
        instance_id = excluded.instance_id
";

const REMEMBER_INSTANCE: &str = "
    INSERT INTO skinwatch.instances AS known (code, kind, first_seen_at, last_seen_at, markets)
    VALUES ($1, $2, $3, $3, ARRAY[$4::text])
    ON CONFLICT (code) DO UPDATE SET
        last_seen_at = excluded.last_seen_at,
        markets = ARRAY(SELECT DISTINCT unnest(known.markets || excluded.markets) ORDER BY 1)
    RETURNING id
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
    instance: String,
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
    pub fn new(mut config: Config, instance: String) -> Self {
        config
            .application_name("skinwatch")
            .connect_timeout(CONNECT_LIMIT)
            .tcp_user_timeout(Duration::from_secs(30))
            .keepalives_idle(Duration::from_secs(30))
            .keepalives_interval(Duration::from_secs(10))
            .keepalives_retries(3);
        Self {
            config,
            instance,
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

    async fn writer(&self, idle: &mut Option<Client>) -> Result<Client, EngineError> {
        match idle.take().filter(|client| !client.is_closed()) {
            Some(client) => Ok(client),
            None => self.connect().await,
        }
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

async fn write(
    client: &mut Client,
    prices: &ArchivedPrices,
    own_instance: &str,
) -> Result<(), Error> {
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
    let (instance, kind) = match &prices.source {
        Some(helper) => (&**helper, "mac"),
        None => (own_instance, "server"),
    };
    let instance: i32 = transaction
        .query_one(
            REMEMBER_INSTANCE,
            &[&instance, &kind, &fetched_at, &prices.market_id],
        )
        .await?
        .get(0);
    let known = transaction
        .query_opt(
            "UPDATE skinwatch.markets SET updated_at = $2, fetched_at = $3, instance_id = $4
             WHERE name = $1 RETURNING id",
            &[&prices.market_id, &updated_at, &fetched_at, &instance],
        )
        .await?;
    let market: i16 = match known {
        Some(row) => row.get(0),
        None => transaction
            .query_one(
                "INSERT INTO skinwatch.markets (name, updated_at, fetched_at, instance_id)
                 VALUES ($1, $2, $3, $4) RETURNING id",
                &[&prices.market_id, &updated_at, &fetched_at, &instance],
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
                &instance,
            ],
        )
        .await?;
    transaction.commit().await
}

#[async_trait]
impl PriceArchive for PriceDatabase {
    async fn store(&self, prices: &ArchivedPrices) -> Result<(), EngineError> {
        let mut writer = self.writer.lock().await;
        let mut client = self.writer(&mut writer).await?;
        let result = timeout(WRITE_LIMIT, write(&mut client, prices, &self.instance))
            .await
            .map_err(|_| too_slow())?;
        *writer = Some(client);
        result.map_err(not_stored)
    }

    async fn latest(&self, market_id: &str) -> Result<Option<ArchivedPrices>, EngineError> {
        let client = self.reader().await?;
        let market = client
            .query_opt(
                "SELECT m.id, m.updated_at, m.fetched_at, i.code
                 FROM skinwatch.markets m
                 LEFT JOIN skinwatch.instances i ON i.id = m.instance_id AND i.kind = 'mac'
                 WHERE m.name = $1",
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
            source: market.get(3),
            ..ArchivedPrices::default()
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

pub struct AccountDatabase {
    database: Arc<PriceDatabase>,
    account: String,
}

impl AccountDatabase {
    pub fn new(database: &Arc<PriceDatabase>, account: &str) -> Self {
        Self {
            database: Arc::clone(database),
            account: account.into(),
        }
    }
}

#[async_trait]
impl AccountArchive for AccountDatabase {
    async fn load(&self) -> Result<Option<AccountData>, EngineError> {
        let client = self.database.reader().await?;
        let data = account_tables::read(&client, &self.account)
            .await
            .map_err(failed)?;
        let data: AccountData = serde_json::from_str(&data).map_err(|error| {
            EngineError::new(
                "archive",
                format!("Die Kontodaten sind nicht lesbar: {error}"),
            )
        })?;
        Ok(Some(data).filter(|data| *data != AccountData::default()))
    }

    async fn save(&self, data: &AccountData) -> Result<(), EngineError> {
        let mut writer = self.database.writer.lock().await;
        let mut client = self.database.writer(&mut writer).await?;
        let written = account_tables::write(&mut client, &self.account, data);
        let result = timeout(WRITE_LIMIT, written)
            .await
            .map_err(|_| too_slow())?;
        *writer = Some(client);
        result.map_err(failed)
    }
}

#[cfg(test)]
mod tests {
    use std::net::Ipv4Addr;

    use serde_json::json;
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
            ..ArchivedPrices::default()
        }
    }

    fn open(config: &Config) -> PriceDatabase {
        PriceDatabase::new(config.clone(), "server-1".into())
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
        let databases = [0; 4].map(|_| open(&config));
        let connected = futures::future::join_all(databases.iter().map(PriceDatabase::connect));
        assert!(connected.await.iter().all(Result::is_ok));
        assert_eq!(
            number(&client, "SELECT count(*) FROM skinwatch.migrations").await,
            4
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
        let database = open(&config);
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
        let lost = open(&config).latest("a").await.err().unwrap();
        assert_eq!(lost.code, "archive");
        assert!(lost.message.contains("(3D000)"), "{}", lost.message);
    }

    #[tokio::test]
    async fn only_changed_prices_are_written() {
        let Some((config, client)) = empty_database().await else {
            return;
        };
        let database = open(&config);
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
        let database = open(&config);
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
        let database = open(&config);
        let both = |updated_at: UnixMs| ArchivedPrices {
            market_id: "steam".into(),
            updated_at,
            fetched_at: updated_at,
            prices: Arc::new(Prices::from([
                ("A".into(), ask(100, START)),
                ("B".into(), ask(200, updated_at)),
            ])),
            ..ArchivedPrices::default()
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

    #[tokio::test]
    async fn tables_show_who_delivered_what_and_when() {
        let Some((config, client)) = empty_database().await else {
            return;
        };
        let database = open(&config);
        let from = |source: Option<&str>, batch: ArchivedPrices| ArchivedPrices {
            source: source.map(str::to_owned),
            ..batch
        };
        let own = prices("csfloat", START, &[("A", 100), ("B", 200)]);
        database.store(&from(None, own)).await.unwrap();
        let first = prices("skinport", START + 1, &[("A", 110)]);
        database.store(&from(Some("mac-1"), first)).await.unwrap();
        let second = prices("csfloat", START + 2, &[("A", 100), ("B", 210)]);
        database.store(&from(Some("mac-1"), second)).await.unwrap();

        let shown = "SELECT string_agg(concat_ws(' ', code, kind, array_to_string(markets, '+'),
                round(extract(epoch FROM last_seen_at) * 1000) - 1798416000000), ', ' ORDER BY id)
            FROM skinwatch.instances";
        let read = async |sql: &str| {
            client
                .query_one(sql, &[])
                .await
                .unwrap()
                .get::<_, String>(0)
        };
        assert_eq!(
            read(shown).await,
            "server-1 server csfloat 0, mac-1 mac csfloat+skinport 2"
        );
        let delivered = "SELECT string_agg(concat_ws(' ', m.name, i.name, p.ask_cents, d.code), ', ' ORDER BY m.name, i.name)
            FROM skinwatch.prices p JOIN skinwatch.markets m ON m.id = p.market_id
            JOIN skinwatch.items i ON i.id = p.item_id JOIN skinwatch.instances d ON d.id = p.instance_id";
        assert_eq!(
            read(delivered).await,
            "csfloat A 100 server-1, csfloat B 210 mac-1, skinport A 110 mac-1"
        );
        for (market, source) in [("csfloat", Some("mac-1")), ("skinport", Some("mac-1"))] {
            let latest = database.latest(market).await.unwrap().unwrap();
            assert_eq!(latest.source.as_deref(), source);
        }
        let own = prices("csfloat", START + 3, &[("A", 100)]);
        database.store(&own).await.unwrap();
        let latest = database.latest("csfloat").await.unwrap().unwrap();
        assert_eq!(latest.source, None);
    }

    fn account() -> AccountData {
        let given = json!({
            "entries": [
                { "id": 3, "side": "buy", "name": "AK-47 | Redline (Field-Tested)", "quantity": 1,
                  "target_cents": 1_000, "alert_enabled": true, "armed": false, "in_plan": true, "created_at": START + 123 },
                { "id": 7, "side": "sell", "name": "★ Karambit | \"Doppler\" Phase 2 (Factory New)", "quantity": 2,
                  "target_cents": null, "alert_enabled": false, "armed": true, "in_plan": false, "created_at": START },
            ],
            "alerts": [
                { "id": 5, "entry_id": 3, "market_name": "Skinport", "total_cents": 990, "target_cents": 1_000,
                  "url": "https://skinport.com/", "at": START + 456, "seen": false },
            ],
            "loadouts": [
                { "id": 2, "name": "Rot", "budgetCents": 50_000,
                  "slots": [{ "team": "t", "group": "knife", "weapon": null, "skin": "★ Karambit" }] },
            ],
            "trade_ups": [
                { "id": 1, "name": "Blau", "note": "Knapp", "byAi": true, "createdAt": START, "contract": null,
                  "picks": [{ "name": "MP7 | Blue (Field-Tested)", "floatValue": 0.2, "owned": false }] },
            ],
            "settings": skinwatch_core::types::Settings::default(),
            "steam": { "steamId": "76561198000000001", "name": "Ich", "avatarUrl": null, "verified": true },
            "inventory": {
                "steam_id": "76561198000000001", "fetched_at": START + 789,
                "owned": { "hidden_count": 4, "items": [
                    { "asset_id": "1", "name": "AWP | Asiimov (Field-Tested)", "image_url": null, "quantity": 1,
                      "marketable": true, "tradable": false, "tradable_after": START + DAY,
                      "float_value": 0.25, "paint_seed": 661, "inspect_url": null,
                      "stickers": [{ "name": "Sticker | Don't Worry, I'm Pro", "scraped": true }],
                      "charm": "Charm | Lil' Ava", "name_tag": "Der \"Boss\" ☠" },
                    { "asset_id": "2", "name": "Kiste", "image_url": "https://a.example/", "quantity": 9,
                      "marketable": true, "tradable": true, "tradable_after": null,
                      "float_value": null, "paint_seed": null, "inspect_url": null,
                      "stickers": [], "charm": null },
                ] },
            },
            "enabled": { "csfloat": false, "steam": true },
            "fees": {},
            "purchases": [
                { "id": 1, "name": "AWP | Asiimov (Field-Tested)", "float_value": 0.183_920_145_034_79, "paint_seed": 661,
                  "quantity": 1, "price_cents": 8_000, "bought_at": START - 400 * DAY, "sold_cents": null, "sold_at": null },
                { "id": 4, "name": "Kiste", "float_value": null, "paint_seed": null,
                  "quantity": 9, "price_cents": 30, "bought_at": null, "sold_cents": 51, "sold_at": START + 1 },
            ],
            "depot_days": [
                { "day": "2026-12-27", "waitCents": 10_000, "instantCents": 8_000, "movedCents": null, "pieces": 10, "unpriced": 1 },
                { "day": "2026-12-28", "waitCents": 9_500, "instantCents": 7_600, "movedCents": -500, "pieces": 10, "unpriced": 0 },
            ],
            "notices": [
                { "key": "locks:2026-12-27", "kind": "locksOpen", "title": "2 Skins sind frei", "text": "Bester Erlös etwa 110,00 €",
                  "name": null, "at": START + 2, "seen": true },
                { "key": "bargain:2026-12-28:Kiste", "kind": "bargain", "title": "20 % unter dem üblichen Preis", "text": "Kiste: 0,24 € bei A",
                  "name": "Kiste", "at": START + DAY, "seen": false },
            ],
            "profile": {
                "name": "Mia", "picture": "photo", "photo": "data:image/webp;base64,AAAA",
                "favorite": "AK-47 | Redline", "badges": { "goal": START + 5, "steam": START }, "since": START,
            },
            "looks": [
                { "id": 6, "name": "Pink", "note": "Passt zum Messer", "author": "Claude", "updated_at": START, "answered_at": START + 9,
                  "liked": true, "comment": null,
                  "picks": [{ "name": "AWP | Asiimov (Field-Tested)", "floatValue": 0.2, "paintSeed": null,
                              "stickers": ["Sticker | Crown (Foil)"], "liked": false, "comment": "Zu \"orange\"" }] },
            ],
            "registered": ["csfloat", "steam"],
        });
        let data = serde_json::from_value(given.clone()).unwrap();
        assert_eq!(json!(data), given);
        data
    }

    fn account_of(config: &Config, account: &str) -> AccountDatabase {
        AccountDatabase::new(&Arc::new(open(config)), account)
    }

    #[tokio::test]
    async fn the_account_lies_in_tables_and_comes_back_unchanged() {
        let Some((config, client)) = empty_database().await else {
            return;
        };
        let database = account_of(&config, OWNER);
        assert!(database.load().await.unwrap().is_none());
        let mut data = account();
        database.save(&data).await.unwrap();
        let reopened = account_of(&config, OWNER);
        assert_eq!(reopened.load().await.unwrap().unwrap(), data);

        let untouched = "SELECT xmin::text::bigint FROM skinwatch.entries WHERE id = 7";
        let before = number(&client, untouched).await;
        data.entries[0].target_cents = Some(1_100);
        data.alerts[0].seen = true;
        data.enabled.remove("steam");
        data.enabled.insert("skinport".into(), true);
        data.inventory = None;
        data.loadouts.clear();
        data.trade_ups.clear();
        data.purchases.clear();
        data.depot_days[1].wait_cents = 9_600;
        data.notices[1].seen = true;
        database.save(&data).await.unwrap();
        assert_eq!(database.load().await.unwrap().unwrap(), data);
        assert_eq!(number(&client, untouched).await, before);
        for table in ["inventory", "loadouts", "purchases"] {
            let rows = format!("SELECT count(*) FROM skinwatch.{table}");
            assert_eq!(number(&client, &rows).await, 0, "{table}");
        }
        database.save(&AccountData::default()).await.unwrap();
        assert!(database.load().await.unwrap().is_none());
    }

    #[tokio::test]
    async fn accounts_with_the_same_numbers_never_mix() {
        let Some((config, client)) = empty_database().await else {
            return;
        };
        let owner = account_of(&config, OWNER);
        let guest = account_of(&config, "0a1b2c3d-0000-4000-8000-00000000000f");
        let mut data = account();
        owner.save(&data).await.unwrap();
        assert!(guest.load().await.unwrap().is_none());

        data.entries[0].quantity = 5;
        data.loadouts[0].name = "Blau".into();
        data.settings = None;
        data.alerts.clear();
        guest.save(&data).await.unwrap();
        assert_eq!(owner.load().await.unwrap().unwrap(), account());
        assert_eq!(guest.load().await.unwrap().unwrap(), data);

        guest.save(&AccountData::default()).await.unwrap();
        assert!(guest.load().await.unwrap().is_none());
        assert_eq!(owner.load().await.unwrap().unwrap(), account());
        let tables = "SELECT table_name::text FROM information_schema.columns
            WHERE table_schema = 'skinwatch' AND column_name = 'account'";
        let tables = client.query(tables, &[]).await.unwrap();
        assert_eq!(tables.len(), 10);
        for table in tables {
            let table: String = table.get(0);
            let rows = |whose: &str| {
                format!("SELECT count(*) FROM skinwatch.{table} WHERE account {whose} 'owner'")
            };
            assert_eq!(number(&client, &rows("<>")).await, 0, "{table}");
            assert!(number(&client, &rows("=")).await > 0, "{table}");
        }
    }

    #[tokio::test]
    async fn a_save_that_ends_late_does_not_survive_a_deletion() {
        const GUEST: &str = "0a1b2c3d-0000-4000-8000-00000000000f";
        let Some((config, client)) = empty_database().await else {
            return;
        };
        let (owner, guest) = (account_of(&config, OWNER), account_of(&config, GUEST));
        guest.save(&account()).await.unwrap();
        let mut late = admin(&config).await;
        let late = late.transaction().await.unwrap();
        let locked = late.execute(account_tables::ONE_AT_A_TIME, &[&GUEST]);
        locked.await.unwrap();
        let entry = "INSERT INTO skinwatch.entries VALUES
            (9, 'buy', 'A', 1, 1000, true, false, true, to_timestamp(1), $1)";
        late.execute(entry, &[&GUEST]).await.unwrap();

        let deletion = tokio::spawn(async move {
            guest.save(&AccountData::default()).await.unwrap();
        });
        owner.save(&account()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(!deletion.is_finished());
        late.commit().await.unwrap();
        deletion.await.unwrap();
        let rows = "SELECT count(*) FROM skinwatch.entries WHERE account <> 'owner'";
        assert_eq!(number(&client, rows).await, 0);
    }

    #[tokio::test]
    async fn what_an_older_server_stored_belongs_to_the_owner() {
        let Some((config, client)) = empty_database().await else {
            return;
        };
        client
            .batch_execute(
                "CREATE SCHEMA skinwatch;
                 CREATE TABLE skinwatch.migrations (version integer PRIMARY KEY);
                 INSERT INTO skinwatch.migrations VALUES (1), (2)",
            )
            .await
            .unwrap();
        for migration in &MIGRATIONS[..2] {
            client.batch_execute(migration).await.unwrap();
        }
        client
            .batch_execute(
                "INSERT INTO skinwatch.entries VALUES
                    (3, 'buy', 'A', 1, 1000, true, false, true, to_timestamp(1)),
                    (7, 'sell', 'A', 2, NULL, false, true, false, to_timestamp(2));
                 INSERT INTO skinwatch.alerts VALUES
                    (5, 3, 'Skinport', 990, 1000, 'https://skinport.com/', to_timestamp(3), false);
                 INSERT INTO skinwatch.loadouts VALUES (2, 'Rot', 50000, '[]');
                 INSERT INTO skinwatch.market_settings VALUES ('csfloat', false, NULL);
                 INSERT INTO skinwatch.steam_account VALUES
                    ('76561198000000001', 'Ich', NULL, true, to_timestamp(4), 1);
                 INSERT INTO skinwatch.inventory VALUES
                    (1, '9', 'Kiste', NULL, 1, true, true, NULL, NULL, NULL, '[]', NULL, NULL);
                 INSERT INTO skinwatch.purchases VALUES (1, 'Kiste', NULL, NULL, 1, 30, NULL, NULL, NULL);
                 INSERT INTO skinwatch.depot_days VALUES ('2026-12-27', 10, 8, NULL, 1, 0);
                 INSERT INTO skinwatch.notices VALUES
                    ('a', 'bargain', 'T', 'X', NULL, to_timestamp(5), true)",
            )
            .await
            .unwrap();
        let owner = account_of(&config, OWNER);
        let mut kept = owner.load().await.unwrap().unwrap();
        let counts = [
            kept.entries.len(),
            kept.alerts.len(),
            kept.loadouts.len(),
            kept.enabled.len(),
            kept.inventory.as_ref().unwrap().owned.items.len(),
            kept.purchases.len(),
            kept.depot_days.len(),
            kept.notices.len(),
        ];
        assert_eq!(counts, [2, 1, 1, 1, 1, 1, 1, 1]);
        assert_eq!(kept.steam.as_ref().unwrap().name, "Ich");
        assert!(account_of(&config, "x").load().await.unwrap().is_none());

        kept.entries.remove(0);
        kept.alerts.clear();
        owner.save(&kept).await.unwrap();
        assert_eq!(owner.load().await.unwrap().unwrap(), kept);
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
        let database = open(&through);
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
