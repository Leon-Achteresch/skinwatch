use rusqlite::Connection;

use super::*;
use crate::db::{self, Db, Point};

#[tokio::test(start_paused = true)]
async fn a_restart_keeps_prices_entries_and_choices() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let entry = app.add(Side::Buy, REDLINE, Some(1_500)).await;
    market.set(&[(REDLINE, 2_222)]);
    app.advance(620).await;
    assert_eq!(app.sellers(REDLINE).await, [("good".into(), 2_222)]);
    app.stop().await;

    let app = open_at(
        config(dir.path(), &[&market]),
        Arc::default(),
        START + 700_000,
    )
    .unwrap();
    assert_eq!(app.sellers(REDLINE).await, [("good".into(), 2_222)]);
    assert_eq!(app.engine.list_entries().await.unwrap(), [entry]);
    assert_eq!(app.health("good").await, MarketHealth::Ok);
    app.run();
    app.settle().await;
    assert_eq!(market.calls().len(), 2);
}

#[tokio::test]
async fn a_damaged_database_is_kept_as_a_backup() {
    let dir = tempfile::tempdir().unwrap();
    let junk = "das ist keine Datenbank ".repeat(200);
    std::fs::write(dir.path().join(db::FILE), &junk).unwrap();
    let app = open(dir.path(), &[]);
    let backup = format!("skinwatch-beschaedigt-{START}.db");
    assert!(app.engine.startup_notice().unwrap().contains(&backup));
    assert_eq!(
        std::fs::read_to_string(dir.path().join(backup)).unwrap(),
        junk
    );
    assert!(app.engine.list_entries().await.unwrap().is_empty());
    drop(app);
    assert_eq!(open(dir.path(), &[]).engine.startup_notice(), None);
}

#[test]
fn a_database_with_broken_pages_is_noticed() {
    let dir = tempfile::tempdir().unwrap();
    let (stored, _) = Db::open(dir.path(), START).unwrap();
    let text = "x".repeat(60_000);
    stored
        .now(|connection| (0..20).try_for_each(|key| db::put(connection, &key.to_string(), &text)))
        .unwrap();
    stored
        .now(|connection| connection.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())))
        .unwrap();
    drop(stored);
    let file = dir.path().join(db::FILE);
    let mut bytes = std::fs::read(&file).unwrap();
    let middle = bytes.len() / 2;
    bytes[8_192..middle].fill(0xAB);
    std::fs::write(&file, bytes).unwrap();
    let (_, notice) = Db::open(dir.path(), START).unwrap();
    assert!(notice.is_some());
}

#[test]
fn a_newer_database_is_refused_and_not_touched() {
    let dir = tempfile::tempdir().unwrap();
    drop(Db::open(dir.path(), START).unwrap());
    let file = dir.path().join(db::FILE);
    Connection::open(&file)
        .unwrap()
        .pragma_update(None, "user_version", 99)
        .unwrap();
    let before = std::fs::read(&file).unwrap();
    let error = Db::open(dir.path(), START).unwrap_err();
    assert_eq!(error.code, "storage");
    assert!(error.message.contains("neueren"));
    assert_eq!(std::fs::read(&file).unwrap(), before);
}

#[test]
fn an_empty_database_is_migrated_and_private() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join(db::FILE);
    std::fs::write(&file, "").unwrap();
    let (stored, notice) = Db::open(dir.path(), START).unwrap();
    assert_eq!(notice, None);
    let version: i64 = stored
        .now(|connection| connection.pragma_query_value(None, "user_version", |row| row.get(0)))
        .unwrap();
    assert_eq!(version, 1);
    #[cfg(unix)]
    for name in [db::FILE.to_owned(), format!("{}-wal", db::FILE)] {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(dir.path().join(name))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }
}

fn add_points(connection: &Connection, name: &str, market: &str, times: impl Iterator<Item = i64>) {
    let point = Point {
        name: name.into(),
        ask_cents: Some(1_234),
        bid_cents: Some(1_100),
    };
    for at in times {
        db::insert_points(connection, market, at, std::slice::from_ref(&point)).unwrap();
    }
}

fn thin(stored: &Db, now: UnixMs) {
    stored
        .now(|connection| {
            for item in db::item_ids(connection)? {
                while db::thin_points(connection, item, now)? > 0 {}
            }
            Ok(())
        })
        .unwrap();
}

#[test]
fn price_points_come_every_half_hour_and_thin_out_to_days_and_weeks() {
    let dir = tempfile::tempdir().unwrap();
    let (stored, _) = Db::open(dir.path(), START).unwrap();
    let week = 7 * DAY;
    let monday = START - START % week;
    let half_hour = 30 * 60_000;
    let times = (0..3 * 24 * 6).map(|step| monday + step * 10 * 60_000);
    let weeks = (0..60).map(|index| monday - index * DAY - half_hour);
    stored
        .now(|connection| {
            add_points(connection, REDLINE, "good", times);
            add_points(connection, REDLINE, "other", weeks);
            Ok(())
        })
        .unwrap();
    let points = |market: &str| -> Vec<_> {
        let points = stored
            .now(|connection| db::points(connection, REDLINE, 0))
            .unwrap();
        let points = points.iter().filter(|point| point.market_id == market);
        points.map(|point| point.at - monday).collect()
    };
    assert_eq!(points("good").len(), 3 * 48);

    thin(&stored, monday + 4 * DAY);
    let kept = points("good");
    assert_eq!(kept[..3], [DAY - half_hour, 2 * DAY - half_hour, 2 * DAY]);
    assert_eq!(kept.len(), 2 + 48);
    assert_eq!(points("other").len(), 60);

    thin(&stored, monday + 90 * DAY);
    let ends: Vec<_> = (0..9)
        .rev()
        .map(|index| -index * week - half_hour)
        .collect();
    assert_eq!(points("other"), ends);
    thin(&stored, monday + 380 * DAY);
    assert_eq!(points("other"), ends[6..]);
    thin(&stored, monday + 500 * DAY);
    assert!(points("good").is_empty() && points("other").is_empty());
}

#[test]
fn a_large_backlog_is_thinned_in_small_batches_without_temporary_files() {
    let dir = tempfile::tempdir().unwrap();
    let (stored, _) = Db::open(dir.path(), START).unwrap();
    stored
        .now(|connection| {
            let temp_store: i64 =
                connection.pragma_query_value(None, "temp_store", |row| row.get(0))?;
            assert_eq!(temp_store, 2);
            connection.execute("INSERT INTO items VALUES (1, ?1)", [REDLINE])?;
            connection.execute(
                "WITH RECURSIVE step (n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM step WHERE n < 119999)
                 INSERT INTO price_points
                 SELECT 1, 'markt' || (n % 10), ?1 - (n / 10) * 1800000, 1234, NULL FROM step",
                [START],
            )?;
            let mut batches = 0;
            loop {
                let deleted = db::thin_points(connection, 1, START)?;
                assert!(deleted <= 3 * db::THINNED_AT_ONCE as usize);
                if deleted == 0 {
                    break;
                }
                batches += 1;
            }
            assert!(batches >= 20);
            let left: i64 =
                connection.query_row("SELECT count(*) FROM price_points", [], |row| row.get(0))?;
            assert!((10 * 200..=10 * 215).contains(&left), "{left}");
            Ok(())
        })
        .unwrap();
}
