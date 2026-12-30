use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::json;
use skinwatch_matches::{MatchCard, MatchReport, MatchReview, ReviewNote};

use super::commands::code;
use super::*;
use crate::matches::{MatchDraft, oldest_own};

const REPLAY: &[u8] = &[0x1f, 0x8b, 1, 2, 3];

pub fn sample() -> MatchReport {
    serde_json::from_str(include_str!("../../../matches/tests/sample.json")).unwrap()
}

fn draft(id: &str) -> MatchDraft {
    let mut report = sample();
    report.id = id.into();
    MatchDraft {
        report,
        replay: Some(STANDARD.encode(REPLAY)),
        played_at: None,
        reference: false,
        title: None,
        makes_room: false,
    }
}

fn review(round: u32) -> MatchReview {
    let note = ReviewNote {
        round,
        second: 20.0,
        title: "Allein".into(),
        text: "Kein Mitspieler war nah.".into(),
        better: None,
        good: false,
    };
    MatchReview {
        summary: "Gut gezielt.".into(),
        notes: vec![note],
        drills: vec!["Prefire üben".into()],
        author: Some("Claude".into()),
        at: 0,
    }
}

#[tokio::test]
async fn a_match_is_kept_with_replay_player_and_review() {
    let dir = tempfile::tempdir().unwrap();
    let app = open(dir.path(), &[]);
    let card = app.engine.save_match(draft("e1a5e1a5")).await.unwrap();
    assert_eq!((card.me, card.has_replay, card.score), (None, true, [2, 1]));
    assert_eq!(app.engine.get_training(None).await.unwrap().matches, 0);
    let card = app
        .engine
        .set_match_player("e1a5e1a5", Some(5))
        .await
        .unwrap();
    assert_eq!((card.team, card.stats.is_some()), (Some(1), true));
    assert_eq!(app.engine.get_training(None).await.unwrap().matches, 1);
    let replay = app.engine.get_replay("e1a5e1a5").await.unwrap();
    assert_eq!(STANDARD.decode(replay).unwrap(), REPLAY);
    assert_eq!(
        code(app.engine.save_match_review("e1a5e1a5", review(4)).await),
        "invalid_input"
    );
    app.engine
        .save_match_review("e1a5e1a5", review(2))
        .await
        .unwrap();
    let mut later = draft("e1a5e1a5");
    later.played_at = Some(card.played_at + 1);
    let again = app.engine.save_match(later).await.unwrap();
    assert_eq!(again.played_at, card.played_at);
    assert_eq!((again.me, again.reviewed), (Some(5), true));
    let details = app.engine.get_match("e1a5e1a5").await.unwrap();
    assert_eq!(details.review.unwrap().notes[0].round, 2);
    assert!(details.training.is_some());
    let study = app.engine.study_map("de_mirage".into()).await.unwrap();
    assert_eq!((study.matches, study.rounds), (1, 3));
    app.engine.remove_match("e1a5e1a5").await.unwrap();
    assert!(app.engine.list_matches().await.unwrap().is_empty());
    assert_eq!(code(app.engine.get_replay("e1a5e1a5").await), "not_found");
    let left = std::fs::read_dir(dir.path().join("matches")).unwrap();
    let left: Vec<_> = left.map(|file| file.unwrap().file_name()).collect();
    assert_eq!(left, ["index.json"]);
}

#[tokio::test]
async fn a_reference_does_not_count_for_the_training() {
    let dir = tempfile::tempdir().unwrap();
    let app = open(dir.path(), &[]);
    let mut pro = draft("ab0fab0f");
    pro.reference = true;
    pro.title = Some(" Finale ".into());
    let card = app.engine.save_match(pro).await.unwrap();
    assert_eq!(card.title.as_deref(), Some("Finale"));
    app.engine
        .set_match_player("ab0fab0f", Some(0))
        .await
        .unwrap();
    assert_eq!(app.engine.get_training(None).await.unwrap().matches, 0);
}

#[tokio::test]
async fn broken_matches_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let app = open(dir.path(), &[]);
    for id in ["", "..", "../state", "a/b", "short", "zzzzzzzzz"] {
        assert_eq!(
            code(app.engine.save_match(draft(id)).await),
            "not_found",
            "{id}"
        );
    }
    let mut unpacked = draft("e1a5e1a5");
    unpacked.replay = Some(STANDARD.encode("nicht gepackt"));
    assert_eq!(code(app.engine.save_match(unpacked).await), "invalid_input");
    let mut wrong = draft("e1a5e1a5");
    wrong.report.kills[0].victim = 10;
    assert_eq!(code(app.engine.save_match(wrong).await), "invalid_input");
    for name in ["get_match", "get_replay", "remove_match"] {
        let answer = app.engine.dispatch(name, json!({ "id": "e1a5e1a5" })).await;
        assert_eq!(code(answer), "not_found", "{name}");
    }
    assert!(app.engine.list_matches().await.unwrap().is_empty());
}

#[test]
fn a_full_shelf_gives_up_its_oldest_own_match_but_no_notes_before_that() {
    let card = |reference: bool, reviewed: bool| -> MatchCard {
        serde_json::from_value(json!({
            "id": "e1a5e1a5", "map": "de_mirage", "playedAt": 0, "addedAt": 0, "seconds": 0,
            "me": null, "names": [], "score": [0, 0], "team": null, "stats": null, "rank": null,
            "rankChange": null, "areas": [], "hasReplay": false, "reviewed": reviewed,
            "reference": reference, "title": null,
        }))
        .unwrap()
    };
    let (own, noted, pro) = (card(false, false), card(false, true), card(true, false));
    for (cards, expected) in [
        (
            vec![own.clone(), own.clone(), noted.clone(), pro.clone()],
            Some(1),
        ),
        (
            vec![pro.clone(), noted.clone(), noted, pro.clone()],
            Some(2),
        ),
        (vec![pro.clone(), pro], None),
        (vec![], None),
    ] {
        assert_eq!(oldest_own(&cards, 1), expected);
        assert_eq!(oldest_own(&cards, 0), None);
    }
}
