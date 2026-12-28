use std::sync::atomic::AtomicBool;

use skinwatch_core::types::PricePoint;

use super::*;
use crate::{ARCHIVE_REFUSED, ArchivedPrices, Price, PriceArchive};

type Stored = (String, Vec<(String, i64)>);

#[derive(Default)]
struct Shelf {
    stored: Mutex<Vec<Stored>>,
    asked: Mutex<Vec<String>>,
    lost: AtomicBool,
    refuses: Mutex<Option<String>>,
    hangs: AtomicBool,
}

impl Shelf {
    async fn answer(&self) -> Result<(), EngineError> {
        if self.hangs.load(Ordering::Relaxed) {
            std::future::pending::<()>().await;
        }
        if self.lost.load(Ordering::Relaxed) {
            return Err(EngineError::new("archive", "Weg."));
        }
        Ok(())
    }

    fn stored(&self) -> Vec<Stored> {
        self.stored.lock().unwrap().clone()
    }
}

#[async_trait]
impl PriceArchive for Shelf {
    async fn store(&self, prices: &ArchivedPrices) -> Result<(), EngineError> {
        self.answer().await?;
        if self.refuses.lock().unwrap().as_ref() == Some(&prices.market_id) {
            return Err(EngineError::new(ARCHIVE_REFUSED, "Zu lang."));
        }
        let cents = prices.prices.iter();
        let cents = cents.map(|(name, price)| (name.to_string(), price.ask_cents.unwrap()));
        let mut cents: Vec<_> = cents.collect();
        cents.sort();
        let mut stored = self.stored.lock().unwrap();
        stored.push((prices.market_id.clone(), cents));
        Ok(())
    }

    async fn latest(&self, market_id: &str) -> Result<Option<ArchivedPrices>, EngineError> {
        self.asked.lock().unwrap().push(market_id.into());
        self.answer().await?;
        let price = Price {
            ask_cents: Some(1_900),
            ask_count: Some(20),
            bid_cents: None,
            bid_count: None,
            fetched_at: START - 60_000,
        };
        Ok((market_id == "good").then(|| ArchivedPrices {
            market_id: market_id.into(),
            updated_at: START - 60_000,
            fetched_at: START - 60_000,
            prices: Arc::new([(REDLINE.into(), price)].into()),
            ..ArchivedPrices::default()
        }))
    }

    async fn history(&self, name: &str, since: UnixMs) -> Result<Vec<PricePoint>, EngineError> {
        self.answer().await?;
        assert!((START - 30 * DAY..START).contains(&since));
        Ok(vec![PricePoint {
            at: START + 700_000,
            market_id: name.into(),
            ask_cents: Some(5),
            bid_cents: None,
        }])
    }
}

fn with_archive(dir: &Path, markets: &[&Arc<Fake>], shelf: &Arc<Shelf>) -> App {
    let config = EngineConfig {
        archive: Some(shelf.clone()),
        ..config(dir, markets)
    };
    let app = open_at(config, Arc::default(), START).unwrap();
    app.run();
    app
}

fn row(name: &str, cents: i64) -> (String, i64) {
    (name.into(), cents)
}

#[tokio::test(start_paused = true)]
async fn all_skins_are_archived_and_an_outage_is_made_up_for() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("new", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let shelf = Arc::new(Shelf::default());
    let app = with_archive(dir.path(), &[&market], &shelf);
    app.settle().await;
    let first = ("new".into(), vec![row(REDLINE, 2_000), row(ASIIMOV, 9_000)]);
    assert_eq!(shelf.stored(), std::slice::from_ref(&first));

    shelf.lost.store(true, Ordering::Relaxed);
    market.set(&[(REDLINE, 2_100)]);
    app.advance(910).await;
    assert_eq!(app.sellers(REDLINE).await, [("new".into(), 2_100)]);
    assert_eq!(shelf.stored(), std::slice::from_ref(&first));

    shelf.lost.store(false, Ordering::Relaxed);
    app.advance(10).await;
    assert_eq!(shelf.stored(), std::slice::from_ref(&first));
    market.answer(Err(broken()));
    app.advance(910).await;
    let made_up = ("new".into(), vec![row(REDLINE, 2_100)]);
    assert_eq!(shelf.stored()[..2], [first, made_up]);
}

#[tokio::test(start_paused = true)]
async fn one_refused_market_stops_neither_the_others_nor_the_history() {
    let dir = tempfile::tempdir().unwrap();
    let bad = Arc::new(fake("bad", &[(REDLINE, 1_000)]));
    let good = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let shelf = Arc::new(Shelf::default());
    *shelf.refuses.lock().unwrap() = Some("bad".into());
    let app = with_archive(dir.path(), &[&bad, &good], &shelf);
    app.settle().await;
    app.advance(910).await;
    let stored = shelf.stored();
    assert!(stored.len() > 1 && stored.iter().all(|(market, _)| market == "good"));
    let history = app.engine.archived_history(REDLINE, START - DAY).await;
    assert_eq!(history.unwrap().len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_hanging_archive_holds_up_neither_prices_nor_answers() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("new", &[(REDLINE, 2_000)]));
    let shelf = Arc::new(Shelf::default());
    shelf.hangs.store(true, Ordering::Relaxed);
    let app = with_archive(dir.path(), &[&market], &shelf);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    market.set(&[(REDLINE, 2_100)]);
    app.advance(910).await;
    assert_eq!(app.sellers(REDLINE).await, [("new".into(), 2_100)]);

    let asked = Instant::now();
    for _ in 0..3 {
        let history = app.engine.item_history(REDLINE, 30).await.unwrap();
        assert_eq!(history.points[0].ask_cents, Some(2_100));
    }
    assert!(asked.elapsed() <= Duration::from_secs(4));
}

#[tokio::test(start_paused = true)]
async fn an_empty_cache_starts_with_the_archived_prices() {
    let dir = tempfile::tempdir().unwrap();
    let slow = |id| {
        Arc::new(Fake {
            delay: Duration::from_secs(30),
            ..fake(id, &[(REDLINE, 2_000)])
        })
    };
    let (good, new) = (slow("good"), slow("new"));
    let shelf = Arc::new(Shelf::default());
    let app = with_archive(dir.path(), &[&good, &new], &shelf);
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(app.sellers(REDLINE).await, [("good".into(), 1_900)]);
    app.settle().await;
    assert_eq!(app.sellers(REDLINE).await.len(), 2);
    assert!(app.sellers(REDLINE).await.contains(&("good".into(), 2_000)));
    app.stop().await;

    let shelf = Arc::new(Shelf::default());
    let app = with_archive(dir.path(), &[&good, &new], &shelf);
    app.settle().await;
    assert!(shelf.asked.lock().unwrap().is_empty());
}

#[tokio::test(start_paused = true)]
async fn history_comes_from_the_archive_and_falls_back_to_the_own_points() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("new", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let shelf = Arc::new(Shelf::default());
    let app = with_archive(dir.path(), &[&market], &shelf);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    app.advance(910).await;
    app.advance(1_810).await;
    let asks = async |name: &str| -> Vec<_> {
        let points = app.engine.item_history(name, 30).await.unwrap().points;
        points
            .into_iter()
            .map(|point| point.ask_cents.unwrap())
            .collect()
    };
    assert_eq!(asks(ASIIMOV).await, [5]);
    assert_eq!(asks(REDLINE).await, [2_000, 5]);

    shelf.lost.store(true, Ordering::Relaxed);
    assert_eq!(asks(ASIIMOV).await, [0_i64; 0]);
    let own = asks(REDLINE).await;
    assert!(own.len() >= 2 && own.iter().all(|cents| *cents == 2_000));

    shelf.lost.store(false, Ordering::Relaxed);
    app.advance(910).await;
    assert_eq!(asks(ASIIMOV).await, [5]);
}
