use serde_json::{Value, json};
use skinwatch_core::types::{
    AlertEvent, AppliedSticker, NewPurchase, PricePoint, PriceWarning, SpecimenQuery, SteamAccount,
};
use skinwatch_steam::SteamError;
use skinwatch_steam::catalog::Catalog;
use skinwatch_steam::inventory::{OwnedItem, OwnedItems};
use tempfile::TempDir;
use tokio::time::timeout;
use wiremock::matchers::method;
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::contribute::{MAC, state_of};
use super::insight::{STEAM_ID, owned};
use super::*;
use crate::depot::StoredPurchase;
use crate::guest::{LARGEST_INVENTORY, MOST_ENTRIES, MOST_PURCHASES};
use crate::{ArchivedPrices, Contribution, PriceArchive, db};

const VULCAN: &str = "AK-47 | Vulcan (Field-Tested)";
const SHARED: &str = "Skin 29";

pub(super) fn guest_of(main: &App, dir: &TempDir) -> App {
    let config = EngineConfig::guest(dir.path().into(), main.engine.clone(), None);
    let app = open_at(config, Arc::default(), main.engine.now()).unwrap();
    app.engine.state().rates = None;
    app.run();
    app
}

fn dirs() -> (TempDir, TempDir) {
    (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap())
}

fn picky(id: &str, trigger: Trigger, max_items: usize) -> Fake {
    Fake {
        coverage: Coverage::WantedOnly { max_items },
        trigger,
        interval: Duration::from_secs(600),
        ..fake(id, &[(REDLINE, 2_500), (ASIIMOV, 9_900), (VULCAN, 7_000)])
    }
}

fn skins(count: usize) -> Vec<String> {
    (0..count).map(|number| format!("Skin {number}")).collect()
}

fn priced(names: &[String]) -> Vec<(&str, i64)> {
    names.iter().map(|name| (&**name, 100)).collect()
}

fn steam_with(names: &[String], seconds: u64) -> Arc<Fake> {
    Arc::new(Fake {
        coverage: Coverage::WantedOnly { max_items: 25 },
        trigger: Trigger::UserOnly,
        interval: Duration::from_secs(600),
        delay: Duration::from_secs(seconds),
        ..fake("steam", &priced(names))
    })
}

fn limited() -> MarketError {
    MarketError::Http(HttpError::RateLimited {
        retry_after: Some(Duration::from_secs(3_600)),
    })
}

fn alerts(app: &mut App) -> Vec<AlertEvent> {
    let alert = |event| match event {
        EngineEvent::Alert(alert) => Some(alert),
        _ => None,
    };
    app.drain().into_iter().filter_map(alert).collect()
}

fn asked(market: &Fake) -> Vec<String> {
    market
        .calls()
        .into_iter()
        .flat_map(|call| call.wanted)
        .collect()
}

async fn entries(app: &App) -> Vec<String> {
    let entries = app.engine.list_entries().await.unwrap();
    entries.into_iter().map(|entry| entry.item.name).collect()
}

async fn refusal(app: &App, command: &str, args: Value) -> &'static str {
    app.engine.dispatch(command, args).await.unwrap_err().code
}

#[tokio::test(start_paused = true)]
async fn a_guest_sees_the_prices_and_has_lists_of_its_own() {
    let (home, away) = dirs();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let mut locked = fake("locked", &[(REDLINE, 1)]);
    locked.info.access = MarketAccess::RequiresKey;
    let off = Arc::new(fake("off", &[(REDLINE, 1)]));
    let main = running(home.path(), &[&market, &Arc::new(locked), &off]);
    main.engine.set_market_enabled("off", false).await.unwrap();
    main.settle().await;
    main.add(Side::Sell, ASIIMOV, None).await;

    let mut guest = guest_of(&main, &away);
    let state = guest.engine.get_state().await.unwrap();
    assert!(!state.is_owner && main.engine.get_state().await.unwrap().is_owner);
    let offered: Vec<_> = state
        .markets
        .iter()
        .map(|market| &*market.info.id)
        .collect();
    assert_eq!(offered, ["good"]);
    assert_eq!(state.markets[0].health, MarketHealth::Ok);
    let shop = json!({ "url": state.markets[0].info.homepage });
    guest.engine.dispatch("check_url", shop).await.unwrap();
    assert_eq!(guest.open(REDLINE).await, [("good".into(), 2_000)]);
    assert!(entries(&guest).await.is_empty());

    guest.add(Side::Buy, REDLINE, Some(1_500)).await;
    assert_eq!(entries(&guest).await, [REDLINE]);
    assert_eq!(entries(&main).await, [ASIIMOV]);
    let calls = market.calls().len();
    market.set(&[(REDLINE, 1_400), (ASIIMOV, 9_000)]);
    main.advance(900).await;
    assert_eq!(market.calls().len(), calls + 1);
    assert_eq!(guest.sellers(REDLINE).await, [("good".into(), 1_400)]);
    assert_eq!(alerts(&mut guest).len(), 1);
    assert_eq!(main.engine.get_state().await.unwrap().unseen_alerts, 0);

    guest
        .engine
        .set_market_enabled("good", false)
        .await
        .unwrap();
    assert!(guest.sellers(REDLINE).await.is_empty());
    assert_eq!(main.sellers(REDLINE).await, [("good".into(), 1_400)]);
    main.engine.set_market_enabled("off", true).await.unwrap();
    main.advance(60).await;
    let state = guest.engine.get_state().await.unwrap();
    assert_eq!(state.markets.len(), 2);
    guest.stop().await;

    let guest = guest_of(&main, &away);
    assert_eq!(entries(&guest).await, [REDLINE]);
    assert_eq!(guest.sellers(REDLINE).await, [("off".into(), 1)]);
}

#[tokio::test(start_paused = true)]
async fn a_guest_never_touches_what_belongs_to_the_owner() {
    let (home, away) = dirs();
    let mut market = fake("good", &[(REDLINE, 2_000)]);
    market.info.access = MarketAccess::OptionalKey;
    let main = running(home.path(), &[&Arc::new(market)]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    let key = json!({ "id": "good", "key": "geheim" });
    assert_eq!(refusal(&guest, "set_market_key", key).await, "owner_only");
    assert_eq!(
        refusal(&guest, "price_demand", json!({})).await,
        "owner_only"
    );
    let prices = Contribution::pack(&state_of("good", START, &[(REDLINE, 1)])).unwrap();
    let refused = guest.engine.contribute(MAC, prices.clone()).await;
    assert_eq!(refused.unwrap_err().code, "owner_only");
    let refused = refusal(
        &guest,
        "set_market_enabled",
        json!({ "id": "x", "enabled": true }),
    );
    assert_eq!(refused.await, "not_found");

    let mut settings = guest.engine.get_state().await.unwrap().settings;
    settings.refresh_minutes = 5;
    guest.engine.update_settings(settings).await.unwrap();
    assert_ne!(
        main.engine
            .get_state()
            .await
            .unwrap()
            .settings
            .refresh_minutes,
        5
    );
    assert_eq!(main.sellers(REDLINE).await, [("good".into(), 2_000)]);
}

#[tokio::test(start_paused = true)]
async fn skins_of_guests_are_asked_after_those_of_the_owner_and_never_with_all_the_room() {
    let (home, away) = dirs();
    let names: Vec<_> = (0..30).map(|number| format!("Skin {number}")).collect();
    let prices: Vec<_> = names.iter().map(|name| (&**name, 100)).collect();
    let bulk = Arc::new(fake("bulk", &prices));
    let single = Arc::new(picky("single", Trigger::Automatic, 10));
    let main = running(home.path(), &[&bulk, &single]);
    main.settle().await;
    for name in &names[..3] {
        main.add(Side::Buy, name, None).await;
    }
    main.settle().await;
    let guest = guest_of(&main, &away);
    for name in &names[3..] {
        guest.add(Side::Buy, name, None).await;
    }
    main.advance(10).await;
    let first = asked(&single);
    assert_eq!(first.len(), 8, "{first:?}");
    assert!(names[..3].iter().all(|name| first.contains(name)));

    main.add(Side::Buy, SHARED, None).await;
    main.advance(2 * 3_600).await;
    let demand = json!(main.engine.price_demand());
    assert_eq!(demand["wanted"].as_array().unwrap().len(), 4);
    let known = demand["markets"]["single"]["asked"].as_object().unwrap();
    assert!(
        known
            .keys()
            .all(|name| !names[3..].contains(name) || name == SHARED)
    );
    let later = asked(&single);
    assert!(names.iter().all(|name| later.contains(name)));

    guest.stop().await;
    let before = asked(&single).len();
    main.advance(3_600).await;
    let after = asked(&single)[before..].to_vec();
    assert!(!after.is_empty());
    assert!(
        after
            .iter()
            .all(|name| names[..3].contains(name) || name == SHARED)
    );
}

#[tokio::test(start_paused = true)]
async fn a_guest_action_asks_steam_for_its_own_skins_only() {
    let (home, away) = dirs();
    let all = [
        (REDLINE, 2_000),
        (ASIIMOV, 9_000),
        (VULCAN, 6_000),
        (SHARED, 100),
    ];
    let bulk = Arc::new(fake("bulk", &all));
    let steam = Arc::new(picky("steam", Trigger::UserOnly, 12));
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    main.add(Side::Buy, REDLINE, None).await;
    let guest = guest_of(&main, &away);
    guest.add(Side::Buy, ASIIMOV, None).await;
    main.advance(3_600).await;
    assert!(steam.calls().is_empty());

    let loads = bulk.calls().len();
    guest.engine.refresh_prices().await.unwrap();
    main.advance(30).await;
    assert_eq!(asked(&steam), [ASIIMOV]);
    assert!(bulk.calls().len() <= loads + 1);
    assert_eq!(guest.sellers(ASIIMOV).await.len(), 2);
    for name in [VULCAN, REDLINE, SHARED] {
        guest.engine.open_item(name).await.unwrap();
        main.advance(30).await;
    }
    assert_eq!(asked(&steam), [ASIIMOV, VULCAN, REDLINE]);
    main.open(SHARED).await;
    main.advance(30).await;
    assert_eq!(asked(&steam), [ASIIMOV, VULCAN, REDLINE, SHARED]);
}

#[tokio::test(start_paused = true)]
async fn trouble_with_a_skin_of_a_guest_is_no_trouble_of_the_market() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let steam = Arc::new(picky("steam", Trigger::UserOnly, 4));
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    main.open(REDLINE).await;
    main.advance(700).await;
    let guest = guest_of(&main, &away);
    steam.answer(Err(offline()));
    guest.engine.open_item(ASIIMOV).await.unwrap();
    main.advance(5).await;
    assert_eq!(asked(&steam), [REDLINE, ASIIMOV]);
    let status = main.market("steam").await;
    assert_eq!((status.health, status.error), (MarketHealth::Ok, None));
    assert_eq!(main.sellers(REDLINE).await.len(), 2);
    let demand = json!(main.engine.price_demand());
    assert_eq!(demand["markets"]["steam"]["opened"], json!([]));

    main.open(ASIIMOV).await;
    let demand = json!(main.engine.price_demand());
    assert_eq!(demand["markets"]["steam"]["opened"], json!([ASIIMOV]));
    let status = main.market("steam").await;
    assert_eq!(status.health, MarketHealth::Stale);
    assert!(status.error.unwrap().starts_with("Keine Verbindung"));
}

#[tokio::test(start_paused = true)]
async fn a_failed_request_for_a_guest_drops_no_skin_of_the_owner() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let steam = Arc::new(Fake {
        delay: Duration::from_secs(5),
        ..picky("steam", Trigger::UserOnly, 25)
    });
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    steam.answer(Err(limited()));
    guest.engine.open_item(ASIIMOV).await.unwrap();
    tokio::time::sleep(Duration::from_secs(2)).await;
    main.engine.open_item(REDLINE).await.unwrap();
    main.advance(20).await;
    assert_eq!(asked(&steam), [ASIIMOV]);
    let demand = json!(main.engine.price_demand());
    assert_eq!(demand["markets"]["steam"]["opened"], json!([REDLINE]));
    assert!(main.market("steam").await.error.is_some());
}

#[tokio::test(start_paused = true)]
async fn a_refresh_of_the_owner_tells_why_a_site_rests() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let steam = Arc::new(picky("steam", Trigger::UserOnly, 25));
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    main.add(Side::Buy, REDLINE, None).await;
    let guest = guest_of(&main, &away);
    steam.answer(Err(limited()));
    guest.engine.open_item(ASIIMOV).await.unwrap();
    main.advance(10).await;
    assert_eq!(main.market("steam").await.error, None);
    main.engine.refresh_prices().await.unwrap();
    main.advance(10).await;
    let told = main.market("steam").await.error.unwrap();
    assert!(told.starts_with("Zu viele Anfragen"), "{told}");
    assert_eq!(asked(&steam), [ASIIMOV]);
}

#[tokio::test(start_paused = true)]
async fn a_skin_of_a_guest_that_breaks_a_site_stops_nobody_else() {
    for trigger in [Trigger::UserOnly, Trigger::Automatic] {
        let (home, away) = dirs();
        let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
        let site = Arc::new(picky("site", trigger, 12));
        let main = running(home.path(), &[&bulk, &site]);
        main.settle().await;
        let guest = guest_of(&main, &away);
        site.answer(Err(broken()));
        guest.engine.open_item(ASIIMOV).await.unwrap();
        main.advance(10).await;
        main.engine.open_item(REDLINE).await.unwrap();
        main.advance(10).await;
        assert_eq!(asked(&site), [ASIIMOV, REDLINE]);
        assert_eq!(main.sellers(REDLINE).await.len(), 2);
        main.advance(300).await;
        assert_eq!(asked(&site).len(), 2);
    }
}

#[tokio::test(start_paused = true)]
async fn a_skin_that_broke_for_a_guest_still_works_for_the_owner() {
    for trigger in [Trigger::UserOnly, Trigger::Automatic] {
        let (home, away) = dirs();
        let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
        let site = Arc::new(picky("site", trigger, 12));
        let main = running(home.path(), &[&bulk, &site]);
        main.settle().await;
        let guest = guest_of(&main, &away);
        site.answer(Err(broken()));
        guest.engine.open_item(ASIIMOV).await.unwrap();
        main.advance(10).await;
        guest.engine.open_item(ASIIMOV).await.unwrap();
        main.advance(10).await;
        assert_eq!(asked(&site), [ASIIMOV]);
        main.engine.open_item(ASIIMOV).await.unwrap();
        main.advance(10).await;
        assert_eq!(asked(&site), [ASIIMOV, ASIIMOV]);
        assert_eq!(main.sellers(ASIIMOV).await.len(), 2);
    }
}

#[tokio::test(start_paused = true)]
async fn skins_that_break_a_site_count_as_asked() {
    let (home, away) = dirs();
    let all = skins(6);
    let bulk = Arc::new(fake("bulk", &priced(&all)));
    let site = Arc::new(picky("site", Trigger::Automatic, 4));
    let main = running(home.path(), &[&bulk, &site]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    site.answer(Err(broken()));
    for name in &all {
        guest.add(Side::Buy, name, None).await;
    }
    main.advance(500).await;
    let first = asked(&site);
    assert!(first.len() <= 3, "{first:?}");
    main.advance(200).await;
    assert!(asked(&site).len() > first.len());
}

#[tokio::test(start_paused = true)]
async fn trouble_of_a_guest_shows_up_once_an_own_skin_is_due() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let site = Arc::new(picky("site", Trigger::Automatic, 25));
    let main = running(home.path(), &[&bulk, &site]);
    main.settle().await;
    main.add(Side::Buy, REDLINE, None).await;
    main.advance(60).await;
    let guest = guest_of(&main, &away);
    site.answer(Err(limited()));
    guest.add(Side::Buy, ASIIMOV, None).await;
    main.advance(60).await;
    assert_eq!(asked(&site), [REDLINE, ASIIMOV]);
    assert_eq!(main.market("site").await.error, None);
    main.advance(900).await;
    let told = main.market("site").await.error.unwrap();
    assert!(told.starts_with("Zu viele Anfragen"), "{told}");
}

#[tokio::test(start_paused = true)]
async fn a_restart_does_not_forget_why_a_site_rests() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let steam = Arc::new(picky("steam", Trigger::UserOnly, 25));
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    steam.answer(Err(limited()));
    guest.engine.open_item(ASIIMOV).await.unwrap();
    main.advance(5).await;
    assert_eq!(main.market("steam").await.error, None);
    let now = main.engine.now() + 60_000;
    guest.stop().await;
    main.stop().await;

    let main = open_at(config(home.path(), &[&bulk, &steam]), Arc::default(), now).unwrap();
    main.run();
    main.settle().await;
    main.engine.open_item(REDLINE).await.unwrap();
    main.advance(30).await;
    assert_eq!(asked(&steam), [ASIIMOV]);
    let told = main.market("steam").await.error.unwrap();
    assert!(told.starts_with("Zu viele Anfragen"), "{told}");
}

#[tokio::test(start_paused = true)]
async fn prices_from_the_mac_end_the_trouble_of_a_guest() {
    let (home, away) = dirs();
    let known = [(REDLINE, 2_000), (ASIIMOV, 9_000), (VULCAN, 6_000)];
    let bulk = Arc::new(fake("bulk", &known));
    let steam = Arc::new(picky("steam", Trigger::UserOnly, 25));
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    steam.answer(Err(limited()));
    guest.engine.open_item(ASIIMOV).await.unwrap();
    main.advance(5).await;
    let prices = Contribution::pack(&state_of("steam", main.engine.now(), &[(REDLINE, 2_400)]));
    main.engine.contribute(MAC, prices.unwrap()).await.unwrap();
    main.engine.open_item(VULCAN).await.unwrap();
    main.advance(5).await;
    let status = main.market("steam").await;
    assert_eq!((status.health, status.error), (MarketHealth::Ok, None));
}

#[tokio::test(start_paused = true)]
async fn a_new_key_is_tried_soon_although_the_old_one_failed_for_a_guest() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let mut paid = picky("paid", Trigger::Automatic, 25);
    paid.info.access = MarketAccess::RequiresKey;
    let paid = Arc::new(paid);
    let main = running(home.path(), &[&bulk, &paid]);
    let key = |key: &str| main.engine.set_market_key("paid", Some(key.into()));
    key("alt").await.unwrap();
    main.settle().await;
    let guest = guest_of(&main, &away);
    for _ in 0..3 {
        paid.answer(Err(MarketError::Http(HttpError::Denied(401))));
    }
    guest.add(Side::Buy, ASIIMOV, None).await;
    main.advance(1_000).await;
    assert_eq!(paid.calls().len(), 3);
    key("neu").await.unwrap();
    let told = main.market("paid").await.error.unwrap();
    assert!(told.starts_with("Neuer Schlüssel"), "{told}");
    main.advance(300).await;
    let calls = paid.calls();
    assert_eq!(calls.len(), 4);
    assert_eq!(calls[3].key.as_deref(), Some("neu"));
}

#[tokio::test(start_paused = true)]
async fn trouble_of_the_owner_stays_visible_until_a_site_answers_again() {
    let (home, away) = dirs();
    let known = [(REDLINE, 2_000), (ASIIMOV, 9_000), (VULCAN, 6_000)];
    let bulk = Arc::new(fake("bulk", &known));
    let steam = Arc::new(picky("steam", Trigger::UserOnly, 12));
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    steam.answer(Err(broken()));
    main.engine.open_item(REDLINE).await.unwrap();
    main.advance(310).await;
    assert_eq!(main.health("steam").await, MarketHealth::Failed);
    steam.answer(Err(broken()));
    guest.engine.open_item(ASIIMOV).await.unwrap();
    main.advance(10).await;
    assert_eq!(asked(&steam), [REDLINE, ASIIMOV]);
    assert_eq!(main.health("steam").await, MarketHealth::Failed);
    guest.engine.open_item(VULCAN).await.unwrap();
    main.advance(10).await;
    assert_eq!(main.health("steam").await, MarketHealth::Ok);
}

#[tokio::test(start_paused = true)]
async fn a_click_of_the_owner_gets_every_skin_although_guests_were_first() {
    let (home, away) = dirs();
    let second = tempfile::tempdir().unwrap();
    let all = skins(75);
    let bulk = Arc::new(fake("bulk", &priced(&all)));
    let steam = steam_with(&all, 20);
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    let guests = [guest_of(&main, &away), guest_of(&main, &second)];
    for (app, names) in [
        (&main, &all[..25]),
        (&guests[0], &all[25..50]),
        (&guests[1], &all[50..]),
    ] {
        for name in names {
            app.add(Side::Buy, name, None).await;
        }
    }
    main.settle().await;
    for app in [&guests[0], &guests[1], &main] {
        app.engine.refresh_prices().await.unwrap();
        tokio::time::sleep(Duration::from_secs(10)).await;
    }
    tokio::time::sleep(Duration::from_secs(500)).await;
    let first = asked(&steam);
    assert_eq!(first.len(), 25);
    let own = |asked: &[String]| asked.iter().filter(|name| all[..25].contains(name)).count();
    assert_eq!(own(&first), 18);

    main.advance(3 * 3_600).await;
    let mut asked = asked(&steam);
    assert_eq!((asked.len(), own(&asked)), (32, 25));
    asked.sort();
    asked.dedup();
    assert_eq!(asked.len(), 32);
}

#[tokio::test(start_paused = true)]
async fn the_owner_never_waits_for_a_long_list_of_a_guest() {
    let (home, away) = dirs();
    let all = skins(30);
    let bulk = Arc::new(fake("bulk", &priced(&all)));
    let steam = steam_with(&all, 5);
    let single = Arc::new(Fake {
        coverage: Coverage::WantedOnly { max_items: 40 },
        delay: Duration::from_secs(30),
        ..fake("single", &priced(&all))
    });
    let main = running(home.path(), &[&bulk, &steam, &single]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    for name in &all[..20] {
        guest.add(Side::Buy, name, None).await;
    }
    while single.calls().is_empty() {
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    assert!(!main.engine.get_state().await.unwrap().refreshing);
    guest.engine.refresh_prices().await.unwrap();
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert!(!main.engine.get_state().await.unwrap().refreshing);
    main.engine.open_item(&all[29]).await.unwrap();
    main.advance(30).await;
    let calls = steam.calls();
    assert_eq!(calls[0].wanted.len(), 3);
    assert_eq!(calls[1].wanted, all[29..]);
}

#[tokio::test(start_paused = true)]
async fn guests_leave_most_requests_to_the_owner() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let steam = Arc::new(picky("steam", Trigger::UserOnly, 25));
    let slow: Vec<_> = (0..7)
        .map(|number| {
            Arc::new(Fake {
                delay: Duration::from_secs(45),
                ..picky(&format!("slow{number}"), Trigger::Automatic, 40)
            })
        })
        .collect();
    let mut markets = vec![&bulk, &steam];
    markets.extend(&slow);
    let main = running(home.path(), &markets);
    main.settle().await;
    let guest = guest_of(&main, &away);
    guest.add(Side::Buy, ASIIMOV, None).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    let started = || slow.iter().filter(|site| !site.calls().is_empty()).count();
    assert_eq!(started(), 2);
    main.engine.open_item(REDLINE).await.unwrap();
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(asked(&steam), [REDLINE]);
    main.advance(300).await;
    assert_eq!(started(), 7);
}

#[tokio::test(start_paused = true)]
async fn a_cut_request_makes_no_skin_due_too_early() {
    let home = tempfile::tempdir().unwrap();
    let all = skins(3);
    let bulk = Arc::new(fake("bulk", &priced(&all)));
    let cut = Arc::new(Fake {
        coverage: Coverage::WantedOnly { max_items: 40 },
        interval: Duration::from_secs(900),
        delay: Duration::from_secs(40),
        ..fake("cut", &priced(&all))
    });
    let main = running(home.path(), &[&bulk, &cut]);
    main.settle().await;
    let mut settings = main.engine.get_state().await.unwrap().settings;
    settings.refresh_minutes = 60;
    main.engine.update_settings(settings).await.unwrap();
    for name in &all {
        main.engine.state().wished.push(name.clone());
    }
    cut.answer(Ok(Fetched {
        not_asked: vec![all[2].clone()],
        ..asks(&priced(&all[..2])).into()
    }));
    main.engine.refresh_prices().await.unwrap();
    main.advance(3_000).await;
    let calls: Vec<_> = cut.calls().into_iter().map(|call| call.wanted).collect();
    assert_eq!(calls, [all.clone(), all[2..].to_vec()]);
}

#[tokio::test(start_paused = true)]
async fn a_guest_does_not_swallow_a_click_meant_for_the_mac() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let steam = Arc::new(picky("steam", Trigger::UserOnly, 25));
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    let prices = Contribution::pack(&state_of("steam", main.engine.now(), &[(REDLINE, 1)]));
    main.engine.contribute(MAC, prices.unwrap()).await.unwrap();
    let guest = guest_of(&main, &away);
    main.advance(5).await;
    main.engine.price_demand();
    main.engine.refresh_prices().await.unwrap();
    tokio::time::sleep(Duration::from_secs(1)).await;
    guest.engine.open_item(ASIIMOV).await.unwrap();
    main.advance(5).await;
    assert_eq!(asked(&steam), [ASIIMOV]);
    let need = &json!(main.engine.price_demand())["markets"]["steam"];
    assert!(need["wishedAt"].as_i64() > need["checkedAt"].as_i64());
}

#[tokio::test(start_paused = true)]
async fn the_history_does_not_tell_which_skins_the_owner_follows() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let main = running(home.path(), &[&bulk]);
    main.settle().await;
    main.add(Side::Buy, REDLINE, None).await;
    main.advance(3_600).await;
    let guest = guest_of(&main, &away);
    let known = async |app: &App| {
        let history = app.engine.item_history(REDLINE, 30).await.unwrap();
        history.points.len()
    };
    assert!(known(&main).await > 0);
    assert_eq!(known(&guest).await, 0);
}

struct Past(Vec<PricePoint>);

#[async_trait]
impl PriceArchive for Past {
    async fn store(&self, _prices: &ArchivedPrices) -> Result<(), EngineError> {
        Ok(())
    }

    async fn latest(&self, _market_id: &str) -> Result<Option<ArchivedPrices>, EngineError> {
        Ok(None)
    }

    async fn history(&self, _name: &str, _since: UnixMs) -> Result<Vec<PricePoint>, EngineError> {
        Ok(self.0.clone())
    }
}

#[tokio::test(start_paused = true)]
async fn the_archive_does_not_tell_which_skins_others_follow() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let single = Arc::new(picky("single", Trigger::Automatic, 25));
    let noon = START - START % DAY + DAY / 2;
    let points = [-1, 0, 1].into_iter().flat_map(|day| {
        ["bulk", "single", "closed"].map(|market| PricePoint {
            at: noon + day * DAY,
            market_id: market.into(),
            ask_cents: Some(5),
            bid_cents: None,
        })
    });
    let config = EngineConfig {
        archive: Some(Arc::new(Past(points.collect()))),
        ..config(home.path(), &[&bulk, &single])
    };
    let main = open_at(config, Arc::default(), START).unwrap();
    main.run();
    main.settle().await;
    let guest = guest_of(&main, &away);
    let known = async |app: &App| {
        let history = app.engine.item_history(REDLINE, 30).await.unwrap();
        let points = history.points.into_iter();
        let points = points.map(|point| (point.market_id, (point.at - noon) / DAY));
        points.collect::<Vec<_>>()
    };
    let bulk_days = [-1, 0, 1].map(|day| ("bulk".to_owned(), day));
    assert_eq!(known(&main).await.len(), 9);
    assert_eq!(known(&guest).await, bulk_days);
    guest.add(Side::Buy, REDLINE, None).await;
    let mut later = bulk_days.to_vec();
    later.push(("single".into(), 1));
    assert_eq!(known(&guest).await, later);
}

#[tokio::test(start_paused = true)]
async fn single_prices_reach_a_guest_only_after_its_own_wish() {
    let (home, away) = dirs();
    let known = [(REDLINE, 2_000), (ASIIMOV, 9_000), (VULCAN, 6_000)];
    let bulk = Arc::new(fake("bulk", &known));
    let single = Arc::new(picky("single", Trigger::Automatic, 25));
    let main = running(home.path(), &[&bulk, &single]);
    main.settle().await;
    main.add(Side::Buy, REDLINE, None).await;
    main.advance(60).await;
    let seen = async |app: &App| {
        let mut seen = Vec::new();
        for (name, _) in known {
            seen.push(app.sellers(name).await.len() - 1);
        }
        let count = app.market("single").await.item_count;
        assert_eq!(count as usize, seen.iter().sum::<usize>());
        seen
    };
    let guest = guest_of(&main, &away);
    assert_eq!(seen(&main).await, [1, 0, 0]);
    assert_eq!(seen(&guest).await, [0, 0, 0]);

    guest.add(Side::Buy, REDLINE, None).await;
    single.answer(Ok(Fetched {
        failed: vec![REDLINE.into()],
        ..Fetched::default()
    }));
    main.advance(900).await;
    assert_eq!(asked(&single), [REDLINE, REDLINE]);
    assert_eq!(seen(&main).await, [1, 0, 0]);
    assert_eq!(seen(&guest).await, [0, 0, 0]);
    main.advance(900).await;
    assert_eq!(seen(&guest).await, [1, 0, 0]);

    guest.engine.open_item(VULCAN).await.unwrap();
    main.add(Side::Buy, ASIIMOV, None).await;
    main.advance(60).await;
    assert_eq!(seen(&main).await, [1, 1, 1]);
    assert_eq!(seen(&guest).await, [1, 0, 1]);
    guest.stop().await;
    let guest = guest_of(&main, &away);
    assert_eq!(seen(&guest).await, [1, 0, 0]);
}

#[tokio::test(start_paused = true)]
async fn a_guest_sees_the_price_a_site_lists_for_all_phases() {
    let (home, away) = dirs();
    let plain = "★ Karambit | Doppler (Factory New)";
    let second = "★ Karambit | Doppler Phase 2 (Factory New)";
    let bulk = Arc::new(fake("bulk", &[(plain, 80_000), (second, 120_000)]));
    let single = Arc::new(Fake {
        merges_phases: true,
        ..picky("single", Trigger::Automatic, 25)
    });
    let main = running(home.path(), &[&bulk, &single]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    single.answer(Ok(asks(&[(plain, 91_000)]).into()));
    guest.add(Side::Buy, second, None).await;
    main.advance(60).await;
    assert_eq!(asked(&single), [second]);
    let sellers = guest.sellers(second).await;
    assert_eq!(
        sellers,
        [("single".into(), 91_000), ("bulk".into(), 120_000)]
    );
}

#[tokio::test]
async fn sales_somebody_else_asked_for_stay_hidden() {
    let (home, away) = dirs();
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
        .expect(2)
        .mount(&server)
        .await;
    let market = Arc::new(fake("good", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let config = EngineConfig {
        history_url: server.uri(),
        ..config(home.path(), &[&market])
    };
    let main = open_at(config, Arc::default(), START).unwrap();
    main.run();
    main.settle().await;
    let guest = guest_of(&main, &away);
    let knows = async |app: &App, name: &str, ask_sales| {
        let query = SpecimenQuery {
            name: name.into(),
            float_value: Some(0.2),
            paint_seed: None,
            stickers: Vec::new(),
            ask_sales,
        };
        app.engine.specimen(query).await.unwrap().sales_known
    };
    assert!(knows(&main, REDLINE, true).await);
    assert!(knows(&main, REDLINE, false).await);
    assert!(!knows(&guest, REDLINE, false).await);
    tokio::time::sleep(Duration::from_millis(5)).await;
    guest.engine.open_item(REDLINE).await.unwrap();
    assert!(!knows(&guest, REDLINE, false).await);
    assert!(knows(&guest, REDLINE, true).await);
    guest.engine.open_item(ASIIMOV).await.unwrap();
    assert!(knows(&guest, ASIIMOV, true).await);
    assert!(knows(&guest, ASIIMOV, false).await);
}

#[tokio::test(start_paused = true)]
async fn many_skins_of_others_do_not_make_an_old_price_a_fresh_one() {
    let (home, away) = dirs();
    let all = skins(280);
    let single = Arc::new(Fake {
        coverage: Coverage::WantedOnly { max_items: 25 },
        interval: Duration::from_secs(6 * 3_600),
        ..fake("single", &[&priced(&all)[..], &[(REDLINE, 1_900)]].concat())
    });
    let bulk = Arc::new(fake(
        "bulk",
        &[&priced(&all)[..], &[(REDLINE, 5_000)]].concat(),
    ));
    let main = running(home.path(), &[&bulk, &single]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    guest.add(Side::Buy, REDLINE, None).await;
    main.advance(60).await;
    for name in &all {
        guest.add(Side::Buy, name, None).await;
    }
    let is_old = async || {
        let comparison = guest.engine.compare_item(REDLINE, 1).await.unwrap();
        let mut offers = comparison.buy.into_iter();
        let offer = offers.find(|offer| offer.market_id == "single").unwrap();
        offer.warnings.contains(&PriceWarning::Stale)
    };
    main.advance(86_400).await;
    assert!(!is_old().await);
    main.advance(7_200).await;
    assert!(is_old().await);
}

#[tokio::test(start_paused = true)]
async fn a_guest_gets_the_exchange_rates() {
    let (home, away) = dirs();
    let main = running(home.path(), &[&Arc::new(fake("good", &[(REDLINE, 2_000)]))]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    main.settle().await;
    let rates = |app: &App| {
        let state = app.engine.state();
        state.rates.as_ref().unwrap().rates.rate("USD")
    };
    assert_eq!(rates(&guest), rates(&main));
}

#[tokio::test(start_paused = true)]
async fn plans_in_the_background_do_not_hold_up_a_click() {
    let (home, away) = dirs();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let main = running(home.path(), &[&market]);
    main.settle().await;
    let mut guest = guest_of(&main, &away);
    guest.add(Side::Buy, REDLINE, None).await;
    main.advance(30).await;
    let engine = guest.engine.clone();
    let turn = engine.background().await;
    guest.drain();
    market.set(&[(REDLINE, 1_500)]);
    main.advance(900).await;
    assert_eq!(guest.sellers(REDLINE).await, [("good".into(), 1_500)]);
    let is_plan = |event: &EngineEvent| matches!(event, EngineEvent::Widget(_));
    assert!(!guest.drain().iter().any(is_plan));
    drop(turn);
    main.advance(60).await;
    assert!(guest.drain().iter().any(is_plan));
}

#[tokio::test]
async fn the_owner_does_not_wait_for_sales_a_guest_asks_for() {
    let (home, away) = dirs();
    let server = MockServer::start().await;
    let slow = ResponseTemplate::new(200).set_body_json(json!([]));
    Mock::given(method("GET"))
        .respond_with(slow.set_delay(Duration::from_secs(2)))
        .mount(&server)
        .await;
    let market = Arc::new(fake("good", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let config = EngineConfig {
        history_url: server.uri(),
        ..config(home.path(), &[&market])
    };
    let main = open_at(config, Arc::default(), START).unwrap();
    main.run();
    main.settle().await;
    let guest = guest_of(&main, &away);
    let query = |name: &str, ask_sales| SpecimenQuery {
        name: name.into(),
        float_value: Some(0.2),
        paint_seed: None,
        stickers: Vec::new(),
        ask_sales,
    };
    let engine = guest.engine.clone();
    let asked = query(ASIIMOV, true);
    let running = tokio::spawn(async move { engine.specimen(asked).await.unwrap() });
    while server.received_requests().await.unwrap().is_empty() {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let own = main.engine.specimen(query(REDLINE, false));
    timeout(Duration::from_secs(1), own).await.unwrap().unwrap();
    running.await.unwrap();
}

#[tokio::test(start_paused = true)]
async fn an_alarm_of_a_guest_is_not_repeated_after_a_crash() {
    let (home, away) = dirs();
    let quick = Arc::new(fake("quick", &[(REDLINE, 2_500)]));
    let slow = Arc::new(fake("slow", &[(REDLINE, 2_400)]));
    let main = open(home.path(), &[&quick, &slow]);
    let engine = main.engine.clone();
    let main_task = tokio::spawn(async move { engine.run().await });
    main.settle().await;
    let visitor = EngineConfig::guest(away.path().into(), main.engine.clone(), None);
    let mut guest = open_at(visitor, Arc::default(), main.engine.now()).unwrap();
    let engine = guest.engine.clone();
    let guest_task = tokio::spawn(async move { engine.run().await });
    guest.add(Side::Buy, REDLINE, Some(2_000)).await;
    slow.set(&[(REDLINE, 1_900)]);
    main.advance(700).await;
    assert_eq!(alerts(&mut guest).len(), 1);
    let now = main.engine.now() + 60_000;
    for task in [guest_task, main_task] {
        task.abort();
        let _ = task.await;
    }
    drop((main, guest));

    let slow = Arc::new(Fake {
        delay: Duration::from_secs(30),
        ..fake("slow", &[(REDLINE, 1_900)])
    });
    let again = config(home.path(), &[&quick, &slow]);
    let main = open_at(again, Arc::default(), now).unwrap();
    main.run();
    let mut guest = guest_of(&main, &away);
    main.advance(700).await;
    assert_eq!(alerts(&mut guest).len(), 0);
}

#[tokio::test(start_paused = true)]
async fn nobody_waits_in_a_long_line_for_the_inventory() {
    let (home, away) = dirs();
    let main = running(home.path(), &[]);
    let guest = guest_of(&main, &away);
    let _busy = main.engine.visits.inventory_at.lock().await;
    let engine = guest.engine.clone();
    let catalog = Catalog::default();
    let waiting = engine.fetch_inventory(STEAM_ID, &catalog);
    let result = tokio::time::timeout(Duration::from_secs(60), waiting).await;
    assert!(matches!(result, Ok(Err(SteamError::RateLimited))));
}

#[tokio::test(start_paused = true)]
async fn a_clock_that_goes_back_does_not_lock_the_inventory() {
    let (home, away) = dirs();
    let main = running(home.path(), &[]);
    let guest = guest_of(&main, &away);
    let catalog = Catalog::default();
    let line = &main.engine.visits.inventory_at;
    let ask = async || {
        let result = guest.engine.fetch_inventory("niemand", &catalog).await;
        result.unwrap_err()
    };
    *line.lock().await = main.engine.now() + 300_000;
    assert!(matches!(ask().await, SteamError::RateLimited));
    for app in [&main, &guest] {
        app.clock_error.fetch_sub(2 * 3_600_000, Ordering::Relaxed);
    }
    assert!(matches!(ask().await, SteamError::InvalidProfile));
}

#[tokio::test(start_paused = true)]
async fn a_late_answer_leaves_no_wishes_of_a_guest_behind() {
    let (home, away) = dirs();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let main = running(home.path(), &[&market]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    guest.add(Side::Buy, REDLINE, None).await;
    let wishes = || main.engine.state().wanted_by_guests();
    assert_eq!(wishes(), [REDLINE]);
    let late = guest.engine.clone();
    guest.stop().await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert!(wishes().is_empty());
    let entry = NewWatchEntry {
        side: Side::Buy,
        name: ASIIMOV.into(),
        quantity: 1,
        target_cents: None,
    };
    late.add_entry(entry).await.unwrap();
    drop(late);
    assert!(wishes().is_empty());
}

#[tokio::test(start_paused = true)]
async fn an_answer_for_a_guest_does_not_hide_what_the_mac_delivers() {
    let (home, away) = dirs();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let steam = Arc::new(picky("steam", Trigger::UserOnly, 4));
    let main = running(home.path(), &[&bulk, &steam]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    let before = main.engine.now();
    main.advance(10).await;
    guest.engine.open_item(ASIIMOV).await.unwrap();
    main.advance(5).await;
    assert_eq!(asked(&steam), [ASIIMOV]);

    let mut late = state_of("steam", before, &[(REDLINE, 2_400), (ASIIMOV, 1)]);
    late.answered = [(REDLINE.into(), before), (ASIIMOV.into(), before)].into();
    let packed = Contribution::pack(&late).unwrap();
    assert!(main.engine.contribute(MAC, packed).await.unwrap());
    let sellers = main.sellers(REDLINE).await;
    assert_eq!(sellers, [("bulk".into(), 2_000), ("steam".into(), 2_400)]);
    let sellers = main.sellers(ASIIMOV).await;
    assert_eq!(sellers, [("bulk".into(), 9_000), ("steam".into(), 9_900)]);
    assert!(main.market("steam").await.updated_at > Some(before));
}

#[tokio::test(start_paused = true)]
async fn a_guest_has_limits_and_the_owner_has_none() {
    let (home, away) = dirs();
    let names: Vec<_> = (0..=MOST_ENTRIES)
        .map(|number| format!("Skin {number}"))
        .collect();
    let prices: Vec<_> = names.iter().map(|name| (&**name, 100)).collect();
    let main = running(home.path(), &[&Arc::new(fake("bulk", &prices))]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    for name in &names[1..] {
        guest.add(Side::Buy, name, None).await;
        main.add(Side::Buy, name, None).await;
    }
    let more = json!({ "entry": { "side": "sell", "name": names[0], "quantity": 1, "targetCents": null } });
    assert_eq!(
        refusal(&guest, "add_entry", more.clone()).await,
        "invalid_input"
    );
    main.engine.dispatch("add_entry", more).await.unwrap();
    let lists = json!({ "data": {} });
    assert_eq!(
        refusal(&guest, "import_account", lists.clone()).await,
        "owner_only"
    );
    main.engine.dispatch("import_account", lists).await.unwrap();

    let link = json!({ "returnUrl": "https://skins.example.org/steam/return" });
    for _ in 0..15 {
        guest
            .engine
            .dispatch("steam_begin_login", link.clone())
            .await
            .unwrap();
    }
    assert_eq!(
        refusal(&guest, "steam_begin_login", link.clone()).await,
        "rate_limited"
    );
    for _ in 0..30 {
        main.engine
            .dispatch("steam_begin_login", link.clone())
            .await
            .unwrap();
    }
    main.advance(601).await;
    guest
        .engine
        .dispatch("steam_begin_login", link)
        .await
        .unwrap();
}

#[tokio::test(start_paused = true)]
async fn a_guest_stores_no_giant_inventory_and_not_endless_purchases() {
    let (home, away) = dirs();
    let market = Arc::new(fake("bulk", &[(REDLINE, 2_000)]));
    let main = running(home.path(), &[&market]);
    main.settle().await;
    let guest = guest_of(&main, &away);
    let small = owned("1", REDLINE, 1);
    let giant = OwnedItem {
        inspect_url: Some("x".repeat(LARGEST_INVENTORY)),
        ..small.clone()
    };
    let sticker = AppliedSticker {
        name: "Sticker | Natus Vincere (Holo) | MLG Columbus 2016".into(),
        scraped: false,
    };
    let decorated = OwnedItem {
        asset_id: "54402809301".into(),
        name: "StatTrak™ M4A4 | Desert-Strike (Battle-Scarred)".into(),
        image_url: Some("x".repeat(400)),
        tradable_after: Some(START),
        float_value: Some(0.066_143_810_749_053_96),
        paint_seed: Some(661),
        stickers: vec![sticker; 5],
        charm: Some("Charm | Lil' Squirt".into()),
        inspect_url: Some("x".repeat(400)),
        ..small.clone()
    };
    let known = StoredPurchase {
        id: 0,
        name: ASIIMOV.into(),
        float_value: None,
        paint_seed: None,
        quantity: 1,
        price_cents: 100,
        bought_at: None,
        sold_cents: None,
        sold_at: None,
    };
    for (app, is_guest) in [(&guest, true), (&main, false)] {
        let account = SteamAccount {
            steam_id: STEAM_ID.into(),
            name: "Beispielspieler".into(),
            avatar_url: None,
            verified: false,
        };
        app.engine.state().account = Some(account);
        let store = async |item: &OwnedItem| {
            let owned = OwnedItems {
                items: vec![item.clone()],
                hidden_count: 0,
            };
            app.engine.store_inventory(STEAM_ID.into(), owned).await
        };
        let refused = store(&giant).await.err().map(|error| error.code);
        assert_eq!(refused, is_guest.then_some("too_large"));
        store(&small).await.unwrap();
        let owned = OwnedItems {
            items: vec![decorated.clone(); 1_000],
            hidden_count: 0,
        };
        let stored = app.engine.store_inventory(STEAM_ID.into(), owned);
        stored.await.unwrap();
        store(&small).await.unwrap();

        let known = known.clone();
        let fill = move |connection: &mut rusqlite::Connection| {
            let transaction = connection.transaction()?;
            for _ in 0..MOST_PURCHASES {
                db::insert_purchase(&transaction, &known)?;
            }
            transaction.commit()
        };
        app.engine.db.call(fill).await.unwrap();
        let bought = NewPurchase {
            price_cents: 100,
            bought_at: None,
        };
        let refused = app.engine.set_purchase("1".into(), Some(bought)).await;
        let limit = is_guest.then_some("invalid_input");
        assert_eq!(refused.err().map(|error| error.code), limit);
        let refused = app.engine.settle_purchase(1, Some(200)).await;
        assert_eq!(refused.err().map(|error| error.code), limit);
        app.engine.set_purchase("1".into(), None).await.unwrap();
        app.engine.settle_purchase(2, None).await.unwrap();
    }
}
