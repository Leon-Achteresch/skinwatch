use serde_json::json;
use skinwatch_core::types::PriceSource;
use skinwatch_markets::priority::steam::Average;
use wiremock::matchers::method;
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::insight::{CASE, owned, pick, sold, write_catalog};
use super::*;
use crate::pricing::StoredAverages;

const BLUE: &str = "MP7 | Blue (Field-Tested)";
const PURPLE: &str = "MP9 | Purple (Minimal Wear)";
const TWO: &str = "P250 | Purple Two (Field-Tested)";
const KNIFE: &str = "★ Bayonet";

impl App {
    fn has_averages(&self, averages: &[(&str, i64)]) {
        let averages = averages.iter().map(|(name, cents)| {
            let average = Average {
                cents: *cents,
                trend_bps: (*name == CASE).then_some(500),
            };
            ((*name).to_owned(), average)
        });
        let averages: HashMap<_, _> = averages.collect();
        let mut state = self.engine.state();
        state.averages = StoredAverages {
            fetched_at: START,
            averages: averages.into(),
        };
        state.prices_changed();
    }
}

#[tokio::test(start_paused = true)]
async fn steam_prices_come_first_and_other_markets_fill_the_gaps() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let market = Arc::new(fake("a", &[(BLUE, 101), (PURPLE, 1_501), (TWO, 401)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let check = |source| {
        let picks = vec![pick(BLUE, None, false); 10];
        app.engine.check_contract(picks, source)
    };
    let without = check(PriceSource::Steam).await.unwrap();
    assert_eq!((without.cost_cents, without.other_prices), (Some(1_010), 3));

    app.has_averages(&[(BLUE, 50), (PURPLE, 2_300)]);
    let mixed = check(PriceSource::Steam).await.unwrap();
    assert_eq!((mixed.cost_cents, mixed.other_prices), (Some(500), 1));
    assert_eq!(mixed.expected_cents, Some((1_999 + 400) / 2 - 500));
    let find = |most| app.engine.find_trade_ups(most, PriceSource::Steam);
    assert!(find(None).await.unwrap().is_empty());
    let markets = check(PriceSource::Markets).await.unwrap();
    assert_eq!((markets.cost_cents, markets.other_prices), (Some(1_010), 0));

    app.has_averages(&[(BLUE, 50), (PURPLE, 2_300), (TWO, 230)]);
    app.advance(5 * 60).await;
    assert!(find(None).await.unwrap().is_empty());
    let often = || sold((100, 40), (100, 160));
    app.has_sales(&[(BLUE, often()), (PURPLE, often()), (TWO, often())]);
    app.advance(5 * 60).await;
    let found = find(None).await.unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].expected_cents, Some((1_999 + 199) / 2 - 500));
    let other = app.engine.find_trade_ups(None, PriceSource::Markets);
    assert!(other.await.unwrap().is_empty());
}

#[tokio::test(start_paused = true)]
async fn an_average_far_above_every_other_market_does_not_count() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let market = Arc::new(fake("a", &[(BLUE, 1), (PURPLE, 1_501)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let check = || {
        let picks = vec![pick(BLUE, None, false); 10];
        app.engine.check_contract(picks, PriceSource::Steam)
    };
    app.has_averages(&[(BLUE, 3), (PURPLE, 3_012), (TWO, 230)]);
    let plausible = check().await.unwrap();
    assert_eq!(
        (plausible.cost_cents, plausible.other_prices),
        (Some(30), 0)
    );
    app.has_averages(&[(BLUE, 13), (PURPLE, 3_013), (TWO, 230)]);
    let corrected = check().await.unwrap();
    assert_eq!(
        (corrected.cost_cents, corrected.other_prices),
        (Some(10), 2)
    );
    assert_eq!(corrected.outcomes[0].net_cents, Some(1_500));
}

#[tokio::test(start_paused = true)]
async fn a_case_shows_its_return_at_steam_prices() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let app = running(dir.path(), &[&Arc::new(fake("a", &[(KNIFE, 20_001)]))]);
    app.settle().await;
    let cases = || app.engine.list_cases(PriceSource::Steam);
    assert!(cases().await.unwrap().is_empty());
    let wears = [
        "Factory New",
        "Minimal Wear",
        "Field-Tested",
        "Well-Worn",
        "Battle-Scarred",
    ];
    let mut names = vec![(CASE.to_owned(), 120), (KNIFE.to_owned(), 20_000)];
    for (name, cents) in [
        ("MP7 | Blue", 10),
        ("MP9 | Purple", 50),
        ("P250 | Purple Two", 50),
        ("AWP | Pink", 300),
        ("AK-47 | Red", 2_000),
        ("★ Bayonet | Fade", 20_000),
    ] {
        names.extend(wears.map(|wear| (format!("{name} ({wear})"), cents)));
    }
    let averages = |skipped: &str| {
        let kept = names.iter().filter(|(name, _)| name != skipped);
        let kept: Vec<_> = kept.map(|(name, cents)| (name.as_str(), *cents)).collect();
        app.has_averages(&kept);
    };
    averages("");
    app.owns(vec![owned("1", CASE, 3)]);
    let found = cases().await.unwrap();
    assert_eq!(found.len(), 1);
    let case = &found[0];
    assert_eq!((case.quantity, case.other_prices), (3, 0));
    assert_eq!((case.case_cents, case.key_cents), (120, 199));
    assert_eq!((case.sell_cents, case.contents_cents), (104, 78));
    assert_eq!(case.trend_bps, Some(500));
    assert!((case.win_chance - 0.009).abs() < 1e-9);
    let tiers: Vec<_> = case.tiers.iter().map(|tier| tier.average_cents).collect();
    assert_eq!(tiers, [8, 43, 260, 1_739, 17_390]);

    averages(KNIFE);
    let found = cases().await.unwrap();
    assert_eq!(found[0].other_prices, 1);
    assert_eq!(found[0].tiers[4].average_cents, (17_390 + 20_000) / 2);
}

#[tokio::test]
async fn averages_are_loaded_shared_with_guests_and_forgotten_when_too_old() {
    let (home, away) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    write_catalog(home.path());
    let server = MockServer::start().await;
    let rows =
        json!({ BLUE: { "last_24h": 1.25, "last_7d": 1.25, "last_30d": 1.25, "last_90d": 1.0 } });
    let answer = ResponseTemplate::new(200)
        .insert_header("Last-Modified", "Fri, 01 Jan 2100 00:00:00 GMT")
        .set_body_json(rows);
    Mock::given(method("GET"))
        .respond_with(answer)
        .up_to_n_times(1)
        .mount(&server)
        .await;
    let config = EngineConfig {
        averages_url: server.uri(),
        ..config(home.path(), &[])
    };
    let app = open_at(config, Arc::default(), START).unwrap();
    app.engine.load_averages().await;
    app.engine.load_averages().await;
    let guest = super::guests::guest_of(&app, &away);
    guest.engine.mirror();
    for app in [&app, &guest] {
        let view = app.engine.state().view();
        let average = view.steam_average(BLUE).unwrap();
        assert_eq!((average.cents, average.trend_bps), (100, Some(2_500)));
    }

    let later = |hours: i64| {
        let ahead = hours * 60 * 60 * 1_000;
        app.clock_error.store(ahead, Ordering::Relaxed);
    };
    later(7);
    app.engine.load_averages().await;
    assert!(app.engine.state().view().steam_average(BLUE).is_some());
    later(80);
    app.engine.load_averages().await;
    assert!(app.engine.state().view().steam_average(BLUE).is_none());
}
