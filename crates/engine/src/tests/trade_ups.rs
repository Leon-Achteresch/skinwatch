use skinwatch_core::types::{PriceSource, SalesWindow, TradeUpDraft};

use super::insight::{pick, sold, write_catalog};
use super::*;

const MARKETS: PriceSource = PriceSource::Markets;
const BLUE: &str = "MP7 | Blue (Field-Tested)";
const PURPLE: &str = "MP9 | Purple (Minimal Wear)";
const TWO: &str = "P250 | Purple Two (Field-Tested)";

fn draft(id: Option<i64>, name: &str) -> TradeUpDraft {
    TradeUpDraft {
        id,
        name: name.into(),
        note: Some("  ".into()),
        by_ai: true,
        picks: vec![pick(BLUE, None, false); 10],
    }
}

fn often() -> Vec<SalesWindow> {
    sold((100, 50), (100, 200))
}

#[tokio::test(start_paused = true)]
async fn a_saved_trade_up_survives_a_restart_and_follows_the_prices() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let market = Arc::new(fake("a", &[(BLUE, 101), (PURPLE, 1_501), (TWO, 401)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    app.drain();
    let saved = app
        .engine
        .save_trade_up(draft(None, " Blau "), MARKETS)
        .await;
    let saved = saved.unwrap();
    assert!(app.drain().contains(&EngineEvent::TradeUpsUpdated));
    assert_eq!(
        (&*saved.name, &saved.note, saved.by_ai),
        ("Blau", &None, true)
    );
    assert_eq!(
        saved.contract.as_ref().unwrap().expected_cents,
        Some((1_500 + 400) / 2 - 1_010)
    );
    let mut own = draft(Some(saved.id), "Neu");
    own.by_ai = false;
    own.note = Some("Kna\0pp\nEs geht".into());
    let changed = app.engine.save_trade_up(own, MARKETS).await.unwrap();
    assert_eq!((changed.id, changed.by_ai), (saved.id, true));
    let second = app
        .engine
        .save_trade_up(draft(None, "B"), MARKETS)
        .await
        .unwrap();
    assert_eq!(second.id, saved.id + 1);
    app.stop().await;

    let app = open(dir.path(), &[&market]);
    let known = app.engine.list_trade_ups(MARKETS).await.unwrap();
    let names: Vec<_> = known.iter().map(|known| &*known.name).collect();
    assert_eq!(names, ["Neu", "B"]);
    assert_eq!(known[0].note.as_deref(), Some("Knapp\nEs geht"));
    app.engine.remove_trade_up(saved.id).await.unwrap();
    let gone = app.engine.remove_trade_up(saved.id).await.unwrap_err();
    assert_eq!(gone.code, "not_found");
    let late = app
        .engine
        .save_trade_up(draft(Some(saved.id), "Weg"), MARKETS)
        .await;
    assert_eq!(late.unwrap_err().code, "not_found");
    assert_eq!(app.engine.list_trade_ups(MARKETS).await.unwrap().len(), 1);
}

#[tokio::test(start_paused = true)]
async fn impossible_trade_ups_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let app = running(dir.path(), &[&Arc::new(fake("a", &[(BLUE, 101)]))]);
    app.settle().await;
    let change = |edit: &dyn Fn(&mut TradeUpDraft)| {
        let mut draft = draft(None, "Blau");
        edit(&mut draft);
        draft
    };
    for wrong in [
        change(&|draft| draft.name = " ".into()),
        change(&|draft| draft.name = "x".repeat(61)),
        change(&|draft| draft.note = Some("x".repeat(601))),
        change(&|draft| draft.picks.clear()),
        change(&|draft| draft.picks.push(pick(BLUE, None, false))),
        change(&|draft| draft.picks[3] = pick(TWO, None, false)),
    ] {
        let refused = app.engine.save_trade_up(wrong, MARKETS).await.unwrap_err();
        assert_eq!(refused.code, "invalid_input");
    }
    for _ in 0..50 {
        app.engine
            .save_trade_up(draft(None, "A"), MARKETS)
            .await
            .unwrap();
    }
    let full = app.engine.save_trade_up(draft(None, "A"), MARKETS).await;
    assert_eq!(full.unwrap_err().code, "invalid_input");
}

#[tokio::test(start_paused = true)]
async fn ideas_are_profitable_affordable_and_sell_often() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let purple_new = "MP9 | Purple (Factory New)";
    let two_new = "P250 | Purple Two (Factory New)";
    let blue_new = "MP7 | Blue (Factory New)";
    let prices = [
        (BLUE, 51),
        (PURPLE, 1_501),
        (TWO, 401),
        (blue_new, 101),
        (purple_new, 4_001),
        (two_new, 1_001),
    ];
    let app = running(dir.path(), &[&Arc::new(fake("a", &prices))]);
    app.settle().await;
    let find = |most| app.engine.find_trade_ups(most, MARKETS);
    assert!(find(None).await.unwrap().is_empty());
    app.has_sales(&[
        (BLUE, often()),
        (PURPLE, often()),
        (TWO, often()),
        (blue_new, often()),
        (purple_new, often()),
    ]);
    app.advance(5 * 60).await;
    let names = |found: Vec<skinwatch_core::types::Contract>| -> Vec<String> {
        let inputs = found
            .into_iter()
            .map(|found| found.inputs[0].item.name.clone());
        inputs.collect()
    };
    assert_eq!(names(find(None).await.unwrap()), [BLUE]);

    app.has_sales(&[
        (BLUE, often()),
        (PURPLE, often()),
        (TWO, often()),
        (blue_new, often()),
        (purple_new, often()),
        (two_new, often()),
    ]);
    app.advance(5 * 60).await;
    assert_eq!(names(find(None).await.unwrap()), [blue_new, BLUE]);
    assert_eq!(names(find(Some(600)).await.unwrap()), [BLUE]);
    assert!(find(Some(0)).await.is_err());

    app.engine.set_market_enabled("a", false).await.unwrap();
    assert!(find(None).await.unwrap().is_empty());
}
