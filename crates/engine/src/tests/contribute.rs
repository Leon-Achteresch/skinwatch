use std::io::Write;

use flate2::Compression;
use flate2::write::GzEncoder;
use serde_json::{Value, json};
use skinwatch_core::types::PricePoint;

use super::*;
use crate::{ArchivedPrices, Contribution, Price, PriceArchive};

pub const MAC: &str = "mac-1";
const MINUTE: i64 = 60_000;

pub fn state_of(market: &str, at: UnixMs, prices: &[(&str, i64)]) -> ArchivedPrices {
    let prices = prices.iter().map(|(name, cents)| {
        let price = Price {
            ask_cents: Some(*cents),
            ask_count: Some(1),
            bid_cents: None,
            bid_count: None,
            fetched_at: at,
        };
        ((*name).into(), price)
    });
    ArchivedPrices {
        market_id: market.into(),
        updated_at: at,
        fetched_at: at,
        prices: Arc::new(prices.collect()),
        ..ArchivedPrices::default()
    }
}

fn many(count: usize, cents: i64) -> Vec<(String, i64)> {
    let names = (0..count).map(|number| format!("Skin {number}"));
    names.map(|name| (name, cents)).collect()
}

fn borrowed(prices: &[(String, i64)]) -> Vec<(&str, i64)> {
    let prices = prices.iter();
    prices.map(|(name, cents)| (&**name, *cents)).collect()
}

fn packed(content: &[u8]) -> Vec<u8> {
    let mut packed = GzEncoder::new(Vec::new(), Compression::fast());
    packed.write_all(content).unwrap();
    packed.finish().unwrap()
}

impl App {
    async fn deliver(&self, prices: &ArchivedPrices) -> Result<bool, EngineError> {
        let packed = Contribution::pack(prices).unwrap();
        self.engine.contribute(MAC, packed).await
    }

    async fn refusal(&self, packed: Vec<u8>) -> &'static str {
        let refused = self.engine.contribute(MAC, packed).await;
        refused.unwrap_err().code
    }
}

struct Line(Arc<Engine>);

#[async_trait]
impl PriceArchive for Line {
    async fn store(&self, prices: &ArchivedPrices) -> Result<(), EngineError> {
        let packed = Contribution::pack(prices)?;
        self.0.contribute(MAC, packed).await.map(|_| ())
    }

    async fn latest(&self, _market_id: &str) -> Result<Option<ArchivedPrices>, EngineError> {
        Ok(None)
    }

    async fn history(&self, _name: &str, _since: UnixMs) -> Result<Vec<PricePoint>, EngineError> {
        Ok(Vec::new())
    }
}

fn mac(dir: &Path, markets: &[&Arc<Fake>], server: &App) -> App {
    let config = EngineConfig {
        archive: Some(Arc::new(Line(server.engine.clone()))),
        ..config(dir, markets)
    };
    let now = server.engine.now();
    let mac = open_at(config, Arc::default(), now).unwrap();
    let engine = mac.engine.clone();
    tokio::spawn(async move { engine.collect().await });
    mac
}

async fn work_together(mac: &App, server: &App, minutes: usize) {
    for _ in 0..minutes {
        mac.engine.follow(Some(server.engine.price_demand()));
        tokio::time::sleep(Duration::from_secs(60)).await;
    }
}

#[tokio::test(start_paused = true)]
async fn the_newer_state_wins_and_an_older_one_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[]));
    let mut app = open(dir.path(), &[&market]);
    let first = state_of("good", START - 5 * MINUTE, &[(REDLINE, 2_000)]);
    assert!(app.deliver(&first).await.unwrap());
    assert_eq!(app.open(REDLINE).await, [("good".into(), 2_000)]);
    assert!(app.drain().contains(&EngineEvent::PricesUpdated));

    let older = state_of("good", START - 6 * MINUTE, &[(REDLINE, 1_000)]);
    assert!(!app.deliver(&older).await.unwrap());
    assert_eq!(app.sellers(REDLINE).await, [("good".into(), 2_000)]);
    assert_eq!(
        app.market("good").await.updated_at,
        Some(START - 5 * MINUTE)
    );

    let newer = state_of("good", START, &[(REDLINE, 2_100), (ASIIMOV, 9_000)]);
    assert!(app.deliver(&newer).await.unwrap());
    assert_eq!(app.sellers(REDLINE).await, [("good".into(), 2_100)]);
    app.stop().await;

    let app = open(dir.path(), &[&market]);
    assert_eq!(app.open(REDLINE).await, [("good".into(), 2_100)]);
    assert!(market.calls().is_empty());
}

#[tokio::test(start_paused = true)]
async fn an_empty_or_much_smaller_state_never_replaces_a_good_one() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[]));
    let app = open(dir.path(), &[&market]);
    let good = many(200, 2_000);
    let good = state_of("good", START - MINUTE, &borrowed(&good));
    assert!(app.deliver(&good).await.unwrap());

    let small = many(99, 1);
    for prices in [&[][..], &borrowed(&small)] {
        let refused = app.deliver(&state_of("good", START, prices)).await;
        assert_eq!(refused.unwrap_err().code, "implausible");
        assert_eq!(app.market("good").await.item_count, 200);
    }
    let enough = many(100, 1_900);
    let enough = state_of("good", START, &borrowed(&enough));
    assert!(app.deliver(&enough).await.unwrap());
    assert_eq!(app.market("good").await.item_count, 100);

    app.clock_error.store(2 * DAY, Ordering::Relaxed);
    let after_two_days = state_of("good", START + 2 * DAY, &[(REDLINE, 1_800)]);
    assert!(app.deliver(&after_two_days).await.unwrap());
    assert_eq!(app.market("good").await.item_count, 1);
}

#[tokio::test(start_paused = true)]
async fn an_own_answer_that_is_much_smaller_is_a_failure() {
    let dir = tempfile::tempdir().unwrap();
    let good = many(200, 2_000);
    let market = Arc::new(fake("good", &borrowed(&good)));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    market.answer(Ok(asks(&[(REDLINE, 1)]).into()));
    app.advance(620).await;
    let status = app.market("good").await;
    assert_eq!(
        (status.item_count, status.health),
        (200, MarketHealth::Stale)
    );
    app.advance(310).await;
    assert_eq!(app.health("good").await, MarketHealth::Ok);
}

#[tokio::test(start_paused = true)]
async fn odd_contributions_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let good = Arc::new(fake("good", &[]));
    let mut link = fake("link", &[]);
    link.info.access = MarketAccess::LinkOnly;
    let app = open(dir.path(), &[&good, &Arc::new(link)]);
    let with = |change: &dyn Fn(&mut Value)| {
        let mut content = json!({
            "market": "good",
            "updatedAt": START,
            "checkedAt": START,
            "prices": [[REDLINE, 2_000, 1, null, null, 0]],
            "answered": {},
        });
        change(&mut content);
        packed(content.to_string().as_bytes())
    };
    let odd: [&dyn Fn(&mut Value); 13] = [
        &|content| content["market"] = json!("unbekannt"),
        &|content| content["market"] = json!("link"),
        &|content| content["updatedAt"] = json!(START + 2 * MINUTE),
        &|content| content["checkedAt"] = json!(START + 2 * MINUTE),
        &|content| content["updatedAt"] = json!(0),
        &|content| content["prices"][0][0] = json!(" "),
        &|content| content["prices"][0][0] = json!("a\nb"),
        &|content| content["prices"][0][0] = json!("a".repeat(201)),
        &|content| content["prices"][0][1] = json!(0),
        &|content| content["prices"][0][1] = json!(i64::from(i32::MAX) + 1),
        &|content| content["prices"][0][1] = json!(19.99),
        &|content| content["prices"][0][5] = json!(-1),
        &|content| content["answered"] = json!({ REDLINE: START + 2 * MINUTE }),
    ];
    for (number, change) in odd.into_iter().enumerate() {
        let code = app.refusal(with(change)).await;
        assert_eq!(code, "invalid_input", "{number}");
    }
    let bomb = packed(&vec![b' '; 33 * 1024 * 1024]);
    assert!(bomb.len() < 1024 * 1024);
    for unreadable in [Vec::new(), b"{}".to_vec(), packed(b"[]"), bomb] {
        assert_eq!(app.refusal(unreadable).await, "invalid_input");
    }
    assert_eq!(app.market("good").await.item_count, 0);
    let taken = app.engine.contribute(MAC, with(&|_| {})).await;
    assert!(taken.unwrap());
}

#[tokio::test(start_paused = true)]
async fn answers_for_single_skins_are_merged() {
    let dir = tempfile::tempdir().unwrap();
    let mut market = fake("single", &[]);
    market.coverage = Coverage::WantedOnly { max_items: 5 };
    let app = open(dir.path(), &[&Arc::new(market)]);
    let answered = |at: UnixMs, names: &[&str], prices: &[(&str, i64)]| ArchivedPrices {
        answered: names.iter().map(|name| ((*name).into(), at)).collect(),
        ..state_of("single", at, prices)
    };
    let both = [(REDLINE, 2_000), (ASIIMOV, 9_000)];
    let first = answered(START - 9 * MINUTE, &[REDLINE, ASIIMOV], &both);
    assert!(app.deliver(&first).await.unwrap());
    let second = answered(START - 5 * MINUTE, &[REDLINE], &[(REDLINE, 2_100)]);
    assert!(app.deliver(&second).await.unwrap());
    assert_eq!(app.open(REDLINE).await, [("single".into(), 2_100)]);
    assert_eq!(app.open(ASIIMOV).await, [("single".into(), 9_000)]);

    let sold_out = answered(START - MINUTE, &[REDLINE], &[]);
    assert!(app.deliver(&sold_out).await.unwrap());
    assert!(app.open(REDLINE).await.is_empty());
    assert_eq!(app.open(ASIIMOV).await, [("single".into(), 9_000)]);
}

#[tokio::test(start_paused = true)]
async fn a_market_whose_key_lies_on_the_mac_is_usable_everywhere() {
    let dir = tempfile::tempdir().unwrap();
    let mut market = fake("locked", &[]);
    market.info.access = MarketAccess::RequiresKey;
    let market = Arc::new(market);
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    assert_eq!(app.health("locked").await, MarketHealth::MissingKey);
    let prices = state_of("locked", START, &[(REDLINE, 2_000)]);
    assert!(app.deliver(&prices).await.unwrap());
    let status = app.market("locked").await;
    assert_eq!((status.health, status.has_key), (MarketHealth::Ok, false));
    assert_eq!(app.open(REDLINE).await, [("locked".into(), 2_000)]);
    app.advance(3_600).await;
    assert!(market.calls().is_empty());
}

#[tokio::test(start_paused = true)]
async fn the_mac_does_the_work_and_the_server_only_fills_in() {
    let (home, away) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let own = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let theirs = Arc::new(fake("good", &[(REDLINE, 3_000)]));
    let server = open(away.path(), &[&theirs]);
    let mac = mac(home.path(), &[&own], &server);
    tokio::time::sleep(Duration::from_secs(60)).await;
    assert!(own.calls().is_empty());

    mac.engine.follow(Some(server.engine.price_demand()));
    tokio::time::sleep(Duration::from_secs(1)).await;
    server.run();
    work_together(&mac, &server, 60).await;
    assert_eq!(server.open(REDLINE).await, [("good".into(), 2_000)]);
    let delivered = own.calls().len();
    assert!((6..=7).contains(&delivered), "{delivered}");
    assert!(theirs.calls().is_empty());

    mac.engine.follow(None);
    server.advance(900).await;
    assert_eq!(server.sellers(REDLINE).await, [("good".into(), 3_000)]);
    assert_eq!(own.calls().len(), delivered);

    let filled_in = theirs.calls().len();
    work_together(&mac, &server, 30).await;
    assert_eq!(theirs.calls().len(), filled_in);
    assert!(own.calls().len() > delivered);
}

#[tokio::test(start_paused = true)]
async fn a_manual_refresh_reaches_the_mac_that_delivers() {
    let (home, away) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let own = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let theirs = Arc::new(fake("good", &[(REDLINE, 3_000)]));
    let server = open(away.path(), &[&theirs]);
    let mac = mac(home.path(), &[&own], &server);
    work_together(&mac, &server, 1).await;
    server.run();
    work_together(&mac, &server, 6).await;
    assert_eq!((own.calls().len(), theirs.calls().len()), (1, 0));
    own.set(&[(REDLINE, 2_500)]);
    server.engine.refresh_prices().await.unwrap();
    work_together(&mac, &server, 2).await;
    assert_eq!((own.calls().len(), theirs.calls().len()), (2, 0));
    assert_eq!(server.open(REDLINE).await, [("good".into(), 2_500)]);
}

#[tokio::test(start_paused = true)]
async fn a_skin_the_server_cannot_look_up_is_asked_by_the_mac() {
    let (home, away) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let picky = |prices: &[(&str, i64)]| {
        let mut market = fake("steam", prices);
        market.coverage = Coverage::WantedOnly { max_items: 5 };
        market.trigger = Trigger::UserOnly;
        Arc::new(market)
    };
    let own = picky(&[(REDLINE, 2_000)]);
    let theirs = picky(&[]);
    theirs.answer(Err(offline()));
    let good = Arc::new(fake("good", &[(REDLINE, 2_500)]));
    let server = running(away.path(), &[&theirs, &good]);
    server.settle().await;
    let mac = mac(home.path(), &[&own], &server);
    work_together(&mac, &server, 2).await;
    assert!(own.calls().is_empty());

    assert_eq!(server.open(REDLINE).await, [("good".into(), 2_500)]);
    server.settle().await;
    assert_eq!(theirs.calls().len(), 1);
    work_together(&mac, &server, 2).await;
    assert_eq!(own.calls()[0].wanted, [REDLINE]);
    let sellers = [("steam".into(), 2_000), ("good".into(), 2_500)];
    assert_eq!(server.sellers(REDLINE).await, sellers);
    work_together(&mac, &server, 20).await;
    assert_eq!(own.calls().len(), 1);
}
