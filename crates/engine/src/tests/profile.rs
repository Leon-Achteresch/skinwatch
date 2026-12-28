use std::collections::BTreeMap;

use skinwatch_core::types::{Profile, ProfileDraft, ProfilePicture};

use super::account::{Cabinet, kept_in};
use super::commands::code;
use super::loadouts::write_catalog;
use super::*;

const PHOTO: &str = "data:image/png;base64,iVBORw0KGgo=";

fn draft(name: &str) -> ProfileDraft {
    ProfileDraft {
        name: name.into(),
        picture: ProfilePicture::Skin,
        photo: Some(PHOTO.into()),
        favorite: Some(REDLINE.into()),
    }
}

async fn earn(app: &App, ids: &[&str]) -> Result<Profile, EngineError> {
    let ids = ids.iter().map(|id| (*id).to_owned()).collect();
    app.engine.earn_badges(ids).await
}

fn updates(app: &mut App) -> usize {
    let events = app.drain().into_iter();
    events
        .filter(|event| *event == EngineEvent::ProfileUpdated)
        .count()
}

#[tokio::test(start_paused = true)]
async fn a_profile_is_kept_and_every_page_hears_about_it() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let mut app = open(dir.path(), &[]);
    let empty = Profile {
        name: String::new(),
        picture: ProfilePicture::Steam,
        photo: None,
        favorite: None,
        badges: BTreeMap::new(),
        since: START,
    };
    assert_eq!(app.engine.get_profile().await.unwrap(), empty);
    assert_eq!(updates(&mut app), 0);

    let saved = app.engine.save_profile(draft("  Mia 🐈  ")).await.unwrap();
    assert_eq!(updates(&mut app), 1);
    assert_eq!(
        (&*saved.name, saved.picture),
        ("Mia 🐈", ProfilePicture::Skin)
    );
    assert_eq!(saved.photo.as_deref(), Some(PHOTO));
    let favorite = saved.favorite.clone().unwrap();
    assert_eq!(favorite.category.as_deref(), Some("Gewehr"));
    app.stop().await;

    let app = open(dir.path(), &[]);
    assert_eq!(app.engine.get_profile().await.unwrap(), saved);
    let cleared = app.engine.save_profile(ProfileDraft::default()).await;
    assert_eq!(cleared.unwrap(), empty);
}

#[tokio::test(start_paused = true)]
async fn a_profile_takes_only_valid_names_pictures_and_skins() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let app = open(dir.path(), &[]);
    let save = |change: fn(&mut ProfileDraft)| {
        let mut draft = draft("Mia");
        change(&mut draft);
        app.engine.save_profile(draft)
    };
    let photo = |length: usize| {
        let head = "data:image/jpeg;base64,";
        format!("{head}{}", "A".repeat(length - head.len()))
    };
    save(|draft| draft.name = "ü".repeat(40)).await.unwrap();
    for change in [
        (|draft| draft.name = "ü".repeat(41)) as fn(&mut ProfileDraft),
        |draft| draft.name = "Mia\nLeon".into(),
        |draft| draft.name = "Mia\u{85}Leon".into(),
        |draft| draft.name = "Mia\u{7f}Leon".into(),
    ] {
        assert_eq!(code(save(change).await), "invalid_input");
    }

    let with = |photo: String| {
        app.engine.save_profile(ProfileDraft {
            photo: Some(photo),
            ..draft("Mia")
        })
    };
    let longest = photo(48 * 1024 - 1);
    assert_eq!((longest.len() - 23) % 4, 0);
    with(longest.clone()).await.unwrap();
    for wrong in [
        format!("{longest}AAAA"),
        String::new(),
        "https://example.org/a.png".into(),
        "data:image/svg+xml;base64,PHN2Zz4=".into(),
        "data:text/html;base64,PHN2Zz4=".into(),
        "data:image/png;base64,".into(),
        "data:image/png;base64,====".into(),
        "data:image/png;base64,A===".into(),
        "data:image/png;base64,iVBORw0KGgo".into(),
        "data:image/png;base64,iVBO Rw0KGgo=".into(),
        "data:image/png;base64,iVBORw0K=go=".into(),
        "data:image/png,iVBORw0KGgo=".into(),
        "data:image/png;base64,iVBO\"onload=".into(),
    ] {
        assert_eq!(code(with(wrong.clone()).await), "invalid_input", "{wrong}");
    }

    let unknown = save(|draft| draft.favorite = Some("AK-47 | Quatsch".into())).await;
    assert_eq!(code(unknown), "not_found");
    let kept = app.engine.get_profile().await.unwrap();
    assert_eq!(kept.photo, Some(longest));
    assert_eq!(kept.favorite.unwrap().name, REDLINE);
}

#[tokio::test(start_paused = true)]
async fn a_favorite_that_left_the_catalog_does_not_block_other_changes() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let app = open(dir.path(), &[]);
    app.engine.save_profile(draft("Mia")).await.unwrap();
    app.stop().await;
    std::fs::remove_file(dir.path().join("catalog.json")).unwrap();
    let app = open(dir.path(), &[]);
    let saved = app.engine.save_profile(draft("Noa")).await.unwrap();
    assert_eq!(saved.name, "Noa");
    assert_eq!(saved.favorite.unwrap().name, REDLINE);
    let other = ProfileDraft {
        favorite: Some(ASIIMOV.into()),
        ..draft("Noa")
    };
    assert_eq!(code(app.engine.save_profile(other).await), "not_found");
}

#[tokio::test(start_paused = true)]
async fn a_badge_keeps_the_time_it_was_earned_first() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = open(dir.path(), &[]);
    let first = earn(&app, &["goal", "steam", "goal"]).await.unwrap();
    let expected = [("goal", START), ("steam", START)];
    let expected = expected.map(|(id, at)| (id.to_owned(), at));
    assert_eq!(first.badges, BTreeMap::from(expected));
    assert_eq!(updates(&mut app), 1);

    tokio::time::sleep(Duration::from_secs(60)).await;
    assert_eq!(earn(&app, &["steam", "goal"]).await.unwrap(), first);
    assert_eq!(updates(&mut app), 0);
    let more = earn(&app, &["goal", "knife"]).await.unwrap();
    assert_eq!(more.badges["goal"], START);
    assert_eq!(more.badges["knife"], START + 60_000);
    assert_eq!(updates(&mut app), 1);

    let refused = earn(&app, &["hit", "millionaire"]).await;
    assert_eq!(code(refused), "invalid_input");
    let saved = app.engine.save_profile(ProfileDraft::default()).await;
    assert_eq!(saved.unwrap(), more);
}

#[tokio::test(start_paused = true)]
async fn the_account_exists_since_its_first_trace() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let entry = app.add(Side::Buy, REDLINE, None).await;
    let created = app.engine.now();
    app.advance(3_600).await;
    let profile = app.engine.get_profile().await.unwrap();
    assert!((START..=created).contains(&profile.since));
    app.engine.remove_entry(entry.id).await.unwrap();
    app.advance(3_600).await;
    let later = app.engine.get_profile().await.unwrap();
    assert_eq!(later.since, profile.since);
}

#[tokio::test(start_paused = true)]
async fn the_profile_moves_with_the_account_and_joins_what_was_new() {
    let (first, second) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let cabinet = Arc::new(Cabinet::default());
    write_catalog(first.path());
    write_catalog(second.path());
    let app = kept_in(first.path(), &[], &cabinet);
    app.settle().await;
    app.engine.save_profile(draft("Mia")).await.unwrap();
    let known = earn(&app, &["goal"]).await.unwrap();
    app.advance(5).await;
    app.stop().await;

    cabinet.lost.store(true, Ordering::Relaxed);
    let mut app = kept_in(second.path(), &[], &cabinet);
    app.advance(30).await;
    app.engine.save_profile(draft("Jemand")).await.unwrap();
    earn(&app, &["goal", "steam"]).await.unwrap();
    app.drain();
    cabinet.lost.store(false, Ordering::Relaxed);
    app.advance(61).await;
    assert_eq!(updates(&mut app), 1);
    let joined = app.engine.get_profile().await.unwrap();
    assert_eq!((&*joined.name, joined.since), ("Mia", known.since));
    assert_eq!(joined.badges["goal"], known.badges["goal"]);
    assert_eq!(joined.badges.len(), 2);
    app.advance(5).await;
    let kept = cabinet.kept.lock().unwrap().clone().unwrap();
    assert_eq!(kept.profile.unwrap().badges, joined.badges);
}
