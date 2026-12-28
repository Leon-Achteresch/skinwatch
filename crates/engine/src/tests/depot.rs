use skinwatch_core::types::{AlertKind, DepotDay, NewPurchase, Notice, NoticeKind, Purchase};
use skinwatch_steam::inventory::{OwnedItem, OwnedItems};

use super::insight::{STEAM_ID, owned, sold, with_bid};
use super::*;
use crate::depot::german_day;

const CASE: &str = "Fracture Case";
const HOUR: u64 = 60 * 60;
const MINUTE: i64 = 60 * 1000;

fn paid(price_cents: i64) -> Option<NewPurchase> {
    Some(NewPurchase {
        price_cents,
        bought_at: None,
    })
}

fn copy(asset_id: &str, float_value: f64, paint_seed: u32) -> OwnedItem {
    OwnedItem {
        float_value: Some(float_value),
        paint_seed: Some(paint_seed),
        ..owned(asset_id, REDLINE, 1)
    }
}

fn locked(asset_id: &str, name: &str, minutes: i64) -> OwnedItem {
    OwnedItem {
        tradable: false,
        tradable_after: Some(START + minutes * MINUTE),
        ..owned(asset_id, name, 1)
    }
}

fn notices(events: Vec<EngineEvent>) -> Vec<Notice> {
    let events = events.into_iter();
    let notices = events.filter_map(|event| match event {
        EngineEvent::Notice(notice) => Some(notice),
        _ => None,
    });
    notices.collect()
}

impl App {
    async fn receipts(&self) -> Vec<Option<(i64, u32)>> {
        let inventory = self.engine.get_inventory().await.unwrap();
        let purchases = inventory.items.into_iter().map(|item| item.purchase);
        purchases
            .map(|known| known.map(|known| (known.price_cents, known.quantity)))
            .collect()
    }

    async fn gone(&self) -> Vec<(i64, i64, u32)> {
        let depot = self.engine.get_depot().await.unwrap();
        let gone = depot.gone.into_iter();
        gone.map(|gone| (gone.id, gone.purchase.price_cents, gone.purchase.quantity))
            .collect()
    }

    async fn unseen(&self) -> u32 {
        self.engine.get_state().await.unwrap().unseen_alerts
    }
}

#[test]
fn a_german_day_starts_at_midnight_in_summer_and_in_winter() {
    let day = |text: &str| {
        let at = chrono::DateTime::parse_from_rfc3339(text).unwrap();
        german_day(at.timestamp_millis()).to_string()
    };
    for (at, expected) in [
        ("2026-12-27T22:59:59Z", "2026-12-27"),
        ("2026-12-27T23:00:00Z", "2026-12-28"),
        ("2026-07-01T21:59:59Z", "2026-07-01"),
        ("2026-07-01T22:00:00Z", "2026-07-02"),
        ("2026-03-28T22:59:59Z", "2026-03-28"),
        ("2026-03-28T23:00:00Z", "2026-03-29"),
        ("2026-03-29T21:59:59Z", "2026-03-29"),
        ("2026-03-29T22:00:00Z", "2026-03-30"),
        ("2026-10-24T21:59:59Z", "2026-10-24"),
        ("2026-10-24T22:00:00Z", "2026-10-25"),
        ("2026-10-25T22:59:59Z", "2026-10-25"),
        ("2026-10-25T23:00:00Z", "2026-10-26"),
        ("2026-12-31T23:00:00Z", "2027-01-01"),
    ] {
        assert_eq!(day(at), expected, "{at}");
    }
}

#[tokio::test(start_paused = true)]
async fn every_day_keeps_its_value_and_new_skins_are_no_profit() {
    let dir = tempfile::tempdir().unwrap();
    let market = fake("a", &[]);
    *market.default.lock().unwrap() = vec![
        with_bid(REDLINE, 2_001, 1_800, 9),
        MarketQuote::ask(ASIIMOV, 9_001, Some(20)),
    ];
    let market = Arc::new(market);
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    assert!(app.engine.get_depot().await.unwrap().days.is_empty());
    let unknown = owned("2", "Unbekannt", 1);
    app.owns(vec![owned("1", REDLINE, 2), unknown.clone()]);
    app.advance(11 * 60).await;
    let day = |day: &str, wait_cents, instant_cents, moved_cents, pieces| DepotDay {
        day: day.into(),
        wait_cents,
        instant_cents,
        moved_cents,
        pieces,
        unpriced: 1,
    };
    let first = day("2026-12-27", 4_000, 3_600, None, 3);
    assert_eq!(
        app.engine.get_depot().await.unwrap().days,
        std::slice::from_ref(&first)
    );

    app.advance(4 * HOUR).await;
    let quiet = day("2026-12-28", 4_000, 3_600, Some(0), 3);
    let days = app.engine.get_depot().await.unwrap().days;
    assert_eq!(days, [first.clone(), quiet]);

    *market.default.lock().unwrap() = vec![
        with_bid(REDLINE, 2_201, 2_000, 9),
        MarketQuote::ask(ASIIMOV, 9_001, Some(20)),
    ];
    app.owns(vec![
        owned("1", REDLINE, 2),
        owned("3", ASIIMOV, 1),
        unknown,
    ]);
    app.advance(HOUR).await;
    let second = day("2026-12-28", 13_400, 4_000, Some(400), 4);
    let days = app.engine.get_depot().await.unwrap().days;
    assert_eq!(days, [first.clone(), second.clone()]);

    market.set(&[(CASE, 30)]);
    app.advance(24 * HOUR).await;
    let third = day("2026-12-29", 13_400, 4_000, Some(0), 4);
    let days = app.engine.get_depot().await.unwrap().days;
    assert_eq!(days, [first, second, third]);

    app.owns(vec![]);
    app.advance(24 * HOUR).await;
    let sold = DepotDay {
        unpriced: 0,
        ..day("2026-12-30", 0, 0, None, 0)
    };
    let depot = app.engine.get_depot().await.unwrap();
    assert_eq!(depot.days.last(), Some(&sold));
}

#[tokio::test(start_paused = true)]
async fn earlier_values_are_estimated_from_real_sales() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("a", &[(REDLINE, 2_001)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    app.has_sales(&[(REDLINE, sold((2_000, 9), (1_500, 40)))]);
    app.owns(vec![owned("1", REDLINE, 2)]);
    app.advance(11 * 60).await;
    let earlier = app.engine.get_depot().await.unwrap().earlier;
    let earlier: Vec<_> = earlier.iter().map(|at| (at.days_ago, at.cents)).collect();
    assert_eq!(earlier, [(15, 3_000)]);
}

#[tokio::test(start_paused = true)]
async fn a_paid_price_belongs_to_one_copy_and_survives_a_trade() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("a", &[(REDLINE, 2_001), (CASE, 51)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let set = |asset: &str, purchase| app.engine.set_purchase(asset.to_owned(), purchase);
    app.owns(vec![
        copy("1", 0.2, 7),
        copy("2", 0.3, 7),
        owned("3", CASE, 5),
    ]);
    set("1", paid(1_500)).await.unwrap();
    set("3", paid(30)).await.unwrap();
    assert_eq!(
        app.receipts().await,
        [Some((1_500, 1)), None, Some((30, 5))]
    );
    set("1", paid(1_600)).await.unwrap();
    app.owns(vec![
        copy("8", 0.3, 7),
        copy("9", 0.2, 7),
        owned("10", CASE, 3),
        owned("11", CASE, 4),
    ]);
    let expected = [None, Some((1_600, 1)), Some((30, 3)), Some((30, 2))];
    assert_eq!(app.receipts().await, expected);
    assert!(app.gone().await.is_empty());
    set("9", None).await.unwrap();
    assert_eq!(app.receipts().await[1], None);
}

#[tokio::test(start_paused = true)]
async fn a_skin_that_left_can_be_settled_once() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("a", &[(REDLINE, 2_001), (CASE, 51)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    app.owns(vec![copy("1", 0.2, 7), owned("3", CASE, 5)]);
    for (asset, cents) in [("1", 1_500), ("3", 30)] {
        let asset = asset.to_owned();
        app.engine.set_purchase(asset, paid(cents)).await.unwrap();
    }
    assert_eq!(app.engine.get_depot().await.unwrap().settled_cents, None);
    app.owns(vec![owned("3", CASE, 3)]);
    let gone = app.gone().await;
    assert_eq!(gone.len(), 2);
    assert_eq!((gone[0].1, gone[0].2), (1_500, 1));
    assert_eq!((gone[1].1, gone[1].2), (30, 2));

    let settle = |id, cents| app.engine.settle_purchase(id, cents);
    settle(gone[0].0, Some(2_000)).await.unwrap();
    assert_eq!(settle(gone[0].0, None).await.unwrap_err().code, "not_found");
    let depot = app.engine.get_depot().await.unwrap();
    assert_eq!(depot.settled_cents, Some(500));
    settle(gone[1].0, None).await.unwrap();
    assert!(app.gone().await.is_empty());
    let depot = app.engine.get_depot().await.unwrap();
    assert_eq!(depot.settled_cents, Some(500));
    app.owns(vec![copy("1", 0.2, 7), owned("3", CASE, 5)]);
    assert_eq!(app.receipts().await, [None, Some((30, 3))]);
    app.owns(vec![]);
    let left = app.gone().await;
    assert_eq!((left[0].1, left[0].2), (30, 3));
    settle(left[0].0, Some(0)).await.unwrap();
    let depot = app.engine.get_depot().await.unwrap();
    assert_eq!(depot.settled_cents, Some(410));
}

#[tokio::test(start_paused = true)]
async fn an_open_sale_is_settled_before_the_price_changes() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("a", &[(REDLINE, 2_001), (CASE, 51)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    app.owns(vec![copy("1", 0.2, 7), owned("3", CASE, 5)]);
    for (asset, cents) in [("1", 1_500), ("3", 30)] {
        let asset = asset.to_owned();
        app.engine.set_purchase(asset, paid(cents)).await.unwrap();
    }
    app.owns(vec![owned("1", REDLINE, 1), owned("3", CASE, 3)]);
    let gone = app.gone().await;
    assert_eq!((gone.len(), gone[0].1, gone[0].2), (1, 30, 2));
    for purchase in [paid(40), None] {
        let refused = app.engine.set_purchase("3".into(), purchase).await;
        assert_eq!(refused.unwrap_err().code, "invalid_input");
    }
    assert_eq!(app.gone().await, gone);
    let settle = app.engine.settle_purchase(gone[0].0, Some(50));
    settle.await.unwrap();
    app.engine.set_purchase("3".into(), paid(40)).await.unwrap();
    assert_eq!(app.receipts().await[1], Some((40, 3)));
    let depot = app.engine.get_depot().await.unwrap();
    assert_eq!(depot.settled_cents, Some(40));
}

#[tokio::test(start_paused = true)]
async fn a_float_that_arrives_late_blocks_no_price() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("a", &[(REDLINE, 2_001)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    app.owns(vec![owned("1", REDLINE, 1), owned("2", REDLINE, 1)]);
    let set = |cents| app.engine.set_purchase("1".into(), paid(cents));
    set(1_500).await.unwrap();
    app.owns(vec![owned("1", REDLINE, 1), copy("2", 0.2, 7)]);
    assert!(app.gone().await.is_empty());
    set(1_600).await.unwrap();
    assert_eq!(app.receipts().await, [Some((1_600, 1)), None]);
}

#[tokio::test(start_paused = true)]
async fn impossible_purchases_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let app = running(dir.path(), &[]);
    app.owns(vec![owned("1", REDLINE, 1)]);
    let future = START + 3 * 24 * 60 * MINUTE;
    for (price_cents, bought_at) in [
        (0, None),
        (-5, None),
        (i64::MAX, None),
        (100, Some(0)),
        (100, Some(future)),
    ] {
        let purchase = Some(NewPurchase {
            price_cents,
            bought_at,
        });
        let refused = app.engine.set_purchase("1".into(), purchase).await;
        assert_eq!(refused.unwrap_err().code, "invalid_input", "{price_cents}");
    }
    let unknown = app.engine.set_purchase("7".into(), paid(100)).await;
    assert_eq!(unknown.unwrap_err().code, "not_found");
    let bought_at = Some(START - 400 * 24 * 60 * MINUTE);
    let purchase = Some(NewPurchase {
        price_cents: 100,
        bought_at,
    });
    app.engine.set_purchase("1".into(), purchase).await.unwrap();
    let inventory = app.engine.get_inventory().await.unwrap();
    let expected = Purchase {
        price_cents: 100,
        quantity: 1,
        bought_at,
    };
    assert_eq!(inventory.items[0].purchase, Some(expected));
    assert_eq!(app.gone().await, []);
    let present = app.engine.settle_purchase(1, None).await;
    assert_eq!(present.unwrap_err().code, "not_found");
    let price = app.engine.settle_purchase(1, Some(-1)).await;
    assert_eq!(price.unwrap_err().code, "invalid_input");
}

#[tokio::test(start_paused = true)]
async fn opened_locks_are_told_once_when_the_last_one_of_the_day_is_free() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("a", &[(REDLINE, 2_001), (ASIIMOV, 9_001)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    app.owns(vec![
        locked("1", REDLINE, 30),
        locked("2", ASIIMOV, 60),
        locked("3", REDLINE, 3 * 24 * 60),
        locked("4", CASE, -3 * 24 * 60),
    ]);
    app.advance(45 * 60).await;
    assert!(notices(app.drain()).is_empty() && app.unseen().await == 0);
    app.advance(30 * 60).await;
    let told = notices(app.drain());
    assert_eq!(told.len(), 1);
    assert_eq!(told[0].kind, NoticeKind::LocksOpen);
    assert_eq!(told[0].title, "2 Skins sind frei");
    assert_eq!(told[0].text, "Bester Erlös etwa 110,00\u{a0}€");
    assert!(told[0].item.is_none() && !told[0].seen);
    assert_eq!(app.engine.list_notices().await.unwrap(), told);
    assert_eq!(app.unseen().await, 1);
    app.engine.mark_alerts_seen().await.unwrap();
    assert_eq!(app.unseen().await, 0);
    app.advance(20 * HOUR).await;
    assert!(notices(app.drain()).is_empty() && app.unseen().await == 0);

    let mut settings = app.engine.get_state().await.unwrap().settings;
    settings.notifications = false;
    app.engine.update_settings(settings).await.unwrap();
    app.advance(60 * HOUR).await;
    assert!(notices(app.drain()).is_empty());
    let all = app.engine.list_notices().await.unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].title, "1 Skin ist frei");
    assert_eq!(all[0].item.as_ref().unwrap().name, REDLINE);
    assert!(!all[0].seen && all[1].seen);
}

#[tokio::test(start_paused = true)]
async fn a_muted_notice_only_shows_up_in_the_history() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("a", &[(REDLINE, 2_001), (ASIIMOV, 9_001)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    app.owns(vec![
        locked("1", REDLINE, 30),
        locked("2", ASIIMOV, 3 * 24 * 60),
    ]);
    let mut settings = app.engine.get_state().await.unwrap().settings;
    settings.muted = vec![AlertKind::LocksOpen, AlertKind::LocksOpen];
    let mut settings = app.engine.update_settings(settings).await.unwrap();
    assert_eq!(settings.muted, [AlertKind::LocksOpen]);
    app.advance(60 * 60).await;
    assert!(notices(app.drain()).is_empty());
    assert_eq!(app.engine.list_notices().await.unwrap().len(), 1);
    assert_eq!(app.unseen().await, 1);

    settings.muted = vec![AlertKind::Goal, AlertKind::Bargain];
    app.engine.update_settings(settings).await.unwrap();
    app.advance(3 * 24 * HOUR).await;
    assert_eq!(notices(app.drain()).len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_reload_right_after_a_lock_ended_still_tells_it() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("a", &[(REDLINE, 2_001)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    app.owns(vec![locked("1", REDLINE, 30)]);
    app.advance(30 * 60 + 1).await;
    app.drain();
    let free = OwnedItems {
        items: vec![owned("1", REDLINE, 1)],
        hidden_count: 0,
    };
    let store = app.engine.store_inventory(STEAM_ID.into(), free);
    store.await.unwrap();
    app.advance(60 * 60).await;
    let told = app.engine.list_notices().await.unwrap();
    assert_eq!(told.len(), 1);
    assert_eq!(told[0].title, "1 Skin ist frei");
}

#[tokio::test(start_paused = true)]
async fn a_wished_skin_far_below_its_price_is_told_once_a_day() {
    let dir = tempfile::tempdir().unwrap();
    let prices = [
        ("a", 8_000, 800),
        ("b", 10_000, 1_000),
        ("c", 10_100, 1_010),
        ("d", 10_200, 1_020),
        ("e", 10_300, 1_030),
    ];
    let markets = prices.map(|(id, asiimov, redline)| {
        Arc::new(fake(id, &[(ASIIMOV, asiimov), (REDLINE, redline)]))
    });
    let mut app = running(dir.path(), &markets.each_ref());
    app.settle().await;
    app.has_sales(&[
        (ASIIMOV, sold((10_000, 9), (10_000, 40))),
        (REDLINE, sold((1_000, 9), (1_000, 40))),
    ]);
    app.advance(11 * 60).await;
    assert!(notices(app.drain()).is_empty());
    app.add(Side::Buy, REDLINE, None).await;
    app.add(Side::Buy, ASIIMOV, Some(500)).await;
    app.advance(2 * HOUR).await;
    let told = notices(app.drain());
    assert_eq!(told.len(), 1);
    assert_eq!(told[0].kind, NoticeKind::Bargain);
    assert_eq!(told[0].title, "20 % unter dem üblichen Preis");
    assert_eq!(told[0].text, format!("{REDLINE}: 8,00\u{a0}€ bei A"));
    assert_eq!(told[0].item.as_ref().unwrap().name, REDLINE);
    app.advance(2 * HOUR).await;
    assert_eq!(notices(app.drain()).len(), 1);
    assert_eq!(app.engine.list_notices().await.unwrap().len(), 2);
}
