use skinwatch_core::types::PriceWarning;
use wiremock::matchers::any;
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::*;

#[tokio::test(start_paused = true)]
async fn one_broken_market_never_affects_the_others() {
    let dir = tempfile::tempdir().unwrap();
    let good = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let bad = Arc::new(fake("bad", &[(REDLINE, 2_100)]));
    let panicking = Arc::new(Fake {
        panics: true,
        ..fake("panicking", &[])
    });
    let hanging = Arc::new(Fake {
        delay: Duration::from_secs(9_999),
        ..fake("hanging", &[])
    });
    bad.answer(Err(broken()));
    let app = running(dir.path(), &[&bad, &panicking, &good, &hanging]);

    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(app.health("good").await, MarketHealth::Ok);
    assert_eq!(app.health("hanging").await, MarketHealth::Loading);
    assert_eq!(app.sellers(REDLINE).await, [("good".into(), 2_000)]);
    let failed = app.market("bad").await;
    assert_eq!(
        (failed.health, failed.error.as_deref()),
        (
            MarketHealth::Failed,
            Some("Server antwortet mit 500, neuer Versuch in 5 Min.")
        )
    );
    assert_eq!(app.health("panicking").await, MarketHealth::Failed);

    app.advance(400).await;
    assert_eq!(
        app.market("hanging").await.error.as_deref(),
        Some("Zeitüberschreitung, neuer Versuch in 4 Min.")
    );
    assert_eq!(
        app.sellers(REDLINE).await,
        [("good".into(), 2_000), ("bad".into(), 2_100)]
    );

    bad.answer(Err(broken()));
    app.advance(600).await;
    let stale = app.market("bad").await;
    assert_eq!((stale.health, stale.item_count), (MarketHealth::Stale, 1));
    let offers = app.engine.compare_item(REDLINE, 1).await.unwrap().buy;
    let old = offers
        .iter()
        .find(|offer| offer.market_id == "bad")
        .unwrap();
    assert!(old.warnings.contains(&PriceWarning::Stale));
    assert_eq!(Some(old.fetched_at), stale.updated_at);
}

#[tokio::test(start_paused = true)]
async fn prices_are_stale_only_after_their_own_rhythm_is_overdue() {
    let dir = tempfile::tempdir().unwrap();
    let quick = Arc::new(fake("quick", &[(REDLINE, 2_000)]));
    let slow = Arc::new(Fake {
        interval: Duration::from_secs(6 * 3_600),
        ..fake("slow", &[(REDLINE, 2_100)])
    });
    let app = running(dir.path(), &[&quick, &slow]);
    app.settle().await;
    app.stop().await;
    for (hours, expected) in [
        (1, vec![]),
        (2, vec!["quick"]),
        (6, vec!["quick"]),
        (8, vec!["quick", "slow"]),
    ] {
        let start = START + hours * 3_600_000;
        let app = open_at(config(dir.path(), &[&quick, &slow]), Arc::default(), start).unwrap();
        let offers = app.engine.compare_item(REDLINE, 1).await.unwrap().buy;
        let stale = offers
            .iter()
            .filter(|offer| offer.warnings.contains(&PriceWarning::Stale));
        let mut stale: Vec<_> = stale.map(|offer| offer.market_id.as_str()).collect();
        stale.sort_unstable();
        assert_eq!(stale, expected, "{hours}");
        assert!(offers.iter().all(|offer| offer.fetched_at < START + 60_000));
        assert_eq!(app.health("slow").await == MarketHealth::Stale, hours == 8);
    }
}

#[tokio::test(start_paused = true)]
async fn errors_double_the_pause_up_to_an_hour_even_for_manual_refreshes() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("bad", &[(REDLINE, 2_000)]));
    (0..7).for_each(|_| market.answer(Err(broken())));
    let app = running(dir.path(), &[&market]);
    for _ in 0..400 {
        app.engine.refresh_prices().await.unwrap();
        app.advance(60).await;
    }
    let calls = market.call_seconds();
    let pauses: Vec<_> = calls.windows(2).map(|pair| pair[1] - pair[0]).collect();
    for (pause, least) in pauses
        .iter()
        .zip([300, 600, 1_200, 2_400, 3_600, 3_600, 3_600, 300, 300])
    {
        assert!((least..=least + 75).contains(pause), "{pauses:?}");
    }
}

#[tokio::test(start_paused = true)]
async fn retry_after_is_respected_also_after_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("limited", &[(REDLINE, 2_000)]));
    let wait = Some(Duration::from_secs(7_200));
    market.answer(Err(MarketError::Http(HttpError::RateLimited {
        retry_after: wait,
    })));
    let app = running(dir.path(), &[&market]);
    app.advance(3_600).await;
    app.engine.refresh_prices().await.unwrap();
    app.settle().await;
    assert_eq!(market.calls().len(), 1);
    app.stop().await;

    let app = open_at(
        config(dir.path(), &[&market]),
        Arc::default(),
        START + 3_700_000,
    )
    .unwrap();
    app.run();
    app.engine.refresh_prices().await.unwrap();
    app.advance(3_400).await;
    assert_eq!(market.calls().len(), 1);
    app.advance(200).await;
    assert_eq!(market.calls().len(), 2);
    assert_eq!(app.health("limited").await, MarketHealth::Ok);
}

#[tokio::test(start_paused = true)]
async fn offline_times_do_not_lock_a_market_for_an_hour() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    (0..20).for_each(|_| market.answer(Err(offline())));
    let app = running(dir.path(), &[&market]);
    app.advance(6_800).await;
    assert_eq!(app.health("good").await, MarketHealth::Ok);
}

#[tokio::test(start_paused = true)]
async fn refreshes_follow_the_setting_and_never_the_impatient_user() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let app = running(dir.path(), &[&market]);
    for _ in 0..10 {
        app.engine.refresh_prices().await.unwrap();
        app.advance(20).await;
    }
    assert_eq!(market.calls().len(), 1);
    app.advance(420).await;
    assert_eq!(market.calls().len(), 2);
    app.advance(310).await;
    assert_eq!(market.calls().len(), 2);
    app.engine.refresh_prices().await.unwrap();
    app.settle().await;
    assert_eq!(market.calls().len(), 3);
}

#[tokio::test(start_paused = true)]
async fn at_most_six_markets_are_asked_at_once_and_events_are_bundled() {
    let dir = tempfile::tempdir().unwrap();
    let markets: Vec<_> = (0..14)
        .map(|index| {
            Arc::new(Fake {
                delay: Duration::from_millis(400),
                ..fake(&format!("m{index}"), &[(REDLINE, 2_000 + index)])
            })
        })
        .collect();
    let mut app = running(dir.path(), &markets.iter().collect::<Vec<_>>());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(
        markets
            .iter()
            .filter(|market| !market.calls().is_empty())
            .count(),
        6
    );
    app.advance(10).await;
    assert!(markets.iter().all(|market| market.calls().len() == 1));
    let events = app.drain();
    let updates = events
        .iter()
        .filter(|event| **event == EngineEvent::PricesUpdated)
        .count();
    assert!((1..=4).contains(&updates), "{updates}");
    let states: Vec<_> = events
        .iter()
        .filter_map(|event| match event {
            EngineEvent::StateChanged(state) => Some(state.refreshing),
            _ => None,
        })
        .collect();
    assert_eq!((states.first(), states.last()), (Some(&true), Some(&false)));
    assert!(states.len() <= 6, "{states:?}");
}

#[tokio::test(start_paused = true)]
async fn a_market_for_wanted_names_gets_entries_and_the_open_item_and_keeps_the_rest() {
    let dir = tempfile::tempdir().unwrap();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let picky = Arc::new(Fake {
        coverage: Coverage::WantedOnly { max_items: 1 },
        ..fake("picky", &[(REDLINE, 1_900), (ASIIMOV, 8_900)])
    });
    let app = running(dir.path(), &[&bulk, &picky]);
    app.settle().await;
    assert!(picky.calls().is_empty());
    app.add(Side::Buy, REDLINE, None).await;
    app.settle().await;
    assert_eq!(picky.calls()[0].wanted, [REDLINE]);

    assert_eq!(app.open(ASIIMOV).await, [("bulk".into(), 9_000)]);
    app.advance(330).await;
    assert_eq!(picky.calls()[1].wanted, [ASIIMOV]);
    assert_eq!(app.sellers(ASIIMOV).await[0], ("picky".into(), 8_900));
    assert_eq!(app.sellers(REDLINE).await[0], ("picky".into(), 1_900));

    picky.set(&[(ASIIMOV, 8_800)]);
    app.advance(1_300).await;
    assert_eq!(app.sellers(REDLINE).await, [("bulk".into(), 2_000)]);
    assert_eq!(app.health("picky").await, MarketHealth::Ok);
}

#[tokio::test(start_paused = true)]
async fn an_opened_item_is_asked_at_once_but_never_more_than_the_limit_per_interval() {
    let dir = tempfile::tempdir().unwrap();
    let names: Vec<_> = (0..6).map(|index| format!("Kiste {index}")).collect();
    let prices: Vec<_> = names.iter().map(|name| (name.as_str(), 2_000)).collect();
    let bulk = Arc::new(fake("bulk", &prices));
    let picky = Arc::new(Fake {
        coverage: Coverage::WantedOnly { max_items: 4 },
        interval: Duration::from_secs(6 * 3_600),
        ..fake("picky", &prices[..1])
    });
    picky.answer(Err(broken()));
    let app = running(dir.path(), &[&bulk, &picky]);
    app.settle().await;
    app.open(&names[0]).await;
    app.advance(330).await;
    assert_eq!(picky.calls().len(), 2);
    picky.calls.lock().unwrap().clear();
    picky.calls.lock().unwrap().push(Call {
        at: Duration::ZERO,
        wanted: vec![names[0].clone()],
        key: None,
    });
    for name in &names {
        app.open(name).await;
        app.advance(20).await;
    }
    let asked = |market: &Fake| {
        market
            .calls()
            .into_iter()
            .flat_map(|call| call.wanted)
            .collect::<Vec<_>>()
    };
    assert_eq!(asked(&picky), names[..4]);
    app.stop().await;

    let app = open_at(
        config(dir.path(), &[&bulk, &picky]),
        Arc::default(),
        START + 600_000,
    )
    .unwrap();
    app.run();
    app.open(&names[1]).await;
    app.advance(6 * 3_600 - 700).await;
    assert_eq!(asked(&picky).len(), 4);
    app.advance(700).await;
    assert_eq!(asked(&picky)[4..], names[1..2]);
}

#[tokio::test(start_paused = true)]
async fn user_only_markets_are_never_asked_by_the_background_loop() {
    let dir = tempfile::tempdir().unwrap();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let steam = Arc::new(Fake {
        coverage: Coverage::WantedOnly { max_items: 5 },
        trigger: Trigger::UserOnly,
        interval: Duration::from_secs(900),
        ..fake("steam", &[(REDLINE, 2_500), (ASIIMOV, 9_900)])
    });
    let app = running(dir.path(), &[&bulk, &steam]);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    app.advance(7_200).await;
    assert!(steam.calls().is_empty());
    assert_eq!(app.health("steam").await, MarketHealth::Ok);

    for name in [REDLINE, ASIIMOV] {
        app.sellers(name).await;
        app.settle().await;
    }
    assert!(steam.calls().is_empty());
    app.open(ASIIMOV).await;
    app.settle().await;
    assert_eq!(steam.calls()[0].wanted, [ASIIMOV]);
    for _ in 0..200 {
        app.open(ASIIMOV).await;
        app.advance(5).await;
    }
    let asked = steam.calls().len();
    assert!(asked <= 2, "{:?}", steam.calls());

    app.engine.refresh_prices().await.unwrap();
    app.settle().await;
    app.advance(5).await;
    assert_eq!(steam.calls().len(), asked + 1);
    assert!(steam.calls()[asked].wanted.contains(&REDLINE.to_owned()));
    app.engine.refresh_prices().await.unwrap();
    app.advance(5).await;
    assert_eq!(steam.calls().len(), asked + 1);
    app.advance(3 * 3_600).await;
    assert_eq!(steam.calls().len(), asked + 1);
    assert_eq!(app.sellers(REDLINE).await.len(), 2);
}

#[tokio::test(start_paused = true)]
async fn an_open_item_that_reloads_after_an_update_is_not_a_user_action() {
    let dir = tempfile::tempdir().unwrap();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000)]));
    let steam = Arc::new(Fake {
        coverage: Coverage::WantedOnly { max_items: 5 },
        trigger: Trigger::UserOnly,
        interval: Duration::from_secs(60),
        ..fake("steam", &[(REDLINE, 2_500)])
    });
    let mut app = running(dir.path(), &[&bulk, &steam]);
    app.settle().await;
    app.advance(30).await;
    app.open(REDLINE).await;
    for _ in 0..7_200 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if app.drain().contains(&EngineEvent::PricesUpdated) {
            app.sellers(REDLINE).await;
        }
    }
    assert_eq!(steam.calls().len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_slow_item_market_blocks_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let bulk = Arc::new(fake("bulk", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let steam = Arc::new(Fake {
        coverage: Coverage::WantedOnly { max_items: 5 },
        trigger: Trigger::UserOnly,
        delay: Duration::from_secs(120),
        ..fake("steam", &[(REDLINE, 2_500), (ASIIMOV, 9_900)])
    });
    let app = running(dir.path(), &[&bulk, &steam]);
    tokio::time::sleep(Duration::from_secs(5)).await;
    app.add(Side::Buy, REDLINE, None).await;
    app.engine.refresh_prices().await.unwrap();
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert!(app.engine.get_state().await.unwrap().refreshing);
    assert_eq!(app.open(ASIIMOV).await, [("bulk".into(), 9_000)]);
    app.engine.compute_plan(Default::default()).await.unwrap();
    app.advance(260).await;
    assert_eq!(steam.calls().len(), 2);
    assert_eq!(steam.calls()[1].wanted, [ASIIMOV]);
    assert_eq!(app.sellers(ASIIMOV).await.len(), 2);
    assert_eq!(app.sellers(REDLINE).await.len(), 2);
}

#[tokio::test(start_paused = true)]
async fn phases_fall_back_to_the_plain_name_only_where_phases_are_merged() {
    let dir = tempfile::tempdir().unwrap();
    let plain = "★ Karambit | Doppler (Factory New)";
    let ruby = "★ Karambit | Doppler Ruby (Factory New)";
    let second = "★ Karambit | Doppler Phase 2 (Factory New)";
    let splits = Arc::new(fake("splits", &[(plain, 90_000), (ruby, 500_000)]));
    let merges = Arc::new(Fake {
        merges_phases: true,
        ..fake("merges", &[(plain, 91_000)])
    });
    let exact = Arc::new(fake("exact", &[(second, 120_000), (plain, 80_000)]));
    let app = running(dir.path(), &[&splits, &merges, &exact]);
    app.settle().await;

    let offers = app.engine.compare_item(second, 1).await.unwrap().buy;
    let found: Vec<_> = offers
        .iter()
        .map(|offer| {
            (
                offer.market_id.as_str(),
                offer.price_cents,
                offer.warnings.contains(&PriceWarning::AnyPhase),
            )
        })
        .collect();
    assert_eq!(found, [("merges", 91_000, true), ("exact", 120_000, false)]);
    assert!(offers[0].url.ends_with(&skinwatch_markets::encode(plain)));

    let bought = app.add(Side::Buy, second, Some(100_000)).await;
    app.add(Side::Sell, second, None).await;
    let plan = app.engine.compute_plan(Default::default()).await.unwrap();
    let phase_sale = plan
        .steps
        .iter()
        .find(|step| step.side == Side::Sell)
        .unwrap();
    assert_eq!(phase_sale.offer.market_id, "exact");
    assert!(plan.steps.iter().all(|step| step.side == Side::Sell));
    app.advance(630).await;
    assert!(app.engine.list_alerts().await.unwrap().is_empty());

    app.engine
        .update_entry(WatchEntry {
            target_cents: Some(125_000),
            ..bought
        })
        .await
        .unwrap();
    let plan = app.engine.compute_plan(Default::default()).await.unwrap();
    let purchase = plan
        .steps
        .iter()
        .find(|step| step.side == Side::Buy)
        .unwrap();
    assert_eq!(
        (
            purchase.offer.market_id.as_str(),
            purchase.offer.price_cents
        ),
        ("exact", 120_000)
    );
    app.advance(630).await;
    assert_eq!(
        app.engine.list_alerts().await.unwrap()[0].market_name,
        "EXACT"
    );
}

#[tokio::test(start_paused = true)]
async fn the_price_of_any_phase_never_reaches_the_target_of_a_phase() {
    let dir = tempfile::tempdir().unwrap();
    let plain = "★ Karambit | Doppler (Factory New)";
    let second = "★ Karambit | Doppler Phase 2 (Factory New)";
    let merges = Arc::new(Fake {
        merges_phases: true,
        ..fake("merges", &[(plain, 91_000)])
    });
    let exact = Arc::new(fake("exact", &[(second, 60_000)]));
    let app = running(dir.path(), &[&merges, &exact]);
    app.settle().await;
    app.add(Side::Sell, second, Some(80_000)).await;
    exact.set(&[(REDLINE, 2_000)]);
    app.advance(630).await;

    let comparison = app.engine.compare_item(second, 1).await.unwrap();
    assert_eq!(comparison.sell[0].market_id, "merges");
    assert!(app.engine.list_alerts().await.unwrap().is_empty());
    let widget = app.engine.widget_snapshot().await.unwrap();
    assert!(widget.sell.is_empty() && widget.net_cents.is_none());
}

#[tokio::test]
async fn rates_are_loaded_once_and_the_last_good_ones_live_for_three_days() {
    let server = MockServer::start().await;
    let body = r#"{"date":"2026-12-24","rates":{"USD":1.25,"CNY":7.5}}"#;
    let good = Mock::given(any()).respond_with(ResponseTemplate::new(200).set_body_string(body));
    let guard = good.expect(1).mount_as_scoped(&server).await;
    let dir = tempfile::tempdir().unwrap();
    let mut settings = config(dir.path(), &[]);
    settings.rates_url = server.uri();
    let (sender, _events) = unbounded_channel();
    let now = Arc::new(Mutex::new(START));
    let clock = now.clone();
    let engine = Engine::open_with_clock(
        settings,
        Arc::new(Vault::default()),
        sender,
        Box::new(move || *clock.lock().unwrap()),
    )
    .unwrap();

    let (first, second) = tokio::join!(engine.rates(), engine.rates());
    assert_eq!(
        (first.rate("USD"), second.rate("USD")),
        (Some(1.25), Some(1.25))
    );
    drop(guard);

    *now.lock().unwrap() = START + 2 * DAY;
    assert_eq!(engine.rates().await.rate("USD"), Some(1.25));
    *now.lock().unwrap() = START + 3 * DAY + 1;
    assert_eq!(engine.rates().await.rate("USD"), None);
}

#[tokio::test]
#[ignore = "echtes Netz"]
async fn live_engine() {
    let dir = tempfile::tempdir().unwrap();
    let (sender, mut events) = unbounded_channel();
    let engine = Engine::open(
        EngineConfig::new(dir.path().to_owned()),
        Arc::new(Vault::default()),
        sender,
    )
    .unwrap();
    let runner = engine.clone();
    let running = tokio::spawn(async move { runner.run().await });
    let started = Instant::now();
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let loaded = !engine.state().sales.sales.is_empty() && !engine.state().catalog.is_empty();
        if loaded && !engine.get_state().await.unwrap().refreshing
            || started.elapsed() > Duration::from_secs(120)
        {
            break;
        }
    }
    println!("fertig nach {:?}", started.elapsed());
    for market in engine.get_state().await.unwrap().markets {
        println!(
            "{:16} {:?} {} {:?}",
            market.info.id, market.health, market.item_count, market.error
        );
    }
    let (items, sales) = {
        let state = engine.state();
        (state.catalog.len(), state.sales.sales.len())
    };
    println!("{items} Skins, {sales} Verkaufsreihen");
    let doppler = "★ Karambit | Doppler Phase 2 (Factory New)";
    for name in [REDLINE, doppler] {
        let begin = Instant::now();
        let comparison = engine.compare_item(name, 1).await.unwrap();
        println!(
            "{name}: {} Verkauf, {} Kauf, {:?}",
            comparison.sell.len(),
            comparison.buy.len(),
            begin.elapsed()
        );
        for offer in comparison.buy.iter().take(4) {
            println!(
                "  {} {} {:?} {}",
                offer.market_name, offer.total_cents, offer.warnings, offer.url
            );
        }
    }
    for (side, name) in [
        (Side::Sell, REDLINE),
        (Side::Buy, doppler),
        (Side::Buy, ASIIMOV),
    ] {
        let entry = NewWatchEntry {
            side,
            name: name.into(),
            quantity: 1,
            target_cents: None,
        };
        engine.add_entry(entry).await.unwrap();
    }
    let begin = Instant::now();
    let plan = engine.compute_plan(Default::default()).await.unwrap();
    println!(
        "Plan: {} Schritte, netto {}, {:?}",
        plan.steps.len(),
        plan.net_cents,
        begin.elapsed()
    );
    engine.shutdown();
    running.await.unwrap();
    let mut updates = 0;
    while let Ok(event) = events.try_recv() {
        updates += u32::from(event == EngineEvent::PricesUpdated);
    }
    let size = std::fs::metadata(dir.path().join(crate::db::FILE))
        .unwrap()
        .len();
    drop(engine);
    let begin = Instant::now();
    let (sender, _events) = unbounded_channel();
    let again = Engine::open(
        EngineConfig::new(dir.path().to_owned()),
        Arc::new(Vault::default()),
        sender,
    )
    .unwrap();
    println!(
        "{updates} Preismeldungen, Datenbank {size} Bytes, Neustart {:?}",
        begin.elapsed()
    );
    assert!(again.compare_item(REDLINE, 1).await.unwrap().buy.len() > 3);
}
