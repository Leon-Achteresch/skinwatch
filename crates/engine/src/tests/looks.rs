use serde_json::json;
use skinwatch_core::types::{
    AppliedSticker, Look, LookAnswer, LookDraft, LookPick, PieceAnswer, SiteWish, SlotGroup,
    UnplacedReason,
};

use skinwatch_steam::inventory::{OwnedItem, OwnedItems};

use super::commands::{account, owned};
use super::insight::with_bid;
use super::*;
use crate::loadouts::MatchWish;

const DOPPLER: &str = "★ Karambit | Doppler Phase 2 (Factory New)";
const FEVER: &str = "AWP | Fever Dream (Field-Tested)";
const FAMAS: &str = "FAMAS | Roll Cage (Field-Tested)";
const VICE: &str = "★ Sport Gloves | Vice (Field-Tested)";
const GREEN: &str = "★ Driver Gloves | Racing Green (Field-Tested)";
const T_AGENT: &str = "Sir Bloody Miami Darryl | The Professionals";
const CT_AGENT: &str = "Special Agent Ava | FBI";
const COUNTED: &str = "StatTrak™ AK-47 | Redline (Field-Tested)";
const CROWN: &str = "Sticker | Crown (Foil)";
const PICTURE: &str = "data:image/jpeg;base64,/9j/4AAQ";

fn write_catalog(dir: &Path) {
    let mut items = [
        (REDLINE, "Gewehr"),
        (ASIIMOV, "Gewehr"),
        (FEVER, "Gewehr"),
        (FAMAS, "Gewehr"),
        (DOPPLER, "Messer"),
        (VICE, "Handschuhe"),
        (GREEN, "Handschuhe"),
        (T_AGENT, "Agent"),
        (CT_AGENT, "Agent"),
        (COUNTED, "Gewehr"),
        (CROWN, "Sticker"),
    ];
    items.sort_unstable();
    let items = items.map(|(name, category)| json!({ "name": name, "category": category }));
    let paint = |from: f64, to: f64| json!({ "minFloat": from, "maxFloat": to, "paintIndex": 1, "collections": [], "crates": [] });
    let catalog = json!({
        "items": items,
        "phases": [],
        "skins": { "AK-47 | Redline": paint(0.1, 0.7), "★ Sport Gloves | Vice": paint(0.06, 0.8) },
        "sources": [],
    });
    std::fs::write(dir.join("catalog.json"), catalog.to_string()).unwrap();
}

fn pick(name: &str) -> LookPick {
    LookPick {
        name: name.into(),
        float_value: None,
        paint_seed: None,
        stickers: Vec::new(),
    }
}

fn draft(id: Option<i64>, skins: Vec<LookPick>) -> LookDraft {
    LookDraft {
        id,
        name: " Pink ".into(),
        note: Some("Passt zum Messer".into()),
        author: Some("Claude".into()),
        skins,
    }
}

fn verdicts(look: &Look) -> Vec<(&str, Option<bool>, Option<&str>)> {
    let pieces = look.pieces.iter();
    pieces
        .map(|piece| (&*piece.item.name, piece.liked, piece.comment.as_deref()))
        .collect()
}

#[tokio::test(start_paused = true)]
async fn a_look_keeps_the_verdicts_until_a_skin_is_replaced() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let market = Arc::new(fake("good", &[(REDLINE, 2_000), (VICE, 30_000)]));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    app.drain();

    let redline = LookPick {
        float_value: Some(0.16),
        paint_seed: Some(661),
        stickers: vec![CROWN.into()],
        ..pick(REDLINE)
    };
    let first = draft(None, vec![redline.clone(), pick(VICE), pick(GREEN)]);
    let saved = app.engine.save_look(first).await.unwrap();
    assert!(app.drain().contains(&EngineEvent::LooksUpdated));
    let prices: Vec<_> = saved
        .pieces
        .iter()
        .map(|piece| piece.buy.as_ref().map(|range| range.low_cents))
        .collect();
    assert_eq!(
        (&*saved.name, prices),
        ("Pink", vec![Some(2_000), Some(30_000), None])
    );
    assert_eq!(saved.pieces[0].stickers[0].name, CROWN);

    app.engine
        .save_look_picture(saved.id, saved.updated_at, REDLINE.into(), PICTURE.into())
        .await
        .unwrap();
    let old = app
        .engine
        .save_look_picture(
            saved.id,
            saved.updated_at - 1,
            REDLINE.into(),
            PICTURE.into(),
        )
        .await;
    assert_eq!(old.unwrap_err().code, "not_found");
    let foreign = app
        .engine
        .save_look_picture(saved.id, saved.updated_at, ASIIMOV.into(), PICTURE.into())
        .await;
    assert!(foreign.is_err());
    assert_eq!(
        app.engine.list_looks().await.unwrap()[0].pictures,
        [REDLINE]
    );

    app.advance(5).await;
    let answer = LookAnswer {
        id: saved.id,
        updated_at: saved.updated_at,
        liked: Some(true),
        comment: Some(" Fast perfekt ".into()),
        pieces: vec![
            PieceAnswer {
                name: VICE.into(),
                liked: Some(true),
                comment: None,
            },
            PieceAnswer {
                name: GREEN.into(),
                liked: Some(false),
                comment: Some("Zu grün".into()),
            },
        ],
    };
    let late = LookAnswer {
        updated_at: saved.updated_at - 1,
        ..answer.clone()
    };
    let refused = app.engine.answer_look(late).await.unwrap_err();
    assert_eq!(refused.code, "changed");
    let answered = app.engine.answer_look(answer).await.unwrap();
    assert_eq!(answered.comment.as_deref(), Some("Fast perfekt"));
    assert!(answered.answered_at > Some(saved.updated_at));
    assert!(answered.pictures.is_empty());
    app.stop().await;

    let app = open(dir.path(), &[&market]);
    assert_eq!(
        app.engine.list_looks().await.unwrap()[0].answered_at,
        answered.answered_at
    );
    let next = draft(Some(saved.id), vec![pick(FEVER), pick(VICE)]);
    let changed = app.engine.save_look(next).await.unwrap();
    assert_eq!(
        (changed.id, changed.answered_at, changed.liked),
        (saved.id, None, None)
    );
    assert_eq!(
        verdicts(&changed),
        [(FEVER, None, None), (VICE, Some(true), None)]
    );
    let disliked = PieceAnswer {
        name: GREEN.into(),
        liked: Some(false),
        comment: Some("Zu grün".into()),
    };
    assert_eq!(changed.past, [disliked]);
    let back = draft(Some(saved.id), vec![pick(FEVER), pick(GREEN)]);
    let back = app.engine.save_look(back).await.unwrap();
    assert_eq!(
        verdicts(&back),
        [(FEVER, None, None), (GREEN, Some(false), Some("Zu grün"))]
    );
    assert_eq!(back.past.len(), 1);
    app.engine.remove_look(saved.id).await.unwrap();
    assert!(app.engine.list_looks().await.unwrap().is_empty());
    assert_eq!(
        app.engine.remove_look(saved.id).await.unwrap_err().code,
        "not_found"
    );
    let fresh = draft(None, vec![pick(FEVER)]);
    let fresh = app.engine.save_look(fresh).await.unwrap();
    assert_ne!(fresh.id, saved.id);
}

#[tokio::test(start_paused = true)]
async fn a_look_refuses_what_does_not_exist_or_fit() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let app = open(dir.path(), &[]);
    let float = |name: &str, float| LookPick {
        float_value: Some(float),
        ..pick(name)
    };
    let sticker = |name: &str, sticker: &str| LookPick {
        stickers: vec![sticker.into()],
        ..pick(name)
    };
    for (skins, reason) in [
        (vec![], "1 bis 30"),
        (vec![pick("AK-47 | Redline")], "gibt es nicht"),
        (vec![pick(CROWN)], "anprobieren"),
        (vec![pick(REDLINE), pick(REDLINE)], "doppelt"),
        (vec![float(REDLINE, 0.05)], "passt nicht"),
        (vec![float(VICE, f64::NAN)], "passt nicht"),
        (vec![float(T_AGENT, 0.2)], "keinen Float"),
        (
            vec![sticker(REDLINE, "Sticker | Unbekannt")],
            "gibt es nicht",
        ),
        (vec![sticker(VICE, CROWN)], "nur auf Waffen"),
        (vec![pick(FAMAS), pick(T_AGENT)], "anderen Seite"),
    ] {
        let error = app.engine.save_look(draft(None, skins)).await.unwrap_err();
        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains(reason), "{}", error.message);
    }
    let fits = vec![float(REDLINE, 0.16), pick(T_AGENT), pick(DOPPLER)];
    app.engine.save_look(draft(None, fits)).await.unwrap();
    let both = [REDLINE, COUNTED, FAMAS, T_AGENT, CT_AGENT].map(pick);
    let both = app.engine.save_look(draft(None, both.into())).await;
    let places = both.unwrap().pieces.into_iter().map(|piece| piece.place);
    assert_eq!(
        places.collect::<Vec<_>>(),
        ["AK-47", "AK-47", "FAMAS", "Agent T", "Agent CT"]
    );
}

#[tokio::test(start_paused = true)]
async fn matching_skins_come_first_by_their_colours() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let app = open(dir.path(), &[]);
    let wish = |to: &[&str], colors: &[&str]| MatchWish {
        group: SlotGroup::Gloves,
        weapon: None,
        to: to.iter().map(|name| (*name).to_owned()).collect(),
        colors: colors.iter().map(|hex| (*hex).to_owned()).collect(),
        max_cents: None,
        limit: 5,
    };
    let names = async |wish| {
        let found = app.engine.match_skins(wish).await.unwrap();
        let names = found.into_iter().map(|found| found.option.skin.item.name);
        names.collect::<Vec<_>>()
    };
    let pink = names(wish(&[DOPPLER], &[])).await;
    assert!(pink[0].contains("Vice"), "{pink:?}");
    let green = names(wish(&[], &["#1f7a3a"])).await;
    assert!(green[0].contains("Racing Green"), "{green:?}");
    assert!(app.engine.match_skins(wish(&[], &["grün"])).await.is_err());
    assert!(app.engine.match_skins(wish(&["Kiste"], &[])).await.is_err());
}

#[tokio::test(start_paused = true)]
async fn everything_on_one_site_prefers_the_site_with_an_account() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let cheap = Arc::new(fake("cheap", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]));
    let known = Arc::new(fake("known", &[(REDLINE, 2_100), (ASIIMOV, 9_100)]));
    let half = Arc::new(fake("half", &[(REDLINE, 1_950)]));
    let app = running(dir.path(), &[&cheap, &known, &half]);
    app.settle().await;
    let wish = |name: &str| SiteWish {
        name: name.into(),
        quantity: 1,
    };
    let sites = async || {
        let buy = vec![wish(REDLINE), wish(ASIIMOV)];
        let deals = app
            .engine
            .one_site_deals(buy, Vec::new(), false)
            .await
            .unwrap();
        let sites = deals
            .into_iter()
            .map(|deal| (deal.market_id, deal.plan.unplaced.len()));
        sites.collect::<Vec<_>>()
    };
    let site = |id: &str, missing: usize| (id.to_owned(), missing);
    assert_eq!(
        sites().await,
        [site("cheap", 0), site("known", 0), site("half", 1)]
    );
    app.engine
        .set_market_registered("known", true)
        .await
        .unwrap();
    assert_eq!(
        sites().await,
        [site("known", 0), site("cheap", 0), site("half", 1)]
    );
    assert!(
        app.engine
            .set_market_registered("fremd", true)
            .await
            .is_err()
    );
    assert!(
        app.engine
            .one_site_deals(vec![wish("Fremd")], Vec::new(), false)
            .await
            .is_err()
    );
    app.stop().await;

    let app = open(dir.path(), &[&cheap, &known, &half]);
    assert!(app.market("known").await.registered && !app.market("cheap").await.registered);
}

#[tokio::test(start_paused = true)]
async fn an_owned_skin_is_worn_as_it_really_is() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let app = open(dir.path(), &[]);
    let sticker = |name: &str| AppliedSticker {
        name: name.into(),
        scraped: false,
    };
    let mine = OwnedItem {
        float_value: Some(0.21),
        paint_seed: Some(42),
        stickers: vec![sticker(CROWN), sticker("Sticker | Unbekannt")],
        ..owned("1", REDLINE, 1, true)
    };
    let impossible = OwnedItem {
        float_value: Some(0.9),
        ..owned("2", VICE, 1, true)
    };
    let items = OwnedItems {
        items: vec![mine, impossible],
        hidden_count: 0,
    };
    app.engine
        .set_account(account("76561190000000001"))
        .await
        .unwrap();
    app.engine
        .store_inventory("76561190000000001".into(), items)
        .await
        .unwrap();
    let worn = async |skins| {
        let look = app.engine.save_look(draft(None, skins)).await.unwrap();
        let pieces = look.pieces.into_iter();
        let worn = pieces.map(|piece| (piece.float_value, piece.paint_seed, piece.stickers.len()));
        worn.collect::<Vec<_>>()
    };
    assert_eq!(
        worn(vec![pick(REDLINE), pick(VICE)]).await,
        [(Some(0.21), Some(42), 1), (None, None, 0)]
    );
    let wished = LookPick {
        float_value: Some(0.3),
        ..pick(REDLINE)
    };
    assert_eq!(worn(vec![wished]).await, [(Some(0.3), None, 0)]);
}

#[tokio::test(start_paused = true)]
async fn everything_on_one_site_knows_direct_swaps() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let mut trade = fake("trade", &[]);
    trade.info.trade_value = true;
    trade.info.can_sell = false;
    trade.fees.sell_bps = 500;
    trade.fees.balance_reusable = true;
    trade.fees.payout_possible = false;
    *trade.default.lock().unwrap() = vec![
        MarketQuote::ask(ASIIMOV, 10_000, Some(3)),
        with_bid(REDLINE, 2_300, 2_200, 5),
    ];
    let trade = Arc::new(trade);
    let cash = Arc::new(fake("cash", &[(ASIIMOV, 10_500), (REDLINE, 2_001)]));
    let app = running(dir.path(), &[&trade, &cash]);
    app.settle().await;
    let wish = |name: &str, quantity| SiteWish {
        name: name.into(),
        quantity,
    };
    let swap = async |buy, sell| {
        let deals = app.engine.one_site_deals(buy, sell, false).await.unwrap();
        deals.into_iter().find(|deal| deal.trades)
    };
    let deal = swap(vec![wish(ASIIMOV, 1)], vec![wish(REDLINE, 6)])
        .await
        .unwrap();
    let plan = deal.plan;
    assert_eq!(
        (plan.proceeds_cents, plan.purchases_cents),
        (10_450, 10_300)
    );
    assert_eq!((plan.stuck_cents, plan.upfront_cents), (150, 0));
    assert_eq!((plan.fees_cents, plan.net_cents), (850, 0));
    let unplaced: Vec<_> = plan.unplaced.iter().map(|entry| entry.reason).collect();
    assert_eq!(unplaced, [UnplacedReason::NotEnoughSupply]);
    let sides: Vec<_> = plan.steps.iter().map(|step| step.side).collect();
    assert_eq!(sides, [Side::Sell, Side::Buy]);
    let deals = app
        .engine
        .one_site_deals(vec![wish(ASIIMOV, 1)], vec![wish(REDLINE, 5)], false)
        .await
        .unwrap();
    let first = &deals[0];
    assert_eq!((&*first.market_id, first.plan.stuck_cents), ("trade", 150));
    let short = swap(vec![wish(ASIIMOV, 1)], vec![wish(REDLINE, 1)])
        .await
        .unwrap();
    assert_eq!(short.plan.upfront_cents, 10_300 - 2_090);
    assert!(swap(vec![wish(ASIIMOV, 1)], Vec::new()).await.is_none());
    assert!(swap(Vec::new(), vec![wish(REDLINE, 1)]).await.is_none());
}
