use serde_json::json;
use skinwatch_core::types::{AlertEvent, AlertKind, Settings};

use super::*;

fn alerts(app: &mut App) -> Vec<AlertEvent> {
    let alert = |event| match event {
        EngineEvent::Alert(alert) => Some(alert),
        _ => None,
    };
    app.drain().into_iter().filter_map(alert).collect()
}

async fn next_price(app: &App, market: &Fake, cents: i64) {
    market.set(&[(REDLINE, cents)]);
    app.advance(630).await;
}

#[tokio::test(start_paused = true)]
async fn an_alert_fires_once_per_crossing_and_survives_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 3_000)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    let entry = app.add(Side::Buy, REDLINE, Some(2_000)).await;
    next_price(&app, &market, 2_001).await;
    assert!(alerts(&mut app).is_empty());

    next_price(&app, &market, 2_000).await;
    let fired = alerts(&mut app);
    assert_eq!(fired.len(), 1);
    assert_eq!(
        (
            fired[0].entry_id,
            fired[0].total_cents,
            fired[0].target_cents
        ),
        (entry.id, 2_000, 2_000)
    );
    assert_eq!(app.engine.list_alerts().await.unwrap(), fired);
    assert_eq!(app.engine.get_state().await.unwrap().unseen_alerts, 1);

    for cents in [1_900, 2_019, 1_950] {
        next_price(&app, &market, cents).await;
        assert!(alerts(&mut app).is_empty(), "{cents}");
    }
    app.stop().await;

    let mut app = open_at(
        config(dir.path(), &[&market]),
        Arc::default(),
        START + 5_000_000,
    )
    .unwrap();
    app.run();
    next_price(&app, &market, 1_900).await;
    assert!(alerts(&mut app).is_empty());
    assert_eq!(app.engine.get_state().await.unwrap().unseen_alerts, 1);
    next_price(&app, &market, 2_020).await;
    next_price(&app, &market, 1_999).await;
    assert_eq!(alerts(&mut app).len(), 1);

    app.engine.mark_alerts_seen().await.unwrap();
    assert_eq!(app.engine.get_state().await.unwrap().unseen_alerts, 0);
    assert!(
        app.engine
            .list_alerts()
            .await
            .unwrap()
            .iter()
            .all(|alert| alert.seen)
    );
}

#[tokio::test(start_paused = true)]
async fn a_new_target_arms_the_alert_again() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    let entry = app.add(Side::Sell, REDLINE, Some(1_500)).await;
    next_price(&app, &market, 2_000).await;
    assert_eq!(alerts(&mut app).len(), 1);
    next_price(&app, &market, 2_000).await;
    assert!(alerts(&mut app).is_empty());

    app.engine
        .update_entry(WatchEntry {
            target_cents: Some(1_600),
            ..entry
        })
        .await
        .unwrap();
    next_price(&app, &market, 2_000).await;
    let fired = alerts(&mut app);
    assert_eq!(
        (fired.len(), fired[0].target_cents, fired[0].total_cents),
        (1, 1_600, 1_999)
    );
}

#[tokio::test(start_paused = true)]
async fn switched_off_notifications_only_store_the_alert() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    app.engine
        .update_settings(Settings {
            notifications: false,
            ..Settings::default()
        })
        .await
        .unwrap();
    let entry = app.add(Side::Buy, REDLINE, Some(2_500)).await;
    let silent = app.add(Side::Sell, REDLINE, Some(1_000)).await;
    app.engine
        .update_entry(WatchEntry {
            alert_enabled: false,
            ..silent
        })
        .await
        .unwrap();
    next_price(&app, &market, 2_000).await;
    assert!(alerts(&mut app).is_empty());
    let stored = app.engine.list_alerts().await.unwrap();
    assert_eq!(
        stored
            .iter()
            .map(|alert| alert.entry_id)
            .collect::<Vec<_>>(),
        [entry.id]
    );
    assert_eq!(app.engine.get_state().await.unwrap().unseen_alerts, 1);

    app.engine.remove_entry(entry.id).await.unwrap();
    assert!(app.engine.list_alerts().await.unwrap().is_empty());
    assert_eq!(app.engine.get_state().await.unwrap().unseen_alerts, 0);
}

#[tokio::test(start_paused = true)]
async fn a_muted_goal_only_shows_up_in_the_history() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    for (muted, told) in [
        (vec![AlertKind::Goal], 0),
        (vec![AlertKind::Bargain, AlertKind::LocksOpen], 1),
    ] {
        let settings = Settings {
            muted,
            ..Settings::default()
        };
        app.engine.update_settings(settings).await.unwrap();
        let entry = app.add(Side::Buy, REDLINE, Some(2_500)).await;
        next_price(&app, &market, 2_000).await;
        assert_eq!(alerts(&mut app).len(), told);
        assert_eq!(app.engine.list_alerts().await.unwrap().len(), 1);
        assert_eq!(app.engine.get_state().await.unwrap().unseen_alerts, 1);
        app.engine.remove_entry(entry.id).await.unwrap();
    }
}

#[tokio::test(start_paused = true)]
async fn doubtful_offers_never_fire() {
    let dir = tempfile::tempdir().unwrap();
    let honest: Vec<_> = (0..3)
        .map(|index| Arc::new(fake(&format!("m{index}"), &[(REDLINE, 2_000)])))
        .collect();
    let bait = Arc::new(fake("bait", &[(REDLINE, 300)]));
    let mut swap = fake("swap", &[(REDLINE, 1_900)]);
    swap.info.trade_value = true;
    let mut trapped = fake("trapped", &[(REDLINE, 2_100)]);
    trapped.fees.payout_possible = false;
    let (swap, trapped) = (Arc::new(swap), Arc::new(trapped));
    let mut app = running(
        dir.path(),
        &[&honest[0], &honest[1], &honest[2], &bait, &swap, &trapped],
    );
    app.settle().await;
    app.add(Side::Buy, REDLINE, Some(1_950)).await;
    app.add(Side::Sell, REDLINE, Some(2_050)).await;
    app.advance(630).await;
    assert!(alerts(&mut app).is_empty());

    trapped.set(&[(REDLINE, 1_940)]);
    app.advance(630).await;
    let fired = alerts(&mut app);
    assert_eq!(
        fired
            .iter()
            .map(|alert| (alert.side, alert.market_name.as_str()))
            .collect::<Vec<_>>(),
        [(Side::Buy, "TRAPPED")]
    );
}

#[tokio::test(start_paused = true)]
async fn the_widget_shows_net_and_rows_and_stays_quiet_without_changes() {
    let dir = tempfile::tempdir().unwrap();
    let image = "https://community.akamai.steamstatic.com/economy/image/a";
    let catalog = json!({ "items": [{ "name": ASIIMOV, "imageUrl": image }], "phases": [] });
    std::fs::write(dir.path().join("catalog.json"), catalog.to_string()).unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    app.add(Side::Sell, REDLINE, Some(5_000)).await;
    app.add(Side::Buy, ASIIMOV, Some(9_500)).await;
    app.advance(10).await;
    let widgets = |app: &mut App| -> Vec<_> {
        let widget = |event| match event {
            EngineEvent::Widget(snapshot) => Some(snapshot),
            _ => None,
        };
        app.drain().into_iter().filter_map(widget).collect()
    };
    let shown = widgets(&mut app).pop().unwrap();
    assert_eq!((shown.version, shown.net_cents), (1, Some(-9_000)));
    assert_eq!(
        (shown.sell[0].total_cents, shown.sell[0].target_reached),
        (1_999, false)
    );
    assert_eq!(
        (shown.buy[0].market.as_str(), shown.buy[0].target_reached),
        ("GOOD", true)
    );
    assert_eq!(shown.buy[0].market_id, "good");
    assert_eq!(shown.buy[0].image_url.as_deref(), Some(image));
    assert_eq!(shown.sell[0].image_url, None);
    app.advance(1_300).await;
    assert!(widgets(&mut app).is_empty());
}
