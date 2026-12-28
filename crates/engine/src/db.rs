use std::fs::OpenOptions;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use rusqlite::types::Type;
use rusqlite::{Connection, ErrorCode, OptionalExtension, params};
use serde::Serialize;
use serde::de::DeserializeOwned;
use skinwatch_core::types::{
    AlertEvent, CatalogItem, Cents, DepotDay, Loadout, LoadoutDraft, NoticeKind, PricePoint, Side,
    UnixMs,
};

use crate::EngineError;
use crate::account_data::StoredAlert;
use crate::depot::{StoredNotice, StoredPurchase};
use crate::schedule::DAY;
use crate::state::Entry;

pub const FILE: &str = "skinwatch.db";
const ALERTS_KEPT: u32 = 500;
const LOCKS_OPEN: &str = "locksOpen";
const POINT_PAUSE: i64 = 30 * 60_000;
const HISTORY_STEPS: [(i64, Option<i64>); 3] = [
    (400 * DAY, None),
    (90 * DAY, Some(7 * DAY)),
    (2 * DAY, Some(DAY)),
];
pub const THINNED_AT_ONCE: u32 = 2_000;

const MIGRATIONS: [&str; 3] = [
    "
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        side TEXT NOT NULL CHECK (side IN ('sell', 'buy')),
        name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        target_cents INTEGER,
        alert_enabled INTEGER NOT NULL,
        armed INTEGER NOT NULL,
        in_plan INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (side, name)
    );
    CREATE TABLE alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id INTEGER NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
        market_name TEXT NOT NULL,
        total_cents INTEGER NOT NULL,
        target_cents INTEGER NOT NULL,
        url TEXT NOT NULL,
        at INTEGER NOT NULL,
        seen INTEGER NOT NULL
    );
    CREATE INDEX alerts_by_entry ON alerts (entry_id);
    CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
    CREATE TABLE price_points (
        item_id INTEGER NOT NULL REFERENCES items (id),
        market_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        ask_cents INTEGER,
        bid_cents INTEGER,
        PRIMARY KEY (item_id, market_id, at)
    ) WITHOUT ROWID;
",
    "
    CREATE TABLE loadouts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        budget_cents INTEGER,
        slots TEXT NOT NULL
    );
",
    "
    CREATE TABLE purchases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        float_value REAL,
        paint_seed INTEGER,
        quantity INTEGER NOT NULL,
        price_cents INTEGER NOT NULL,
        bought_at INTEGER,
        sold_cents INTEGER,
        sold_at INTEGER
    );
    CREATE TABLE depot_days (
        day TEXT PRIMARY KEY,
        wait_cents INTEGER NOT NULL,
        instant_cents INTEGER NOT NULL,
        moved_cents INTEGER,
        pieces INTEGER NOT NULL,
        unpriced INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE notices (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        text TEXT NOT NULL,
        name TEXT,
        at INTEGER NOT NULL,
        seen INTEGER NOT NULL
    ) WITHOUT ROWID;
",
];

#[derive(Debug, Clone)]
pub struct Db(Arc<Mutex<Connection>>);

enum OpenError {
    Damaged,
    TooNew,
    Io(std::io::Error),
    Sql(rusqlite::Error),
}

impl From<std::io::Error> for OpenError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<rusqlite::Error> for OpenError {
    fn from(error: rusqlite::Error) -> Self {
        match error.sqlite_error_code() {
            Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => Self::Damaged,
            _ => Self::Sql(error),
        }
    }
}

impl From<OpenError> for EngineError {
    fn from(error: OpenError) -> Self {
        match error {
            OpenError::Damaged => Self::new("storage", "Die Datenbank ist beschädigt."),
            OpenError::TooNew => Self::new(
                "storage",
                "Die Daten stammen von einer neueren Skinwatch-Version. Bitte aktualisiere die App.",
            ),
            OpenError::Io(error) => Self::new(
                "storage",
                format!("Der Datenordner ist nicht nutzbar: {error}"),
            ),
            OpenError::Sql(error) => error.into(),
        }
    }
}

impl From<rusqlite::Error> for EngineError {
    fn from(error: rusqlite::Error) -> Self {
        Self::new(
            "storage",
            format!("Die Datenbank meldet einen Fehler: {error}"),
        )
    }
}

impl Db {
    pub fn open(dir: &Path, now: UnixMs) -> Result<(Self, Option<String>), EngineError> {
        std::fs::create_dir_all(dir).map_err(OpenError::from)?;
        let file = dir.join(FILE);
        let (connection, notice) = match connect(&file) {
            Err(OpenError::Damaged) => {
                let backup = format!("skinwatch-beschaedigt-{now}.db");
                for suffix in ["", "-wal", "-shm"] {
                    let old = dir.join(format!("{FILE}{suffix}"));
                    if old.exists() {
                        std::fs::rename(old, dir.join(format!("{backup}{suffix}")))
                            .map_err(OpenError::from)?;
                    }
                }
                let notice = format!(
                    "Die gespeicherten Daten waren beschädigt. Skinwatch beginnt neu, die alte Datei heißt jetzt {backup}."
                );
                (connect(&file)?, Some(notice))
            }
            other => (other?, None),
        };
        Ok((Self(Arc::new(Mutex::new(connection))), notice))
    }

    pub fn open_existing(dir: &Path) -> Result<Option<Self>, EngineError> {
        let file = dir.join(FILE);
        if !file.exists() {
            return Ok(None);
        }
        Ok(Some(Self(Arc::new(Mutex::new(connect(&file)?)))))
    }

    pub fn now<T>(
        &self,
        work: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
    ) -> Result<T, EngineError> {
        Ok(work(
            &mut self.0.lock().unwrap_or_else(PoisonError::into_inner),
        )?)
    }

    pub async fn call<T: Send + 'static>(
        &self,
        work: impl FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
    ) -> Result<T, EngineError> {
        let db = self.clone();
        crate::blocking(move || db.now(work)).await?
    }
}

fn connect(file: &Path) -> Result<Connection, OpenError> {
    let mut options = OpenOptions::new();
    options.append(true).create(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let handle = options.open(file)?;
    #[cfg(unix)]
    handle.set_permissions(std::os::unix::fs::PermissionsExt::from_mode(0o600))?;
    drop(handle);

    let mut connection = Connection::open(file)?;
    connection.busy_timeout(Duration::from_secs(5))?;
    let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let version = usize::try_from(version).unwrap_or(usize::MAX);
    if version > MIGRATIONS.len() {
        return Err(OpenError::TooNew);
    }
    connection.pragma_update(None, "journal_mode", "WAL")?;
    connection.pragma_update(None, "synchronous", "NORMAL")?;
    connection.pragma_update(None, "temp_store", "MEMORY")?;
    connection.pragma_update(None, "journal_size_limit", 16 * 1024 * 1024)?;
    connection.pragma_update(None, "foreign_keys", true)?;
    let check: String = connection.pragma_query_value(None, "quick_check", |row| row.get(0))?;
    if check != "ok" {
        return Err(OpenError::Damaged);
    }
    for (index, migration) in MIGRATIONS.iter().enumerate().skip(version) {
        let transaction = connection.transaction()?;
        transaction.execute_batch(migration)?;
        transaction.pragma_update(None, "user_version", index as i64 + 1)?;
        transaction.commit()?;
    }
    Ok(connection)
}

pub fn json(value: &impl Serialize) -> String {
    serde_json::to_string(value).expect("eigene Daten sind immer als JSON darstellbar")
}

pub fn put(connection: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    connection
        .prepare_cached("INSERT INTO meta VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value")?
        .execute([key, value])?;
    Ok(())
}

pub fn remove(connection: &Connection, key: &str) -> rusqlite::Result<()> {
    connection.execute("DELETE FROM meta WHERE key = ?1", [key])?;
    Ok(())
}

pub fn get<T: DeserializeOwned>(connection: &Connection, key: &str) -> rusqlite::Result<Option<T>> {
    let value: Option<String> = connection
        .prepare_cached("SELECT value FROM meta WHERE key = ?1")?
        .query_row([key], |row| row.get(0))
        .optional()?;
    Ok(value.and_then(|value| serde_json::from_str(&value).ok()))
}

fn side(text: String) -> Side {
    if text == "sell" {
        Side::Sell
    } else {
        Side::Buy
    }
}

fn side_text(side: Side) -> &'static str {
    match side {
        Side::Sell => "sell",
        Side::Buy => "buy",
    }
}

pub fn entries(connection: &Connection) -> rusqlite::Result<Vec<Entry>> {
    connection
        .prepare(
            "SELECT id, side, name, quantity, target_cents, alert_enabled, armed, in_plan, created_at
             FROM entries ORDER BY id",
        )?
        .query_map([], |row| {
            Ok(Entry {
                id: row.get(0)?,
                side: side(row.get(1)?),
                name: row.get(2)?,
                quantity: row.get(3)?,
                target_cents: row.get(4)?,
                alert_enabled: row.get(5)?,
                armed: row.get(6)?,
                in_plan: row.get(7)?,
                created_at: row.get(8)?,
            })
        })?
        .collect()
}

pub fn insert_entry(connection: &Connection, entry: &Entry) -> rusqlite::Result<i64> {
    connection.execute(
        "INSERT INTO entries (id, side, name, quantity, target_cents, alert_enabled, armed, in_plan, created_at)
         VALUES (nullif(?1, 0), ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            entry.id,
            side_text(entry.side),
            entry.name,
            entry.quantity,
            entry.target_cents,
            entry.alert_enabled,
            entry.armed,
            entry.in_plan,
            entry.created_at
        ],
    )?;
    Ok(connection.last_insert_rowid())
}

pub fn update_entry(connection: &Connection, entry: &Entry) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE entries SET quantity = ?2, target_cents = ?3, alert_enabled = ?4, armed = ?5, in_plan = ?6
         WHERE id = ?1",
        params![entry.id, entry.quantity, entry.target_cents, entry.alert_enabled, entry.armed, entry.in_plan],
    )?;
    Ok(())
}

pub fn remove_entry(connection: &Connection, id: i64) -> rusqlite::Result<()> {
    connection.execute("DELETE FROM entries WHERE id = ?1", [id])?;
    Ok(())
}

pub fn set_armed(connection: &Connection, id: i64, armed: bool) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE entries SET armed = ?2 WHERE id = ?1",
        params![id, armed],
    )?;
    Ok(())
}

pub fn insert_alert(connection: &Connection, alert: &StoredAlert) -> rusqlite::Result<i64> {
    connection.execute(
        "INSERT INTO alerts (id, entry_id, market_name, total_cents, target_cents, url, at, seen)
         VALUES (nullif(?1, 0), ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            alert.id,
            alert.entry_id,
            alert.market_name,
            alert.total_cents,
            alert.target_cents,
            alert.url,
            alert.at,
            alert.seen
        ],
    )?;
    let id = connection.last_insert_rowid();
    connection.execute(
        "DELETE FROM alerts WHERE id NOT IN (SELECT id FROM alerts ORDER BY at DESC, id DESC LIMIT ?1)",
        [ALERTS_KEPT],
    )?;
    Ok(id)
}

pub fn stored_alerts(connection: &Connection) -> rusqlite::Result<Vec<StoredAlert>> {
    connection
        .prepare(
            "SELECT id, entry_id, market_name, total_cents, target_cents, url, at, seen
             FROM alerts ORDER BY id",
        )?
        .query_map([], |row| {
            Ok(StoredAlert {
                id: row.get(0)?,
                entry_id: row.get(1)?,
                market_name: row.get(2)?,
                total_cents: row.get(3)?,
                target_cents: row.get(4)?,
                url: row.get(5)?,
                at: row.get(6)?,
                seen: row.get(7)?,
            })
        })?
        .collect()
}

pub fn alerts(connection: &Connection) -> rusqlite::Result<Vec<AlertEvent>> {
    connection
        .prepare(
            "SELECT a.id, a.entry_id, e.side, e.name, a.market_name, a.total_cents, a.target_cents, a.url, a.at, a.seen
             FROM alerts a JOIN entries e ON e.id = a.entry_id ORDER BY a.at DESC, a.id DESC",
        )?
        .query_map([], |row| {
            Ok(AlertEvent {
                id: row.get(0)?,
                entry_id: row.get(1)?,
                side: side(row.get(2)?),
                item: CatalogItem { name: row.get(3)?, image_url: None, category: None, rarity_color: None },
                market_name: row.get(4)?,
                total_cents: row.get(5)?,
                target_cents: row.get(6)?,
                url: row.get(7)?,
                at: row.get(8)?,
                seen: row.get(9)?,
            })
        })?
        .collect()
}

pub fn unseen(connection: &Connection) -> rusqlite::Result<u32> {
    connection.query_row(
        "SELECT (SELECT count(*) FROM alerts WHERE seen = 0) + (SELECT count(*) FROM notices WHERE seen = 0)",
        [],
        |row| row.get(0),
    )
}

pub fn mark_seen(connection: &Connection) -> rusqlite::Result<()> {
    connection.execute_batch(
        "UPDATE alerts SET seen = 1 WHERE seen = 0; UPDATE notices SET seen = 1 WHERE seen = 0;",
    )
}

pub fn notices(connection: &Connection) -> rusqlite::Result<Vec<StoredNotice>> {
    connection
        .prepare("SELECT key, kind, title, text, name, at, seen FROM notices ORDER BY at, key")?
        .query_map([], |row| {
            let kind: String = row.get(1)?;
            Ok(StoredNotice {
                key: row.get(0)?,
                kind: if kind == LOCKS_OPEN {
                    NoticeKind::LocksOpen
                } else {
                    NoticeKind::Bargain
                },
                title: row.get(2)?,
                text: row.get(3)?,
                name: row.get(4)?,
                at: row.get(5)?,
                seen: row.get(6)?,
            })
        })?
        .collect()
}

pub fn insert_notice(connection: &Connection, notice: &StoredNotice) -> rusqlite::Result<bool> {
    let kind = match notice.kind {
        NoticeKind::LocksOpen => LOCKS_OPEN,
        NoticeKind::Bargain => "bargain",
    };
    let inserted = connection.execute(
        "INSERT INTO notices (key, kind, title, text, name, at, seen)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT DO NOTHING",
        params![
            notice.key,
            kind,
            notice.title,
            notice.text,
            notice.name,
            notice.at,
            notice.seen
        ],
    )?;
    connection.execute(
        "DELETE FROM notices WHERE key NOT IN (SELECT key FROM notices ORDER BY at DESC LIMIT ?1)",
        [ALERTS_KEPT],
    )?;
    Ok(inserted == 1)
}

pub fn purchases(connection: &Connection) -> rusqlite::Result<Vec<StoredPurchase>> {
    connection
        .prepare(
            "SELECT id, name, float_value, paint_seed, quantity, price_cents, bought_at, sold_cents, sold_at
             FROM purchases ORDER BY id",
        )?
        .query_map([], |row| {
            Ok(StoredPurchase {
                id: row.get(0)?,
                name: row.get(1)?,
                float_value: row.get(2)?,
                paint_seed: row.get(3)?,
                quantity: row.get(4)?,
                price_cents: row.get(5)?,
                bought_at: row.get(6)?,
                sold_cents: row.get(7)?,
                sold_at: row.get(8)?,
            })
        })?
        .collect()
}

pub fn insert_purchase(connection: &Connection, purchase: &StoredPurchase) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO purchases (id, name, float_value, paint_seed, quantity, price_cents, bought_at, sold_cents, sold_at)
         VALUES (nullif(?1, 0), ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            purchase.id,
            purchase.name,
            purchase.float_value,
            purchase.paint_seed,
            purchase.quantity,
            purchase.price_cents,
            purchase.bought_at,
            purchase.sold_cents,
            purchase.sold_at
        ],
    )?;
    Ok(())
}

pub fn remove_purchase(connection: &Connection, id: i64) -> rusqlite::Result<()> {
    connection.execute("DELETE FROM purchases WHERE id = ?1", [id])?;
    Ok(())
}

pub fn depot_days(connection: &Connection) -> rusqlite::Result<Vec<DepotDay>> {
    connection
        .prepare(
            "SELECT day, wait_cents, instant_cents, moved_cents, pieces, unpriced
             FROM depot_days ORDER BY day",
        )?
        .query_map([], |row| {
            Ok(DepotDay {
                day: row.get(0)?,
                wait_cents: row.get(1)?,
                instant_cents: row.get(2)?,
                moved_cents: row.get(3)?,
                pieces: row.get(4)?,
                unpriced: row.get(5)?,
            })
        })?
        .collect()
}

pub fn put_depot_day(connection: &Connection, day: &DepotDay) -> rusqlite::Result<bool> {
    let changed = connection.execute(
        "INSERT INTO depot_days (day, wait_cents, instant_cents, moved_cents, pieces, unpriced)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (day) DO UPDATE SET wait_cents = excluded.wait_cents, instant_cents = excluded.instant_cents,
             moved_cents = excluded.moved_cents, pieces = excluded.pieces, unpriced = excluded.unpriced
         WHERE (wait_cents, instant_cents, moved_cents, pieces, unpriced)
             IS NOT (excluded.wait_cents, excluded.instant_cents, excluded.moved_cents, excluded.pieces, excluded.unpriced)",
        params![
            day.day,
            day.wait_cents,
            day.instant_cents,
            day.moved_cents,
            day.pieces,
            day.unpriced
        ],
    )?;
    Ok(changed == 1)
}

pub fn loadouts(connection: &Connection) -> rusqlite::Result<Vec<Loadout>> {
    connection
        .prepare("SELECT id, name, budget_cents, slots FROM loadouts ORDER BY id")?
        .query_map([], |row| {
            let slots: String = row.get(3)?;
            Ok(Loadout {
                id: row.get(0)?,
                name: row.get(1)?,
                budget_cents: row.get(2)?,
                slots: serde_json::from_str(&slots).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(3, Type::Text, Box::new(error))
                })?,
                skins: Vec::new(),
            })
        })?
        .collect()
}

pub fn insert_loadout(
    connection: &Connection,
    loadout: &LoadoutDraft,
    limit: usize,
) -> rusqlite::Result<Option<i64>> {
    let inserted = connection.execute(
        "INSERT INTO loadouts (id, name, budget_cents, slots)
         SELECT ?1, ?2, ?3, ?4 WHERE (SELECT count(*) FROM loadouts) < ?5",
        params![
            loadout.id,
            loadout.name,
            loadout.budget_cents,
            json(&loadout.slots),
            i64::try_from(limit).unwrap_or(i64::MAX)
        ],
    )?;
    Ok((inserted == 1).then(|| connection.last_insert_rowid()))
}

pub fn update_loadout(
    connection: &Connection,
    id: i64,
    loadout: &LoadoutDraft,
) -> rusqlite::Result<bool> {
    let updated = connection.execute(
        "UPDATE loadouts SET name = ?2, budget_cents = ?3, slots = ?4 WHERE id = ?1",
        params![id, loadout.name, loadout.budget_cents, json(&loadout.slots)],
    )?;
    Ok(updated == 1)
}

pub fn remove_loadout(connection: &Connection, id: i64) -> rusqlite::Result<bool> {
    Ok(connection.execute("DELETE FROM loadouts WHERE id = ?1", [id])? == 1)
}

pub struct Point {
    pub name: String,
    pub ask_cents: Option<Cents>,
    pub bid_cents: Option<Cents>,
}

pub fn insert_points(
    connection: &Connection,
    market_id: &str,
    at: UnixMs,
    points: &[Point],
) -> rusqlite::Result<()> {
    let mut item = connection.prepare_cached("INSERT OR IGNORE INTO items (name) VALUES (?1)")?;
    let mut price = connection.prepare_cached(
        "INSERT INTO price_points SELECT id, ?2, ?3, ?4, ?5 FROM items WHERE name = ?1 AND NOT EXISTS (
             SELECT 1 FROM price_points p
             WHERE p.item_id = items.id AND p.market_id = ?2 AND p.at BETWEEN ?3 - ?6 AND ?3
         )",
    )?;
    for point in points {
        item.execute([&point.name])?;
        price.execute(params![
            point.name,
            market_id,
            at,
            point.ask_cents,
            point.bid_cents,
            POINT_PAUSE - 1
        ])?;
    }
    Ok(())
}

pub fn item_ids(connection: &Connection) -> rusqlite::Result<Vec<i64>> {
    connection
        .prepare("SELECT id FROM items")?
        .query_map([], |row| row.get(0))?
        .collect()
}

pub fn thin_points(connection: &Connection, item: i64, now: UnixMs) -> rusqlite::Result<usize> {
    let mut thin = connection.prepare_cached(
        "DELETE FROM price_points WHERE (item_id, market_id, at) IN (
             SELECT item_id, market_id, at FROM price_points old
             WHERE item_id = ?1 AND at < ?2 AND (?3 IS NULL OR EXISTS (
                 SELECT 1 FROM price_points later
                 WHERE later.item_id = ?1 AND later.market_id = old.market_id
                   AND later.at > old.at AND later.at < (old.at / ?3 + 1) * ?3
             )) LIMIT ?4
         )",
    )?;
    HISTORY_STEPS.iter().try_fold(0, |deleted, (age, step)| {
        let more = thin.execute(params![item, now - age, step, THINNED_AT_ONCE])?;
        Ok(deleted + more)
    })
}

pub fn points(
    connection: &Connection,
    name: &str,
    since: UnixMs,
) -> rusqlite::Result<Vec<PricePoint>> {
    connection
        .prepare(
            "SELECT p.at, p.market_id, p.ask_cents, p.bid_cents
             FROM price_points p JOIN items i ON i.id = p.item_id
             WHERE i.name = ?1 AND p.at >= ?2 ORDER BY p.at, p.market_id",
        )?
        .query_map(params![name, since], |row| {
            Ok(PricePoint {
                at: row.get(0)?,
                market_id: row.get(1)?,
                ask_cents: row.get(2)?,
                bid_cents: row.get(3)?,
            })
        })?
        .collect()
}
