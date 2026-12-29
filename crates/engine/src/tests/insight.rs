use serde_json::{Value, json};
use skinwatch_core::types::{
    AlternativeKind, AppliedSticker, ContractPick, PriceSource, SaleAdvice, SalesWindow,
    SpecimenQuery, SteamAccount,
};
use skinwatch_steam::inventory::{OwnedItem, OwnedItems};
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::*;
use crate::state::{StoredInventory, StoredSales};

pub(super) const CASE: &str = "CS:GO Weapon Case 2";
const REDLINE_MW: &str = "AK-47 | Redline (Minimal Wear)";
pub(super) const STEAM_ID: &str = "76561197960287930";

pub(super) fn sold(week: (i64, u32), month: (i64, u32)) -> Vec<SalesWindow> {
    [(7, week), (30, month)]
        .map(|(days, (median, volume))| SalesWindow {
            days,
            median_cents: Some(median),
            min_cents: None,
            max_cents: None,
            volume,
        })
        .to_vec()
}

fn item(name: &str, category: &str, color: &str) -> Value {
    json!({ "name": name, "category": category, "rarityColor": color })
}

fn paint(min: f64, max: f64, collections: &[usize], crates: &[usize]) -> Value {
    json!({ "minFloat": min, "maxFloat": max, "paintIndex": 1, "collections": collections, "crates": crates })
}

pub(super) fn write_catalog(dir: &Path) {
    let mut items = vec![
        item(CASE, "Behälter", "#b0c3d9"),
        item("★ Bayonet", "Messer", "#eb4b4b"),
        item("Sticker | Crown (Foil)", "Sticker", "#eb4b4b"),
        item(
            "StatTrak™ MP7 | Blue (Field-Tested)",
            "Maschinenpistole",
            "#4b69ff",
        ),
    ];
    let wears = [
        "Factory New",
        "Minimal Wear",
        "Field-Tested",
        "Well-Worn",
        "Battle-Scarred",
    ];
    for (name, category, color) in [
        ("MP7 | Blue", "Maschinenpistole", "#4b69ff"),
        ("MP9 | Purple", "Maschinenpistole", "#8847ff"),
        ("P250 | Purple Two", "Pistole", "#8847ff"),
        ("AWP | Pink", "Gewehr", "#d32ce6"),
        ("AK-47 | Red", "Gewehr", "#eb4b4b"),
        ("AK-47 | Redline", "Gewehr", "#d32ce6"),
        ("AWP | Asiimov", "Gewehr", "#eb4b4b"),
        ("★ Bayonet | Fade", "Messer", "#eb4b4b"),
    ] {
        for wear in wears {
            items.push(item(&format!("{name} ({wear})"), category, color));
        }
    }
    items.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    let catalog = json!({
        "items": items,
        "phases": [],
        "skins": {
            "MP7 | Blue": paint(0.0, 1.0, &[0], &[1]),
            "MP9 | Purple": paint(0.0, 0.5, &[0], &[1]),
            "P250 | Purple Two": paint(0.0, 1.0, &[0], &[1]),
            "AWP | Pink": paint(0.0, 1.0, &[0], &[1]),
            "AK-47 | Red": paint(0.0, 1.0, &[0], &[1]),
            "AK-47 | Redline": paint(0.1, 0.7, &[], &[]),
            "AWP | Asiimov": paint(0.18, 1.0, &[], &[]),
            "★ Bayonet | Fade": paint(0.0, 0.08, &[], &[1]),
        },
        "bare": { "★ Bayonet": { "collections": [], "crates": [1] } },
        "sources": [{ "name": "The Prisma Collection", "imageUrl": null }, { "name": CASE, "imageUrl": null }],
    });
    std::fs::write(dir.join("catalog.json"), catalog.to_string()).unwrap();
}

pub(super) fn owned(asset_id: &str, name: &str, quantity: u32) -> OwnedItem {
    OwnedItem {
        asset_id: asset_id.into(),
        name: name.into(),
        image_url: None,
        quantity,
        marketable: true,
        tradable: true,
        tradable_after: None,
        float_value: None,
        paint_seed: None,
        stickers: Vec::new(),
        charm: None,
        name_tag: None,
        inspect_url: None,
    }
}

impl App {
    pub(super) fn has_sales(&self, sales: &[(&str, Vec<SalesWindow>)]) {
        let sales = sales.iter();
        let sales = sales.map(|(name, windows)| ((*name).to_owned(), windows.clone()));
        self.engine.state().sales = StoredSales {
            fetched_at: START,
            sales: Arc::new(sales.collect()),
        };
    }

    pub(super) fn owns(&self, items: Vec<OwnedItem>) {
        let mut state = self.engine.state();
        state.account = Some(SteamAccount {
            steam_id: STEAM_ID.into(),
            name: "Test".into(),
            avatar_url: None,
            verified: true,
        });
        state.inventory = Some(StoredInventory {
            steam_id: STEAM_ID.into(),
            fetched_at: START,
            owned: Arc::new(OwnedItems {
                items,
                hidden_count: 0,
            }),
        });
    }
}

pub(super) fn with_bid(name: &str, ask: i64, bid: i64, bids: u32) -> MarketQuote {
    MarketQuote {
        bid_cents: Some(bid),
        bid_count: Some(bids),
        ..MarketQuote::ask(name, ask, Some(20))
    }
}

pub(super) fn pick(name: &str, float_value: Option<f64>, owned: bool) -> ContractPick {
    ContractPick {
        name: name.into(),
        float_value,
        owned,
    }
}

#[tokio::test(start_paused = true)]
async fn an_insight_combines_signal_bid_and_better_skins() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let first = fake("dmarket", &[]);
    *first.default.lock().unwrap() = vec![with_bid(REDLINE, 2_100, 1_800, 4)];
    let first = Arc::new(first);
    let second = Arc::new(fake("b", &[(REDLINE, 2_000), (REDLINE_MW, 2_050)]));
    let app = running(dir.path(), &[&first, &second]);
    app.settle().await;
    app.has_sales(&[
        (REDLINE, sold((2_100, 9), (2_000, 40))),
        (ASIIMOV, sold((9_900, 9), (10_000, 40))),
    ]);
    let names = vec![REDLINE.to_owned(), "Unbekannt".to_owned()];
    let found = app.engine.skin_insights(names.clone()).await.unwrap();
    assert_eq!(found[0].signal.advice, SaleAdvice::PriceHigh);
    assert_eq!(found[0].signal.trend_bps, Some(500));
    assert_eq!(found[0].signal.market_trend_bps, Some(500));
    let bid = found[0].bid.as_ref().unwrap();
    assert_eq!(
        (bid.market_id.as_str(), bid.bid_cents, bid.buy_now_cents),
        ("dmarket", 1_801, 2_000)
    );
    assert!(bid.fetched_at >= START && bid.fetched_at <= app.engine.now());
    assert_eq!(found[0].alternatives[0].kind, AlternativeKind::BetterWear);
    assert_eq!(found[0].alternatives[0].difference_cents, 50);
    assert_eq!(found[1].signal.advice, SaleAdvice::TooFewSales);
    assert!(found[1].alternatives.is_empty() && found[1].bid.is_none());

    app.owns(vec![owned("1", REDLINE_MW, 1)]);
    app.add(Side::Buy, REDLINE, Some(1_800)).await;
    let found = app.engine.skin_insights(names).await.unwrap();
    assert!(found[0].alternatives.is_empty() && found[0].bid.is_none());
    let many = vec![REDLINE.to_owned(); 301];
    assert!(app.engine.skin_insights(many).await.is_err());
}

#[tokio::test(start_paused = true)]
async fn bargains_put_wished_skins_first_and_doubtful_ones_last() {
    let dir = tempfile::tempdir().unwrap();
    let prices = [
        ("a", 8_000, 800, 100),
        ("b", 10_000, 1_000, 1_000),
        ("c", 10_100, 1_010, 1_010),
        ("d", 10_200, 1_020, 1_020),
        ("e", 10_300, 1_030, 1_030),
    ];
    let cheap = "P250 | Sand Dune (Field-Tested)";
    let markets = prices.map(|(id, asiimov, redline, dune)| {
        Arc::new(fake(
            id,
            &[(ASIIMOV, asiimov), (REDLINE, redline), (cheap, dune)],
        ))
    });
    let app = running(dir.path(), &markets.each_ref());
    app.settle().await;
    app.has_sales(&[
        (ASIIMOV, sold((10_000, 9), (10_000, 40))),
        (REDLINE, sold((1_000, 9), (1_000, 40))),
        (cheap, sold((1_000, 9), (1_000, 40))),
    ]);
    let names = |found: Vec<skinwatch_core::types::Bargain>| -> Vec<(String, bool, bool)> {
        let rows = found.into_iter();
        rows.map(|found| (found.item.name, found.wanted, found.check_first))
            .collect()
    };
    let found = app.engine.list_bargains().await.unwrap();
    assert_eq!(found[0].resale_cents, Some(10_000));
    assert_eq!(
        names(found),
        [
            (ASIIMOV.to_owned(), false, false),
            (REDLINE.to_owned(), false, false),
            (cheap.to_owned(), false, true),
        ]
    );
    app.add(Side::Buy, REDLINE, None).await;
    let found = names(app.engine.list_bargains().await.unwrap());
    assert_eq!(found[0], (REDLINE.to_owned(), true, false));
    app.advance(2 * 60 * 60).await;
    markets.iter().for_each(|market| market.set(&[]));
    app.advance(30 * 60).await;
    assert!(app.engine.list_bargains().await.unwrap().is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_swap_gives_the_skins_that_lose_the_least_money() {
    let dir = tempfile::tempdir().unwrap();
    let mut trade = fake("trade", &[]);
    trade.info.trade_value = true;
    trade.info.can_sell = false;
    trade.fees.sell_bps = 500;
    *trade.default.lock().unwrap() = vec![
        MarketQuote::ask(ASIIMOV, 10_000, Some(3)),
        with_bid(REDLINE, 2_300, 2_200, 9),
        with_bid(REDLINE_MW, 12_000, 11_500, 1),
        with_bid("Fracture Case", 30, 25, 0),
    ];
    let trade = Arc::new(trade);
    let cash = Arc::new(fake(
        "cash",
        &[
            (ASIIMOV, 10_500),
            (REDLINE, 2_001),
            (REDLINE_MW, 12_001),
            ("Fracture Case", 31),
        ],
    ));
    let app = running(dir.path(), &[&trade, &cash]);
    app.settle().await;
    app.add(Side::Buy, ASIIMOV, None).await;
    assert!(app.engine.swap_options().await.unwrap().is_empty());
    app.add(Side::Sell, REDLINE, None).await;
    app.add(Side::Sell, "Fracture Case", None).await;
    assert!(app.engine.swap_options().await.unwrap().is_empty());
    let entry = NewWatchEntry {
        side: Side::Sell,
        name: REDLINE.into(),
        quantity: 5,
        target_cents: None,
    };
    app.engine.add_entry(entry).await.unwrap();
    app.add(Side::Sell, REDLINE_MW, None).await;
    let swaps = app.engine.swap_options().await.unwrap();
    assert_eq!(swaps.len(), 1);
    let swap = &swaps[0];
    assert_eq!(swap.need_cents, 10_300);
    assert_eq!((swap.given.len(), swap.given[0].quantity), (1, 5));
    assert_eq!(
        (swap.given[0].credit_cents, swap.credit_cents),
        (2_090, 10_450)
    );
    assert_eq!((swap.loss_cents, swap.buy_cents), (10_000, 10_500));
}

#[tokio::test(start_paused = true)]
async fn a_contract_shows_chances_costs_and_refuses_mixed_skins() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let (blue, purple, two) = (
        "MP7 | Blue (Field-Tested)",
        "MP9 | Purple (Minimal Wear)",
        "P250 | Purple Two (Field-Tested)",
    );
    let market = Arc::new(fake("a", &[(blue, 101), (purple, 1_501), (two, 401)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let check = |picks: Vec<ContractPick>| app.engine.check_contract(picks, PriceSource::Markets);
    let contract = check(vec![pick(blue, Some(0.2), false); 10]).await.unwrap();
    assert_eq!((contract.size, contract.cost_cents), (10, Some(1_010)));
    let outcomes: Vec<_> = contract
        .outcomes
        .iter()
        .map(|outcome| (outcome.item.name.as_str(), outcome.net_cents))
        .collect();
    assert_eq!(outcomes, [(purple, Some(1_500)), (two, Some(400))]);
    assert!((contract.outcomes[0].float_value - 0.1).abs() < 1e-9);
    assert_eq!(contract.expected_cents, Some(-60));
    assert!((contract.win_chance.unwrap() - 0.5).abs() < 1e-9);

    let own = check(vec![pick(blue, None, true); 3]).await.unwrap();
    assert_eq!((own.cost_cents, own.expected_cents), (Some(300), None));
    assert!((own.inputs[0].float_value - 0.265).abs() < 1e-9 && !own.inputs[0].float_known);
    let impossible = check(vec![pick(blue, Some(0.05), true)]).await.unwrap();
    let input = &impossible.inputs[0];
    assert!((input.float_value - 0.265).abs() < 1e-9 && !input.float_known);

    let stattrak = "StatTrak™ MP7 | Blue (Field-Tested)";
    for picks in [
        vec![],
        vec![pick(blue, None, false); 11],
        vec![pick(blue, None, false), pick(stattrak, None, false)],
        vec![pick(blue, None, false), pick(two, None, false)],
        vec![pick("★ Bayonet | Fade (Factory New)", None, false)],
        vec![pick("AK-47 | Red (Factory New)", None, false); 6],
        vec![pick(CASE, None, false)],
    ] {
        let refused = check(picks).await.unwrap_err();
        assert_eq!(refused.code, "invalid_input", "{}", refused.message);
    }
}

#[tokio::test(start_paused = true)]
async fn building_a_skin_is_compared_with_buying_it() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let market = Arc::new(fake(
        "a",
        &[
            ("MP7 | Blue (Field-Tested)", 100),
            ("MP7 | Blue (Factory New)", 300),
            ("MP9 | Purple (Minimal Wear)", 1_501),
            ("MP9 | Purple (Factory New)", 2_501),
            ("P250 | Purple Two (Field-Tested)", 401),
            ("P250 | Purple Two (Factory New)", 901),
        ],
    ));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let plan = |name: &str| app.engine.build_plan(name.to_owned());
    let found = plan("MP9 | Purple (Minimal Wear)").await.unwrap().unwrap();
    assert_eq!(
        found.contract.inputs[0].item.name,
        "MP7 | Blue (Field-Tested)"
    );
    assert!((found.chance - 0.5).abs() < 1e-9);
    assert_eq!((found.cost_per_hit_cents, found.buy_cents), (1_600, 1_501));
    let new = plan("MP9 | Purple (Factory New)").await.unwrap().unwrap();
    assert_eq!(new.contract.inputs[0].item.name, "MP7 | Blue (Factory New)");
    assert_eq!(new.cost_per_hit_cents, 5_100);
    for name in ["MP7 | Blue (Field-Tested)", CASE, "Unbekannt"] {
        assert_eq!(plan(name).await.unwrap(), None, "{name}");
    }
}

#[tokio::test(start_paused = true)]
async fn a_contract_never_counts_one_offer_for_ten_skins() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let blue = "MP7 | Blue (Field-Tested)";
    let purple = "MP9 | Purple (Minimal Wear)";
    let few = fake("few", &[]);
    *few.default.lock().unwrap() = vec![MarketQuote::ask(blue, 100, Some(1))];
    let many = fake(
        "many",
        &[(purple, 2_401), ("P250 | Purple Two (Field-Tested)", 401)],
    );
    let mut listed = many.default.lock().unwrap().clone();
    listed.push(MarketQuote::ask(blue, 150, Some(50)));
    *many.default.lock().unwrap() = listed;
    let (few, many) = (Arc::new(few), Arc::new(many));
    let app = running(dir.path(), &[&few, &many]);
    app.settle().await;
    let found = app.engine.build_plan(purple.to_owned()).await.unwrap();
    let found = found.unwrap();
    assert_eq!(found.contract.cost_cents, Some(1_450));
    assert_eq!((found.cost_per_hit_cents, found.buy_cents), (2_500, 2_401));

    many.set(&[(purple, 2_401)]);
    app.advance(15 * 60).await;
    let picks = vec![pick(blue, None, false); 10];
    let contract = app
        .engine
        .check_contract(picks, PriceSource::Markets)
        .await
        .unwrap();
    assert_eq!(contract.inputs[0].cost_cents, Some(100));
    assert_eq!(contract.inputs[1].cost_cents, None);
    assert_eq!(contract.cost_cents, None);
    let found = app.engine.build_plan(purple.to_owned()).await.unwrap();
    assert_eq!(found, None);
}

#[tokio::test(start_paused = true)]
async fn an_unopened_case_shows_what_opening_costs_on_average() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let wears = [
        "Factory New",
        "Minimal Wear",
        "Field-Tested",
        "Well-Worn",
        "Battle-Scarred",
    ];
    let mut names = Vec::new();
    for (name, cents) in [
        ("MP7 | Blue", 11),
        ("MP9 | Purple", 51),
        ("P250 | Purple Two", 51),
        ("AWP | Pink", 301),
        ("AK-47 | Red", 2_001),
        ("★ Bayonet | Fade", 20_001),
    ] {
        names.extend(wears.map(|wear| (format!("{name} ({wear})"), cents)));
    }
    names.push(("StatTrak™ MP7 | Blue (Field-Tested)".into(), 11));
    names.push(("★ Bayonet".into(), 20_001));
    names.push((CASE.into(), 121));
    let prices: Vec<_> = names
        .iter()
        .map(|(name, cents)| (name.as_str(), *cents))
        .collect();
    let app = running(dir.path(), &[&Arc::new(fake("a", &prices))]);
    app.settle().await;
    assert!(app.engine.case_values().await.unwrap().is_empty());
    app.owns(vec![
        owned("1", CASE, 3),
        owned("2", CASE, 2),
        owned("3", REDLINE, 1),
        owned("4", "Sticker Capsule", 1),
    ]);
    let found = app.engine.case_values().await.unwrap();
    assert_eq!(found.len(), 1);
    let value = &found[0];
    assert_eq!((value.quantity, value.sell_cents), (5, 120));
    assert_eq!((value.key_cents, value.contents_cents), (199, 90));
}

#[tokio::test]
async fn a_special_copy_is_worth_more_than_the_normal_price() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let server = MockServer::start().await;
    let floats = [0.16, 0.2, 0.25, 0.3, 0.32, 0.33, 0.35, 0.36];
    let factors = [2.0, 1.5, 1.1, 1.0, 1.0, 1.0, 1.0, 1.0];
    let rows: Vec<_> = floats
        .iter()
        .zip(factors)
        .map(|(float, factor)| {
            json!({
                "price": 2_400.0 * factor + 100.0,
                "reference": {"base_price": 2_400, "float_factor": factor, "sticker_overpay": {"total_price": 1_000}},
                "item": {"float_value": float},
            })
        })
        .chain([json!({"price": 1, "item": {}})])
        .collect();
    Mock::given(method("GET"))
        .and(path(
            "/history/AK-47%20%7C%20Redline%20%28Field-Tested%29/sales",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(rows))
        .expect(1)
        .mount(&server)
        .await;
    let crown = "Sticker | Crown (Foil)";
    let market = Arc::new(fake("a", &[(REDLINE, 2_001), (crown, 50_000)]));
    let config = EngineConfig {
        csfloat_url: server.uri(),
        ..config(dir.path(), &[&market])
    };
    let app = open_at(config, Arc::default(), START).unwrap();
    app.run();
    app.settle().await;
    let query = |ask_sales, scraped| SpecimenQuery {
        name: REDLINE.into(),
        float_value: Some(0.18),
        paint_seed: Some(1),
        stickers: vec![AppliedSticker {
            name: crown.into(),
            scraped,
        }],
        ask_sales,
    };
    let unknown = app.engine.specimen(query(false, false)).await.unwrap();
    assert!(!unknown.sales_known && unknown.float_factor.is_none());
    assert_eq!(
        (
            unknown.sticker_premium_low_cents,
            unknown.sticker_premium_high_cents
        ),
        (2_500, 7_500)
    );
    let known = app.engine.specimen(query(true, false)).await.unwrap();
    assert_eq!((known.base_cents, known.sales), (Some(2_000), 8));
    assert_eq!(known.float_premium_cents, Some(1_500));
    assert_eq!(
        (known.stickers_cents, known.sticker_share),
        (50_000, Some(0.1))
    );
    assert_eq!(known.value_cents, Some(8_500));
    assert!(known.worth_more && known.fade_percent.is_none());
    assert!((known.better_float_than.unwrap() - 0.875).abs() < 1e-9);
    let scraped = app.engine.specimen(query(false, true)).await.unwrap();
    assert_eq!((scraped.stickers_cents, scraped.sales), (0, 8));
    let rare = SpecimenQuery {
        stickers: vec![AppliedSticker {
            name: "Sticker | Ohne Preis".into(),
            scraped: false,
        }],
        ..query(false, false)
    };
    let rare = app.engine.specimen(rare).await.unwrap();
    assert_eq!((rare.stickers_cents, rare.stickers_unpriced), (0, 1));
    let fade = SpecimenQuery {
        name: "★ Bayonet | Fade (Factory New)".into(),
        paint_seed: Some(763),
        ..query(false, true)
    };
    assert_eq!(
        app.engine.specimen(fade).await.unwrap().fade_percent,
        Some(100.0)
    );
    let unknown = SpecimenQuery {
        name: "Unbekannt".into(),
        ..query(true, true)
    };
    assert!(app.engine.specimen(unknown).await.is_err());
}
