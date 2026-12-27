use skinwatch_core::types::{AlertEvent, PriceWarning, SalesWindow};

use super::*;
use crate::db;
use crate::schedule::{HOUR, MINUTE};
use crate::state::StoredSales;

fn limited(seconds: u64) -> MarketError {
    MarketError::Http(HttpError::RateLimited {
        retry_after: Some(Duration::from_secs(seconds)),
    })
}

fn picky(id: &str, max_items: usize, hours: u64, prices: &[(&str, i64)]) -> Fake {
    Fake {
        coverage: Coverage::WantedOnly { max_items },
        interval: Duration::from_secs(hours * 3_600),
        ..fake(id, prices)
    }
}

fn restart_at(dir: &Path, markets: &[&Arc<Fake>], start: UnixMs) -> App {
    open_at(config(dir, markets), Arc::default(), start).unwrap()
}

impl App {
    async fn alerts(&self) -> Vec<AlertEvent> {
        self.engine.list_alerts().await.unwrap()
    }

    async fn is_stale(&self, name: &str, market: &str) -> bool {
        let comparison = self.engine.compare_item(name, 1).await.unwrap();
        let mut offers = comparison.buy.iter();
        let offer = offers.find(|offer| offer.market_id == market).unwrap();
        offer.warnings.contains(&PriceWarning::Stale)
    }

    async fn sale_is_an_estimate(&self) -> bool {
        let comparison = self.engine.compare_item(REDLINE, 1).await.unwrap();
        comparison.sell[0]
            .warnings
            .contains(&PriceWarning::AskingPriceOnly)
    }
}

#[tokio::test(start_paused = true)]
async fn an_outage_of_the_cheapest_market_never_repeats_its_alert() {
    let dir = tempfile::tempdir().unwrap();
    let cheap = Arc::new(fake("cheap", &[(REDLINE, 1_900)]));
    let dear = Arc::new(fake("dear", &[(REDLINE, 2_500)]));
    let app = running(dir.path(), &[&cheap, &dear]);
    app.settle().await;
    app.add(Side::Buy, REDLINE, Some(2_000)).await;
    app.advance(700).await;
    assert_eq!(app.alerts().await.len(), 1);
    for _ in 0..5 {
        cheap.answer(Err(broken()));
        app.advance(1_300).await;
    }
    assert_eq!(app.alerts().await.len(), 1);

    app.stop().await;
    cheap.answer(Err(limited(3_600)));
    let app = restart_at(dir.path(), &[&cheap, &dear], START + 3 * HOUR);
    app.run();
    app.advance(8_000).await;
    assert_eq!(app.health("cheap").await, MarketHealth::Ok);
    assert_eq!(app.alerts().await.len(), 1);

    cheap.set(&[(REDLINE, 2_600)]);
    app.advance(1_300).await;
    cheap.set(&[(REDLINE, 1_900)]);
    app.advance(1_300).await;
    assert_eq!(app.alerts().await.len(), 2);
}

#[tokio::test(start_paused = true)]
async fn an_outage_of_the_cheapest_market_does_not_raise_the_sale_estimate() {
    let dir = tempfile::tempdir().unwrap();
    let cheap = Arc::new(fake("cheap", &[(REDLINE, 1_900)]));
    let dear = Arc::new(fake("dear", &[(REDLINE, 2_500)]));
    let app = running(dir.path(), &[&cheap, &dear]);
    app.settle().await;
    app.add(Side::Sell, REDLINE, Some(2_300)).await;
    for _ in 0..3 {
        cheap.answer(Err(broken()));
        app.advance(1_300).await;
    }
    assert!(app.alerts().await.is_empty());
    cheap.set(&[(REDLINE, 2_400)]);
    app.advance(1_300).await;
    assert_eq!(app.alerts().await.len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_market_that_stays_away_does_not_block_alerts_for_ever() {
    let dir = tempfile::tempdir().unwrap();
    let gone = Arc::new(fake("gone", &[(REDLINE, 1_900)]));
    let other = Arc::new(fake("other", &[(REDLINE, 2_500)]));
    let app = running(dir.path(), &[&gone, &other]);
    app.settle().await;
    app.add(Side::Buy, REDLINE, Some(2_000)).await;
    app.advance(700).await;
    (0..99).for_each(|_| gone.answer(Err(broken())));
    app.advance(26 * 3_600).await;
    other.set(&[(REDLINE, 1_800)]);
    app.advance(1_300).await;
    let markets: Vec<_> = app
        .alerts()
        .await
        .into_iter()
        .map(|alert| alert.market_name)
        .collect();
    assert_eq!(markets, ["OTHER", "GONE"]);
}

#[tokio::test(start_paused = true)]
async fn a_crash_right_after_an_alert_does_not_repeat_it() {
    let dir = tempfile::tempdir().unwrap();
    let quick = Arc::new(fake("quick", &[(REDLINE, 2_500)]));
    let slow = Arc::new(fake("slow", &[(REDLINE, 2_400)]));
    let app = running(dir.path(), &[&quick, &slow]);
    app.settle().await;
    app.add(Side::Buy, REDLINE, Some(2_000)).await;
    slow.set(&[(REDLINE, 1_900)]);
    app.advance(700).await;
    assert_eq!(app.alerts().await.len(), 1);

    let slow = Arc::new(Fake {
        delay: Duration::from_secs(30),
        ..fake("slow", &[(REDLINE, 1_900)])
    });
    let again = restart_at(dir.path(), &[&quick, &slow], START + 1_400_000);
    again.run();
    again.advance(700).await;
    assert_eq!(again.alerts().await.len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_limit_in_the_middle_of_a_round_keeps_old_prices_and_the_pause() {
    let dir = tempfile::tempdir().unwrap();
    let names = [REDLINE, ASIIMOV, "Kiste"];
    let prices = names.map(|name| (name, 2_000));
    let bulk = Arc::new(fake("bulk", &prices));
    let market = Arc::new(picky("picky", 5, 1, &prices));
    let app = running(dir.path(), &[&bulk, &market]);
    app.settle().await;
    for name in names {
        app.add(Side::Buy, name, None).await;
    }
    app.advance(60).await;
    let asked_before = market.calls().len();
    market.answer(Ok(Fetched {
        quotes: asks(&[(REDLINE, 1_500)]),
        failed: vec![ASIIMOV.into()],
        not_asked: vec!["Kiste".into()],
        failure: Some(limited(7_200)),
        ..Fetched::default()
    }));
    app.advance(3_600).await;
    assert_eq!(market.calls().len(), asked_before + 1);
    let status = app.market("picky").await;
    assert_eq!(status.health, MarketHealth::Stale);
    let error = status.error.unwrap();
    assert!(
        error.starts_with("Zu viele Anfragen, neuer Versuch in "),
        "{error}"
    );
    for (name, cents, stale) in [
        (REDLINE, 1_500, false),
        (ASIIMOV, 2_000, true),
        ("Kiste", 2_000, true),
    ] {
        let sellers = app.sellers(name).await;
        assert!(sellers.contains(&("picky".into(), cents)), "{name}");
        assert_eq!(app.is_stale(name, "picky").await, stale, "{name}");
    }

    app.advance(6_900).await;
    assert_eq!(market.calls().len(), asked_before + 1);
    app.advance(600).await;
    let next = &market.calls()[asked_before + 1];
    assert_eq!(next.wanted[0], "Kiste");
    assert_eq!(app.health("picky").await, MarketHealth::Ok);
}

#[tokio::test(start_paused = true)]
async fn names_that_did_not_fit_come_first_in_the_next_round() {
    let dir = tempfile::tempdir().unwrap();
    let prices = [(REDLINE, 2_000), (ASIIMOV, 9_000)];
    let bulk = Arc::new(fake("bulk", &prices));
    let market = Arc::new(picky("picky", 5, 1, &prices));
    let app = running(dir.path(), &[&bulk, &market]);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    app.add(Side::Buy, ASIIMOV, None).await;
    app.advance(60).await;
    let before = market.calls().len();
    market.answer(Ok(Fetched {
        quotes: asks(&prices[..1]),
        not_asked: vec![ASIIMOV.into()],
        ..Fetched::default()
    }));
    app.advance(3_600).await;
    assert_eq!(market.calls().len(), before + 1);
    assert_eq!(market.calls()[before].wanted, [REDLINE, ASIIMOV]);
    assert_eq!(app.health("picky").await, MarketHealth::Ok);
    app.advance(3_500).await;
    assert_eq!(market.calls().len(), before + 1);
    app.advance(200).await;
    assert_eq!(market.calls()[before + 1].wanted, [ASIIMOV, REDLINE]);
}

#[tokio::test(start_paused = true)]
async fn more_skins_than_one_round_can_ask_never_look_stale() {
    let dir = tempfile::tempdir().unwrap();
    let names: Vec<_> = (0..30).map(|index| format!("Kiste {index}")).collect();
    let prices: Vec<_> = names.iter().map(|name| (name.as_str(), 2_000)).collect();
    let bulk = Arc::new(fake("bulk", &prices));
    let market = Arc::new(picky("picky", 25, 6, &prices));
    let app = running(dir.path(), &[&bulk, &market]);
    app.settle().await;
    for name in &names {
        app.add(Side::Buy, name, None).await;
    }
    app.advance(13 * 3_600).await;
    for _ in 0..48 {
        app.advance(3_600).await;
        for name in &names {
            assert!(!app.is_stale(name, "picky").await, "{name}");
        }
    }
}

#[tokio::test(start_paused = true)]
async fn stored_sales_are_used_after_a_restart_and_dropped_after_three_days() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let app = open(dir.path(), &[&market]);
    let sold = SalesWindow {
        days: 7,
        median_cents: Some(1_800),
        min_cents: None,
        max_cents: None,
        volume: 90,
    };
    let sales = StoredSales {
        fetched_at: START,
        sales: Arc::new([(REDLINE.to_owned(), vec![sold])].into()),
    };
    app.engine
        .db
        .now(|connection| db::put(connection, "sales", &db::json(&sales)))
        .unwrap();
    app.run();
    app.settle().await;
    app.stop().await;

    let app = restart_at(dir.path(), &[&market], START + 10 * MINUTE);
    assert!(!app.sale_is_an_estimate().await);
    app.run();
    app.advance(2 * 86_400).await;
    assert!(!app.sale_is_an_estimate().await);
    app.advance(86_400).await;
    assert!(app.sale_is_an_estimate().await);
    assert!(app.engine.state().sales.sales.is_empty());
    app.stop().await;

    let app = restart_at(dir.path(), &[&market], START + 60 * DAY);
    assert!(app.sale_is_an_estimate().await);
}

#[tokio::test(start_paused = true)]
async fn a_phase_shows_the_price_of_an_item_market_that_merges_phases() {
    let dir = tempfile::tempdir().unwrap();
    let plain = "★ Karambit | Doppler (Factory New)";
    let second = "★ Karambit | Doppler Phase 2 (Factory New)";
    let bulk = Arc::new(fake("bulk", &[(second, 120_000)]));
    let steam = Arc::new(Fake {
        merges_phases: true,
        trigger: Trigger::UserOnly,
        ..picky("steam", 5, 1, &[])
    });
    steam.answer(Ok(asks(&[(plain, 90_000)]).into()));
    let app = running(dir.path(), &[&bulk, &steam]);
    app.settle().await;
    app.open(second).await;
    app.advance(5).await;
    let offers = app.engine.compare_item(second, 1).await.unwrap().buy;
    let offer = offers.iter().find(|offer| offer.market_id == "steam");
    let offer = offer.unwrap();
    assert_eq!(offer.price_cents, 90_000);
    assert!(offer.warnings.contains(&PriceWarning::AnyPhase));

    app.advance(3_700).await;
    app.open(second).await;
    app.advance(5).await;
    assert_eq!(app.sellers(second).await, [("bulk".into(), 120_000)]);
}

#[tokio::test(start_paused = true)]
async fn a_failed_market_leaves_the_plan_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let cheap = Arc::new(fake("cheap", &[(REDLINE, 1_900)]));
    let dear = Arc::new(Fake {
        interval: Duration::from_secs(7_200),
        ..fake("dear", &[(REDLINE, 2_500)])
    });
    let app = running(dir.path(), &[&cheap, &dear]);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    let market = async || {
        let plan = app.engine.compute_plan(Default::default()).await.unwrap();
        plan.steps[0].offer.market_id.clone()
    };
    app.advance(590).await;
    assert_eq!(market().await, "cheap");
    cheap.answer(Err(broken()));
    app.advance(20).await;
    assert_eq!(app.health("cheap").await, MarketHealth::Stale);
    assert_eq!(market().await, "dear");
}

#[tokio::test(start_paused = true)]
async fn a_clock_set_back_makes_prices_stale_and_shortens_no_pause() {
    let dir = tempfile::tempdir().unwrap();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000)]));
    let single = Arc::new(picky("single", 5, 2, &[(REDLINE, 2_100)]));
    let blocked = Arc::new(fake("blocked", &[(REDLINE, 2_200)]));
    let app = running(dir.path(), &[&bulk, &single, &blocked]);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    app.advance(560).await;
    blocked.answer(Err(limited(7_200)));
    app.advance(60).await;
    let calls = || [&bulk, &single, &blocked].map(|market| market.calls().len());
    assert_eq!(calls(), [2, 1, 2]);

    app.clock_error.store(-10 * HOUR, Ordering::Relaxed);
    for market in ["bulk", "single", "blocked"] {
        assert!(app.is_stale(REDLINE, market).await, "{market}");
    }
    app.advance(280).await;
    assert_eq!(calls(), [2, 1, 2]);
    app.advance(360).await;
    assert_eq!(calls(), [3, 1, 2]);
    assert!(!app.is_stale(REDLINE, "bulk").await);
    app.advance(6_500).await;
    assert_eq!(calls()[1..], [1, 2]);
    app.advance(120).await;
    assert_eq!(calls()[1..], [2, 3]);
    assert!(!app.is_stale(REDLINE, "single").await);
}

#[tokio::test(start_paused = true)]
async fn a_price_file_keeps_its_own_time() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("file", &[(REDLINE, 2_000)]));
    let written = START - 65 * MINUTE;
    for at in [written, written, START + DAY] {
        market.answer(Ok(Fetched {
            priced_at: Some(at),
            ..asks(&[(REDLINE, 2_000)]).into()
        }));
    }
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let offer = app.engine.compare_item(REDLINE, 1).await.unwrap().buy;
    assert_eq!(offer[0].fetched_at, written);
    assert_eq!(app.market("file").await.updated_at, Some(written));
    assert!(!app.is_stale(REDLINE, "file").await);
    app.advance(700).await;
    assert!(app.is_stale(REDLINE, "file").await);
    assert_eq!(app.health("file").await, MarketHealth::Stale);
    app.advance(600).await;
    assert!(!app.is_stale(REDLINE, "file").await);
}

#[tokio::test(start_paused = true)]
async fn a_refused_market_says_so_after_a_restart_instead_of_loading() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("limited", &[(REDLINE, 2_000)]));
    market.answer(Err(limited(7_200)));
    let app = running(dir.path(), &[&market]);
    assert_eq!(app.health("limited").await, MarketHealth::Loading);
    app.settle().await;
    app.stop().await;

    let app = restart_at(dir.path(), &[&market], START + 60 * MINUTE);
    app.run();
    app.settle().await;
    let status = app.market("limited").await;
    assert_eq!(
        (status.health, status.error.as_deref()),
        (
            MarketHealth::Failed,
            Some("Zu viele Anfragen, neuer Versuch in 60 Min.")
        )
    );
    app.advance(3_700).await;
    assert_eq!(app.health("limited").await, MarketHealth::Ok);
    assert_eq!(app.market("limited").await.error, None);
}

#[tokio::test(start_paused = true)]
async fn a_buy_order_that_reaches_the_target_fires() {
    let dir = tempfile::tempdir().unwrap();
    let mut market = fake("orders", &[]);
    market.fees.instant_sell_bps = Some(1_000);
    let market = Arc::new(market);
    *market.default.lock().unwrap() = vec![MarketQuote {
        bid_cents: Some(1_900),
        bid_count: Some(1),
        ..MarketQuote::ask(REDLINE, 2_000, Some(20))
    }];
    let honest = Arc::new(fake("honest", &[(REDLINE, 1_500)]));
    let app = running(dir.path(), &[&market, &honest]);
    app.settle().await;
    app.add(Side::Sell, REDLINE, Some(1_700)).await;
    app.advance(700).await;
    let alerts = app.alerts().await;
    assert_eq!((alerts.len(), alerts[0].total_cents), (1, 1_710));
}
