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

#[test]
fn price_points_come_every_half_hour_and_thin_out() {
    let dir = tempfile::tempdir().unwrap();
    let (stored, _) = Db::open(dir.path(), START).unwrap();
    let minute = 60_000;
    let midnight = START - START % DAY;
    stored
        .now(|connection| {
            for step in 0..(3 * 24 * 6) {
                let point = Point {
                    name: REDLINE.into(),
                    ask_cents: Some(step),
                    bid_cents: None,
                };
                db::insert_points(connection, "good", midnight + step * 10 * minute, &[point])?;
            }
            Ok(())
        })
        .unwrap();
    let points = |since| {
        stored
            .now(|connection| db::points(connection, REDLINE, since))
            .unwrap()
    };
    assert_eq!(points(0).len(), 3 * 48);
    stored
        .now(|connection| db::thin_points(connection, midnight + 2 * DAY, 0))
        .unwrap();
    let kept: Vec<_> = points(0)
        .iter()
        .take(3)
        .map(|point| point.at - midnight)
        .collect();
    assert_eq!(kept, [DAY - 30 * minute, 2 * DAY - 30 * minute, 2 * DAY]);
    assert_eq!(points(0).len(), 2 + 48);
    stored
        .now(|connection| db::thin_points(connection, 0, midnight + 2 * DAY))
        .unwrap();
    assert_eq!(points(0).len(), 48);
    assert_eq!(points(midnight + 3 * DAY - 60 * minute).len(), 2);
}
