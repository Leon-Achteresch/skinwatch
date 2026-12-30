use std::collections::BTreeSet;

use serde_json::{Value, json};
use skinwatch_core::types::{Confidence, PlanOptions, SellTier, Settings, SteamAccount};
use skinwatch_steam::inventory::{OwnedItem, OwnedItems};

use super::*;
use crate::COMMANDS;

const KEY: &str = "geheim-4711";

pub fn code<T: std::fmt::Debug>(result: Result<T, EngineError>) -> &'static str {
    result.unwrap_err().code
}

pub(super) fn account(steam_id: &str) -> SteamAccount {
    SteamAccount {
        steam_id: steam_id.into(),
        name: "Beispielspieler".into(),
        avatar_url: None,
        verified: false,
    }
}

pub(super) fn owned(asset_id: &str, name: &str, quantity: u32, marketable: bool) -> OwnedItem {
    OwnedItem {
        asset_id: asset_id.into(),
        name: name.into(),
        image_url: Some("https://community.akamai.steamstatic.com/a".into()),
        quantity,
        marketable,
        tradable: true,
        tradable_after: None,
        float_value: None,
        paint_seed: Some(661),
        stickers: Vec::new(),
        charm: None,
        name_tag: None,
        inspect_url: None,
    }
}

#[tokio::test(start_paused = true)]
async fn entries_are_checked_and_equal_ones_merged() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    let new = |name: &str, quantity, target_cents| NewWatchEntry {
        side: Side::Buy,
        name: name.into(),
        quantity,
        target_cents,
    };
    assert_eq!(
        code(
            app.engine
                .add_entry(new("AK-47 | Gibtsnicht", 1, None))
                .await
        ),
        "not_found"
    );
    for (quantity, target) in [
        (0, None),
        (1_001, None),
        (1, Some(0)),
        (1, Some(-5)),
        (1, Some(i64::MAX)),
    ] {
        assert_eq!(
            code(app.engine.add_entry(new(REDLINE, quantity, target)).await),
            "invalid_input"
        );
    }
    let first = app
        .engine
        .add_entry(new(REDLINE, 2, Some(1_500)))
        .await
        .unwrap();
    let merged = app
        .engine
        .add_entry(new(&format!(" {REDLINE} "), 3, None))
        .await
        .unwrap();
    assert_eq!(
        (merged.id, merged.quantity, merged.target_cents),
        (first.id, 5, Some(1_500))
    );
    assert_eq!(
        code(app.engine.add_entry(new(REDLINE, 996, None)).await),
        "invalid_input"
    );
    let other_side = NewWatchEntry {
        side: Side::Sell,
        ..new(REDLINE, 1, None)
    };
    assert_ne!(app.engine.add_entry(other_side).await.unwrap().id, first.id);
    assert_eq!(app.engine.list_entries().await.unwrap().len(), 2);
    assert!(app.drain().contains(&EngineEvent::EntriesUpdated));

    let renamed = WatchEntry {
        side: Side::Sell,
        ..merged.clone()
    };
    assert_eq!(
        code(app.engine.update_entry(renamed).await),
        "invalid_input"
    );
    assert_eq!(
        code(
            app.engine
                .update_entry(WatchEntry {
                    id: 99,
                    ..merged.clone()
                })
                .await
        ),
        "not_found"
    );
    let changed = WatchEntry {
        quantity: 7,
        in_plan: false,
        ..merged
    };
    assert_eq!(
        app.engine.update_entry(changed.clone()).await.unwrap(),
        changed
    );
    app.engine.remove_entry(first.id).await.unwrap();
    assert_eq!(code(app.engine.remove_entry(first.id).await), "not_found");
}

#[tokio::test(start_paused = true)]
async fn a_disabled_market_disappears_and_the_choice_survives() {
    let dir = tempfile::tempdir().unwrap();
    let good = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let mut far = fake("far", &[(REDLINE, 1_000)]);
    far.info.usable_in_germany = Some(false);
    let far = Arc::new(far);
    let app = running(dir.path(), &[&good, &far]);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    assert_eq!(
        (app.health("far").await, far.calls().len()),
        (MarketHealth::Disabled, 0)
    );
    assert_eq!(app.sellers(REDLINE).await, [("good".into(), 2_000)]);

    app.engine.set_market_enabled("far", true).await.unwrap();
    app.settle().await;
    assert_eq!(app.sellers(REDLINE).await[0], ("far".into(), 1_000));
    app.engine.set_market_enabled("good", false).await.unwrap();
    assert_eq!(app.sellers(REDLINE).await, [("far".into(), 1_000)]);
    let plan = app
        .engine
        .compute_plan(PlanOptions::default())
        .await
        .unwrap();
    assert_eq!(plan.steps[0].offer.market_id, "far");
    assert_eq!(
        code(app.engine.set_market_enabled("nix", true).await),
        "not_found"
    );
    app.stop().await;

    let app = open(dir.path(), &[&good, &far]);
    assert_eq!(
        (app.health("good").await, app.market("far").await.enabled),
        (MarketHealth::Disabled, true)
    );
}

#[tokio::test(start_paused = true)]
async fn one_key_opens_all_markets_that_share_it_and_never_leaks() {
    let dir = tempfile::tempdir().unwrap();
    let keyed = |id: &str, price| {
        let mut market = fake(id, &[(REDLINE, price)]);
        market.info.access = MarketAccess::RequiresKey;
        market.key_id = "shared".into();
        market
    };
    let (first, second) = (
        Arc::new(keyed("first", 1_900)),
        Arc::new(keyed("second", 1_800)),
    );
    let open_market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let leak = MarketError::Http(HttpError::Network(format!(
        "Anfrage mit {KEY} fehlgeschlagen"
    )));
    first.answer(Err(leak));
    second.answer(Err(MarketError::Http(HttpError::Denied(401))));
    let vault = Arc::new(Vault::default());
    let mut app = open_at(
        config(dir.path(), &[&first, &second, &open_market]),
        vault.clone(),
        START,
    )
    .unwrap();
    app.run();
    app.engine.refresh_prices().await.unwrap();
    app.advance(900).await;
    assert_eq!(
        (first.calls().len(), app.health("first").await),
        (0, MarketHealth::MissingKey)
    );

    for bad in ["", "  ", "zwei wörter", "zeile\numbruch", &"x".repeat(513)] {
        assert_eq!(
            code(app.engine.set_market_key("first", Some(bad.into())).await),
            "invalid_input"
        );
    }
    assert_eq!(
        code(app.engine.set_market_key("good", Some(KEY.into())).await),
        "invalid_input"
    );
    app.engine
        .set_market_key("first", Some(format!(" {KEY}\n")))
        .await
        .unwrap();
    app.settle().await;
    assert_eq!(vault.get("shared").unwrap().as_deref(), Some(KEY));
    assert_eq!(first.calls()[0].key.as_deref(), Some(KEY));
    assert_eq!(
        app.market("first").await.error.as_deref(),
        Some("Keine Verbindung: Anfrage mit … fehlgeschlagen, neuer Versuch in 5 Min.")
    );
    let refused = app.market("second").await;
    assert!(refused.has_key);
    assert_eq!(
        (refused.health, refused.error.as_deref()),
        (MarketHealth::Failed, Some("Schlüssel wurde abgelehnt"))
    );

    app.advance(400).await;
    assert_eq!(app.sellers(REDLINE).await.len(), 3);
    assert!(!format!("{:?}", app.drain()).contains(KEY));
    app.engine.save_all().await;
    for file in std::fs::read_dir(dir.path()).unwrap() {
        let bytes = std::fs::read(file.unwrap().path()).unwrap();
        assert!(!bytes.windows(KEY.len()).any(|part| part == KEY.as_bytes()));
    }

    app.engine.set_market_key("second", None).await.unwrap();
    assert_eq!(vault.get("shared").unwrap(), None);
    assert_eq!(app.sellers(REDLINE).await, [("good".into(), 2_000)]);
    assert_eq!(app.health("first").await, MarketHealth::MissingKey);
}

#[tokio::test(start_paused = true)]
async fn a_new_key_ends_the_long_pause_after_a_refused_one() {
    let dir = tempfile::tempdir().unwrap();
    let mut market = fake("keyed", &[(REDLINE, 1_900)]);
    market.info.access = MarketAccess::RequiresKey;
    let market = Arc::new(market);
    (0..5).for_each(|_| market.answer(Err(MarketError::Http(HttpError::Denied(403)))));
    let app = running(dir.path(), &[&market]);
    app.engine
        .set_market_key("keyed", Some("alt".into()))
        .await
        .unwrap();
    app.advance(5_400).await;
    let calls = market.calls().len();
    assert!((4..=5).contains(&calls));
    market.answers.lock().unwrap().clear();
    app.engine
        .set_market_key("keyed", Some("neu".into()))
        .await
        .unwrap();
    let waiting = app.market("keyed").await;
    assert_eq!(waiting.health, MarketHealth::Failed);
    let error = waiting.error.unwrap();
    assert!(error.starts_with("Neuer Schlüssel noch nicht geprüft, neuer Versuch"));
    let next: Value = app
        .engine
        .db
        .call(|connection| Ok(crate::db::get(connection, "next:keyed")?.unwrap()))
        .await
        .unwrap();
    assert!(next.to_string().contains("Neuer Schlüssel"));
    app.settle().await;
    assert_eq!(market.calls().len(), calls + 1);
    assert_eq!(app.health("keyed").await, MarketHealth::Ok);
}

#[tokio::test(start_paused = true)]
async fn own_fees_change_the_result_and_stay_in_range() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_001)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let own = |change: fn(&mut FeeProfile)| {
        let mut fees = FeeProfile {
            source_url: Some("https://evil.example".into()),
            ..unknown_fees()
        };
        change(&mut fees);
        Some(fees)
    };
    let tier = |from_cents, bps| SellTier { from_cents, bps };
    let mut twice = own(|_| {}).unwrap();
    twice.sell_tiers = vec![tier(100, 1), tier(100, 2)];
    for wrong in [
        own(|fees| fees.sell_bps = 5_001),
        own(|fees| fees.payout_fixed_cents = -1),
        own(|fees| fees.payout_min_cents = i64::MAX),
        Some(twice),
    ] {
        assert_eq!(
            code(app.engine.set_market_fees("good", wrong).await),
            "invalid_input"
        );
    }
    app.engine
        .set_market_fees("good", own(|fees| fees.sell_bps = 1_000))
        .await
        .unwrap();
    let status = app.market("good").await;
    assert!(status.fees_customized);
    assert_eq!(
        (status.fees.confidence, status.fees.source_url),
        (Confidence::User, None)
    );
    assert_eq!(
        app.engine.compare_item(REDLINE, 1).await.unwrap().sell[0].total_cents,
        1_800
    );
    app.engine.set_market_fees("good", None).await.unwrap();
    assert!(!app.market("good").await.fees_customized);
    assert_eq!(
        app.engine.compare_item(REDLINE, 1).await.unwrap().sell[0].total_cents,
        2_000
    );
}

#[tokio::test]
async fn settings_outside_of_the_range_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let app = open(dir.path(), &[]);
    for refresh_minutes in [0, 4, 61] {
        let settings = Settings {
            refresh_minutes,
            ..Settings::default()
        };
        assert_eq!(
            code(app.engine.update_settings(settings).await),
            "invalid_input"
        );
    }
    let nowhere = PlanOptions {
        max_markets: Some(0),
        ..PlanOptions::default()
    };
    assert_eq!(
        code(app.engine.compute_plan(nowhere).await),
        "invalid_input"
    );
    let settings = Settings {
        refresh_minutes: 60,
        onboarding_done: true,
        ..Settings::default()
    };
    app.engine.update_settings(settings.clone()).await.unwrap();
    drop(app);
    assert_eq!(
        open(dir.path(), &[])
            .engine
            .get_state()
            .await
            .unwrap()
            .settings,
        settings
    );
}

#[tokio::test]
async fn only_links_to_known_pages_pass() {
    let dir = tempfile::tempdir().unwrap();
    let mut market = fake("skinport", &[]);
    market.info.homepage = "https://skinport.com".into();
    market.info.key_url = Some("https://keys.example/account".into());
    market.fees.source_url = Some("https://docs.example/fees".into());
    let app = open(dir.path(), &[&Arc::new(market)]);
    for good in [
        "https://skinport.com/item/ak-47",
        "HTTPS://SKINPORT.COM/item?a=1#b",
        "https://skinport.com:443/",
        "https://keys.example/",
        "https://docs.example/fees",
        "https://steamcommunity.com/id/x",
        "https://github.com/Leon-Achteresch/skinwatch",
        "https://github.com/Leon-Achteresch/skinwatch/issues/new?title=a%20b",
    ] {
        assert!(app.engine.check_url(good).is_ok(), "{good}");
    }
    for bad in [
        "https://skinport.com.evil.example/",
        "https://evil.example/skinport.com",
        "https://evilskinport.com/",
        "https://sub.skinport.com/",
        "https://user:pass@skinport.com/",
        "https://skinport.com@evil.example/",
        "https://skinport.com:8443/",
        "https://skinport.com./",
        "http://skinport.com/",
        "//skinport.com/",
        "javascript:alert(1)//skinport.com",
        "file:///etc/passwd",
        "steam://run/730",
        "steam://skinport.com/",
        "steam://run/730//+csgo_econ_action_preview%2000FF19",
        "https://skinpоrt.com/",
        "https://ſkinport.com.evil.example/",
        "https://skinport.com%2eevil.example/",
        "https://github.com/",
        "https://github.com/Leon-Achteresch/skinwatch-evil",
        "https://github.com/Leon-Achteresch/skinwatch/../evil",
        "https://github.com/Leon-Achteresch/skinwatch/%2e%2e/evil",
        "https://user@github.com/Leon-Achteresch/skinwatch",
        "https://github.com:8443/Leon-Achteresch/skinwatch",
        "https://github.com.evil.example/Leon-Achteresch/skinwatch",
        "http://github.com/Leon-Achteresch/skinwatch",
        "",
        "skinport.com",
    ] {
        assert_eq!(code(app.engine.check_url(bad)), "invalid_input", "{bad}");
    }
    let viewer = "https://skinport.com/3d?link=steam%3A%2F%2Frun%2F730%2F%2F%2Bcsgo_econ_action_preview%252000FF19";
    assert_eq!(app.engine.check_url(viewer).unwrap().as_str(), viewer);
    assert_eq!(
        app.engine
            .check_url(" https://skinport.com\\@evil.example")
            .unwrap()
            .host_str(),
        Some("skinport.com")
    );
}

#[tokio::test(start_paused = true)]
async fn the_inventory_belongs_to_the_account_and_counts_marketable_items() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_001), (ASIIMOV, 9_001)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    app.stop().await;
    let app = open(dir.path(), &[&market]);
    assert_eq!(code(app.engine.refresh_inventory().await), "not_found");
    assert_eq!(
        code(app.engine.import_inventory("{}", false).await),
        "not_found"
    );
    assert_eq!(code(app.engine.inventory_page_url()), "not_found");

    app.engine
        .set_account(account("76561190000000001"))
        .await
        .unwrap();
    assert_eq!(
        app.engine.inventory_page_url().unwrap().host_str(),
        Some("steamcommunity.com")
    );
    let items = vec![
        owned("1", REDLINE, 3, true),
        owned("2", ASIIMOV, 1, false),
        owned("3", "Unbekannt", 1, true),
    ];
    let items = OwnedItems {
        items,
        hidden_count: 2,
    };
    app.engine
        .store_inventory("76561190000000001".into(), items.clone())
        .await
        .unwrap();
    let inventory = app.engine.get_inventory().await.unwrap();
    assert_eq!(
        (
            inventory.total_best_cents,
            inventory.hidden_count,
            inventory.fetched_at.is_some()
        ),
        (6_000, 2, true)
    );
    let best = inventory.items.iter();
    let best: Vec<_> = best
        .map(|item| (item.best_sell_cents, item.patient_sell_cents))
        .collect();
    assert_eq!(best, [(Some(2_000), None), (None, None), (None, None)]);
    assert_eq!(inventory.items[0].paint_seed, Some(661));
    assert!(inventory.items[0].item.image_url.is_some());
    assert_eq!(app.engine.refresh_inventory().await.unwrap(), inventory);
    assert_eq!(
        code(app.engine.import_inventory("<html>", false).await),
        "invalid_inventory"
    );
    let mut with_lock = items.clone();
    with_lock.items[1].tradable_after = Some(app.engine.now() + 60_000);
    app.engine
        .store_inventory("76561190000000001".into(), with_lock)
        .await
        .unwrap();
    let empty = r#"{"success":1,"total_inventory_count":4}"#;
    let kept = app.engine.import_inventory(empty, false).await.unwrap();
    assert_eq!((kept.items.len(), kept.hidden_count), (1, 3));
    assert_eq!(kept.items[0].asset_id, "2");
    let whole = app.engine.import_inventory(empty, true).await.unwrap();
    assert_eq!((whole.items.len(), whole.hidden_count), (0, 4));
    app.engine
        .store_inventory("76561190000000001".into(), items.clone())
        .await
        .unwrap();
    drop(app);

    let app = open(dir.path(), &[&market]);
    assert_eq!(app.engine.get_inventory().await.unwrap().items.len(), 3);
    app.engine
        .set_account(account("76561190000000002"))
        .await
        .unwrap();
    assert!(app.engine.get_inventory().await.unwrap().items.is_empty());
    let late = app
        .engine
        .store_inventory("76561190000000001".into(), items)
        .await;
    assert_eq!(code(late), "not_found");
    app.engine.steam_logout().await.unwrap();
    assert_eq!(app.engine.get_state().await.unwrap().account, None);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn everything_can_be_called_at_the_same_time() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let tasks = (0..40u32).map(|index| {
        let engine = app.engine.clone();
        tokio::spawn(async move {
            let side = if index % 2 == 0 {
                Side::Sell
            } else {
                Side::Buy
            };
            let entry = NewWatchEntry {
                side,
                name: REDLINE.into(),
                quantity: 1,
                target_cents: Some(2_000),
            };
            engine.add_entry(entry).await.unwrap();
            engine.set_market_enabled("good", true).await.unwrap();
            engine.refresh_prices().await.unwrap();
            engine.open_item(ASIIMOV).await.unwrap();
            engine.compare_item(ASIIMOV, 1).await.unwrap();
            engine
                .compute_plan(PlanOptions {
                    max_markets: Some(1 + index % 3),
                    ..PlanOptions::default()
                })
                .await
                .unwrap();
            engine.list_alerts().await.unwrap();
            engine.mark_alerts_seen().await.unwrap();
        })
    });
    for task in tasks.collect::<Vec<_>>() {
        tokio::time::timeout(Duration::from_secs(20), task)
            .await
            .unwrap()
            .unwrap();
    }
    let entries = app.engine.list_entries().await.unwrap();
    assert_eq!(
        entries
            .iter()
            .map(|entry| entry.quantity)
            .collect::<Vec<_>>(),
        [20, 20]
    );
    assert_eq!(market.calls().len(), 1);
    let plan = app
        .engine
        .compute_plan(PlanOptions::default())
        .await
        .unwrap();
    assert_eq!(
        app.engine
            .compute_plan(PlanOptions::default())
            .await
            .unwrap(),
        plan
    );
}

#[tokio::test(start_paused = true)]
async fn dispatch_knows_every_command_of_the_interface() {
    let dir = tempfile::tempdir().unwrap();
    let mut market = fake("good", &[(REDLINE, 2_000)]);
    market.info.access = MarketAccess::OptionalKey;
    let app = running(dir.path(), &[&Arc::new(market)]);
    app.settle().await;
    let options = json!({ "maxMarkets": 2, "instantOnly": false, "confirmedFeesOnly": false });
    let new = json!({ "side": "buy", "name": REDLINE, "quantity": 1, "targetCents": null });
    let entry = app
        .engine
        .dispatch("add_entry", json!({ "entry": new }))
        .await
        .unwrap();
    assert_eq!(entry["item"]["name"], REDLINE);
    let id = entry["id"].clone();
    let settings = app.engine.dispatch("get_state", Value::Null).await.unwrap()["settings"].clone();
    let calls = [
        ("get_state", Value::Null, None),
        ("refresh_prices", json!({}), None),
        ("search_items", json!({ "query": "ak", "limit": 30 }), None),
        ("search_skins", json!({ "query": "ak", "limit": 30 }), None),
        ("get_skin", json!({ "name": REDLINE }), None),
        ("get_skin", json!({ "name": "x" }), Some("not_found")),
        (
            "worn_skins",
            json!({ "skins": [{ "weapon": "AK-47", "paint": 282, "wear": 0.2 }] }),
            None,
        ),
        ("open_item", json!({ "name": REDLINE }), None),
        ("compare_item", json!({ "name": REDLINE }), None),
        (
            "compare_item",
            json!({ "name": REDLINE, "quantity": 10 }),
            None,
        ),
        (
            "compare_item",
            json!({ "name": REDLINE, "quantity": -1 }),
            Some("invalid_input"),
        ),
        ("item_history", json!({ "name": REDLINE, "days": 30 }), None),
        ("list_entries", Value::Null, None),
        ("add_entry", json!({ "entry": new }), None),
        ("update_entry", json!({ "entry": entry }), None),
        ("compute_plan", json!({ "options": options }), None),
        ("remove_entry", json!({ "id": id }), None),
        ("list_loadouts", Value::Null, None),
        (
            "save_loadout",
            json!({ "loadout": { "id": null, "name": "Leer", "budgetCents": null, "slots": [] } }),
            Some("invalid_input"),
        ),
        (
            "build_loadout",
            json!({ "wish": { "name": "Rot", "skins": [{ "name": "Unbekannt" }] } }),
            Some("invalid_input"),
        ),
        ("remove_loadout", json!({ "id": 7 }), Some("not_found")),
        (
            "loadout_options",
            json!({ "group": "midTier", "weapon": "MP9" }),
            None,
        ),
        ("get_inventory", Value::Null, None),
        ("refresh_inventory", Value::Null, Some("not_found")),
        (
            "import_inventory",
            json!({ "json": "{}" }),
            Some("not_found"),
        ),
        (
            "steam_begin_login",
            json!({ "returnUrl": "https://a.example/steam/return" }),
            None,
        ),
        (
            "steam_await_login",
            json!({ "id": "unbekannt" }),
            Some("login_cancelled"),
        ),
        ("steam_cancel_login", Value::Null, None),
        (
            "steam_set_profile",
            json!({ "input": "" }),
            Some("invalid_profile"),
        ),
        ("steam_logout", Value::Null, None),
        (
            "set_market_enabled",
            json!({ "id": "good", "enabled": true }),
            None,
        ),
        ("set_market_key", json!({ "id": "good", "key": null }), None),
        (
            "set_market_fees",
            json!({ "id": "good", "fees": null }),
            None,
        ),
        ("update_settings", json!({ "settings": settings }), None),
        ("list_alerts", Value::Null, None),
        ("mark_alerts_seen", Value::Null, None),
        (
            "check_url",
            json!({ "url": "https://steamcommunity.com/id/x" }),
            None,
        ),
        ("inventory_page_url", Value::Null, Some("not_found")),
        ("get_widget", Value::Null, None),
        ("price_demand", Value::Null, None),
        ("import_account", json!({ "data": {} }), None),
        ("skin_insights", json!({ "names": [REDLINE] }), None),
        ("list_bargains", Value::Null, None),
        ("list_notices", Value::Null, None),
        ("get_profile", Value::Null, None),
        (
            "save_profile",
            json!({ "profile": { "name": " Mia ", "picture": "initials", "photo": null, "favorite": null } }),
            None,
        ),
        ("earn_badges", json!({ "ids": ["goal"] }), None),
        ("export_account", Value::Null, None),
        ("get_depot", Value::Null, None),
        (
            "set_purchase",
            json!({ "assetId": "1", "purchase": null }),
            Some("not_found"),
        ),
        (
            "settle_purchase",
            json!({ "id": 1, "soldCents": 100 }),
            Some("not_found"),
        ),
        ("swap_options", Value::Null, None),
        (
            "check_contract",
            json!({ "picks": [] }),
            Some("invalid_input"),
        ),
        ("build_plan", json!({ "name": REDLINE }), None),
        ("list_trade_ups", Value::Null, None),
        (
            "save_trade_up",
            json!({ "tradeUp": { "id": null, "name": "Leer", "note": null, "picks": [] } }),
            Some("invalid_input"),
        ),
        ("remove_trade_up", json!({ "id": 7 }), Some("not_found")),
        ("find_trade_ups", json!({ "maxCostCents": null }), None),
        ("case_values", Value::Null, None),
        ("list_cases", json!({ "prices": "steam" }), None),
        (
            "float_offers",
            json!({ "query": { "name": "Fremd", "order": "lowestFloat", "minFloat": null, "maxFloat": null, "paintSeed": null, "maxPriceCents": null } }),
            Some("invalid_input"),
        ),
        (
            "float_sales",
            json!({ "name": "Fremd" }),
            Some("invalid_input"),
        ),
        (
            "specimen",
            json!({ "query": { "name": REDLINE, "floatValue": null, "paintSeed": null, "stickers": [], "askSales": false } }),
            None,
        ),
        ("list_looks", Value::Null, None),
        (
            "save_look",
            json!({ "look": { "id": null, "name": "Leer", "note": null, "author": null, "skins": [] } }),
            Some("invalid_input"),
        ),
        (
            "answer_look",
            json!({ "answer": { "id": 99, "updatedAt": 1, "liked": true, "comment": null, "pieces": [] } }),
            Some("not_found"),
        ),
        ("remove_look", json!({ "id": 99 }), Some("not_found")),
        (
            "save_look_picture",
            json!({ "id": 99, "version": 1, "weapon": REDLINE, "picture": "data:image/jpeg;base64,/9j/4AAQ" }),
            Some("not_found"),
        ),
        ("list_matches", Value::Null, None),
        (
            "save_match",
            json!({ "match": { "report": super::matches::sample(), "replay": null, "playedAt": null, "reference": false, "title": null } }),
            None,
        ),
        ("get_match", json!({ "id": "5a3b1e00" }), None),
        ("get_replay", json!({ "id": "5a3b1e00" }), Some("not_found")),
        (
            "set_match_player",
            json!({ "id": "5a3b1e00", "player": 0 }),
            None,
        ),
        ("get_training", json!({ "map": null }), None),
        (
            "save_match_review",
            json!({ "id": "5a3b1e00", "review": { "summary": "Gut", "notes": [], "drills": [], "author": null, "at": 0 } }),
            None,
        ),
        ("study_map", json!({ "map": "de_mirage" }), None),
        ("pro_values", Value::Null, None),
        ("match_knowledge", Value::Null, None),
        ("remove_match", json!({ "id": "5a3b1e00" }), None),
        ("look_picture", json!({ "id": 99, "weapon": REDLINE }), None),
        (
            "match_skins",
            json!({ "wish": { "group": "gloves", "weapon": null, "maxCents": null, "limit": 5 } }),
            Some("invalid_input"),
        ),
        (
            "one_site_deals",
            json!({ "buy": [{ "name": REDLINE, "quantity": 1 }], "sell": [], "instantOnly": false }),
            None,
        ),
        (
            "set_market_registered",
            json!({ "id": "good", "registered": true }),
            None,
        ),
    ];
    let names: BTreeSet<_> = calls.iter().map(|(name, ..)| *name).collect();
    assert_eq!(names, COMMANDS.iter().copied().collect());
    for (name, args, expected) in calls {
        let result = app.engine.dispatch(name, args).await;
        assert_eq!(
            result.as_ref().err().map(|error| error.code),
            expected,
            "{name}: {result:?}"
        );
    }

    let desktop = [
        "steam_login",
        "open_url",
        "open_inventory_page",
        "load_own_inventory",
        "load_steam_matches",
        "show_main_window",
        "set_theme",
    ];
    for name in desktop.into_iter().chain(["quatsch"]) {
        assert_eq!(
            code(app.engine.dispatch(name, Value::Null).await),
            "unsupported"
        );
    }
    let wrong = app
        .engine
        .dispatch("set_market_key", json!({ "id": "good", "schluessel": KEY }))
        .await
        .unwrap_err();
    assert_eq!(wrong.code, "invalid_input");
    assert!(!wrong.message.contains(KEY));
    assert_eq!(
        code(
            app.engine
                .dispatch("search_items", json!({ "query": 5, "limit": -1 }))
                .await
        ),
        "invalid_input"
    );

    let interface = include_str!("../../../../src/lib/api.ts");
    let answered_outside = [
        "match_loading",
        "start_match_loading",
        "stop_match_loading",
        "get_account",
        "remove_device",
        "sign_out_others",
        "change_password",
        "change_email",
        "create_recovery_code",
        "delete_account",
        "create_ai_key",
        "get_legal",
        "save_legal",
        "open_page",
        "push_key",
        "push_subscribe",
        "push_unsubscribe",
        "push_test",
        "viewer_link",
        "update_status",
        "update_check",
        "update_restart",
    ];
    let declared: BTreeSet<_> = interface
        .lines()
        .filter_map(|line| line.trim().split_once(": { args:").map(|(name, _)| name))
        .filter(|name| !answered_outside.contains(name))
        .filter(|name| !name.starts_with("connection_") && !name.starts_with("service_"))
        .collect();
    let asked_by_shells = [
        "steam_begin_login",
        "steam_await_login",
        "check_url",
        "inventory_page_url",
        "get_widget",
        "price_demand",
        "import_account",
        "build_loadout",
        "case_values",
    ];
    let asked_by_the_page = COMMANDS
        .iter()
        .copied()
        .filter(|name| !asked_by_shells.contains(name));
    assert_eq!(declared, asked_by_the_page.chain(desktop).collect());
    for event in [
        EngineEvent::PricesUpdated,
        EngineEvent::InventoryUpdated,
        EngineEvent::EntriesUpdated,
        EngineEvent::LoadoutsUpdated,
        EngineEvent::ProfileUpdated,
        EngineEvent::TradeUpsUpdated,
        EngineEvent::LooksUpdated,
        EngineEvent::MatchesUpdated,
    ] {
        assert!(interface.contains(&format!("'{}': null", event.name().unwrap())));
        assert_eq!(event.payload(), Value::Null);
    }
    let state = EngineEvent::StateChanged(app.engine.get_state().await.unwrap());
    assert_eq!(
        (state.name(), state.payload()["unseenAlerts"].clone()),
        (Some("state-changed"), json!(0))
    );
}
