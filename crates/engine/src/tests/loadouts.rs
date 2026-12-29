use serde_json::json;
use skinwatch_core::types::{Loadout, LoadoutDraft, LoadoutSlot, SlotGroup, Team};

use super::*;
use crate::loadouts::{LoadoutWish, WishedSkin};

const WORN: &str = "AK-47 | Redline (Well-Worn)";
const STATTRAK: &str = "StatTrak™ AK-47 | Redline (Field-Tested)";
const LAMINATE: &str = "AK-47 | Red Laminate (Field-Tested)";
const KARAMBIT: &str = "★ Karambit";
const DOPPLER: &str = "★ Karambit | Doppler Phase 2 (Factory New)";

pub fn write_catalog(dir: &Path) {
    let mut items = [
        (REDLINE, "Gewehr"),
        (WORN, "Gewehr"),
        (STATTRAK, "Gewehr"),
        (LAMINATE, "Gewehr"),
        (ASIIMOV, "Gewehr"),
        (KARAMBIT, "Messer"),
        (DOPPLER, "Messer"),
        ("★ Karambit | Doppler (Factory New)", "Messer"),
        ("Sticker | AK-47 (Foil)", "Sticker"),
    ];
    items.sort_unstable();
    let items = items.map(|(name, category)| json!({ "name": name, "category": category }));
    let redline = json!({ "minFloat": 0.1, "maxFloat": 0.7, "paintIndex": 282, "collections": [0], "crates": [] });
    let catalog = json!({
        "items": items,
        "phases": [],
        "skins": { "AK-47 | Redline": redline },
        "sources": [{ "name": "The Phoenix Collection", "imageUrl": null }],
    });
    std::fs::write(dir.join("catalog.json"), catalog.to_string()).unwrap();
}

fn draft(skins: &[(Team, SlotGroup, usize, &str)]) -> LoadoutDraft {
    let rifles = ["AK-47", "AWP", "Galil AR", "SSG 08", "SG 553"];
    let pistols = ["Desert Eagle", "P250", "Tec-9", "CZ75-Auto"];
    let mid_tier = ["MAC-10", "MP7", "P90", "Nova", "Negev"];
    let places: [(SlotGroup, Vec<Option<&str>>); 9] = [
        (SlotGroup::Knife, vec![None]),
        (SlotGroup::Gloves, vec![None]),
        (SlotGroup::Agent, vec![None]),
        (SlotGroup::Zeus, vec![Some("Zeus x27")]),
        (SlotGroup::MusicKit, vec![None]),
        (SlotGroup::StartPistol, vec![Some("Glock-18")]),
        (SlotGroup::Pistol, pistols.map(Some).to_vec()),
        (SlotGroup::MidTier, mid_tier.map(Some).to_vec()),
        (SlotGroup::Rifle, rifles.map(Some).to_vec()),
    ];
    let slots = [Team::T, Team::Ct].into_iter().flat_map(|team| {
        places.iter().flat_map(move |(group, weapons)| {
            weapons.iter().enumerate().map(move |(index, weapon)| {
                let chosen = skins
                    .iter()
                    .find(|(at, kind, place, _)| (at, kind, *place) == (&team, group, index));
                LoadoutSlot {
                    team,
                    group: *group,
                    weapon: weapon.map(str::to_owned),
                    skin: chosen.map(|(.., skin)| (*skin).to_owned()),
                }
            })
        })
    });
    LoadoutDraft {
        id: None,
        name: " Rot ".into(),
        budget_cents: Some(50_000),
        slots: slots.collect(),
    }
}

type Low<'a> = (&'a str, Option<i64>);

fn prices(loadout: &Loadout) -> Vec<(&str, Vec<Low<'_>>)> {
    let skins = loadout.skins.iter();
    skins
        .map(|skin| {
            let conditions = skin.conditions.iter();
            let conditions = conditions.map(|variant| {
                let low = variant.buy.as_ref().map(|range| range.low_cents);
                (&*variant.item.name, low)
            });
            (&*skin.name, conditions.collect())
        })
        .collect()
}

#[tokio::test(start_paused = true)]
async fn a_loadout_keeps_its_places_and_knows_the_prices_of_every_condition() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let listed = [
        (REDLINE, 2_000),
        (WORN, 1_500),
        (STATTRAK, 5_000),
        (DOPPLER, 90_000),
    ];
    let market = Arc::new(fake("good", &listed));
    let mut app = running(dir.path(), &[&market]);
    app.settle().await;
    app.drain();

    let chosen = [
        (Team::T, SlotGroup::Rifle, 0, REDLINE),
        (Team::T, SlotGroup::Rifle, 1, ASIIMOV),
        (Team::Ct, SlotGroup::Rifle, 1, ASIIMOV),
        (Team::Ct, SlotGroup::Knife, 0, DOPPLER),
    ];
    let saved = app.engine.save_loadout(draft(&chosen)).await.unwrap();
    assert!(app.drain().contains(&EngineEvent::LoadoutsUpdated));
    assert_eq!(
        (&*saved.name, saved.budget_cents, saved.slots.len()),
        ("Rot", Some(50_000), 40)
    );
    assert_eq!(
        prices(&saved),
        [
            (REDLINE, vec![(REDLINE, Some(2_000)), (WORN, Some(1_500))]),
            (ASIIMOV, vec![(ASIIMOV, None)]),
            (DOPPLER, vec![(DOPPLER, Some(90_000))]),
        ]
    );
    app.stop().await;

    let mut app = open(dir.path(), &[&market]);
    assert_eq!(
        app.engine.list_loadouts().await.unwrap(),
        [saved.clone()].to_vec()
    );
    let renamed = LoadoutDraft {
        id: Some(saved.id),
        name: "Blau".into(),
        budget_cents: None,
        slots: draft(&[]).slots,
    };
    let renamed = app.engine.save_loadout(renamed).await.unwrap();
    assert_eq!((renamed.id, renamed.skins.len()), (saved.id, 0));
    assert_eq!(app.engine.list_loadouts().await.unwrap(), [renamed]);
    app.drain();
    app.engine.remove_loadout(saved.id).await.unwrap();
    assert_eq!(app.drain(), [EngineEvent::LoadoutsUpdated]);
    assert!(app.engine.list_loadouts().await.unwrap().is_empty());
    let gone = app.engine.remove_loadout(saved.id).await.unwrap_err();
    assert_eq!(gone.code, "not_found");
    let late = LoadoutDraft {
        id: Some(saved.id),
        ..draft(&[])
    };
    assert_eq!(
        app.engine.save_loadout(late).await.unwrap_err().code,
        "not_found"
    );
}

#[tokio::test]
async fn impossible_loadouts_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let app = open(dir.path(), &[]);
    let change = |edit: &dyn Fn(&mut LoadoutDraft)| {
        let mut draft = draft(&[]);
        edit(&mut draft);
        draft
    };
    let wrong = [
        change(&|draft| draft.name = "  ".into()),
        change(&|draft| draft.name = "x".repeat(41)),
        change(&|draft| draft.name = "Rot\0".into()),
        change(&|draft| draft.budget_cents = Some(0)),
        change(&|draft| draft.budget_cents = Some(100_000_001)),
        change(&|draft| drop(draft.slots.pop())),
        change(&|draft| draft.slots.push(draft.slots[0].clone())),
        change(&|draft| draft.slots[0].team = Team::Ct),
        change(&|draft| draft.slots[0].weapon = Some("Karambit".into())),
        change(&|draft| draft.slots[19].weapon = Some("AK-47".into())),
        change(&|draft| draft.slots[19].weapon = Some("x".repeat(41))),
        draft(&[(Team::T, SlotGroup::Rifle, 0, ASIIMOV)]),
        draft(&[(Team::T, SlotGroup::Knife, 0, REDLINE)]),
        draft(&[(Team::T, SlotGroup::Rifle, 0, "AK-47 | Gibt es nicht")]),
        draft(&[(Team::T, SlotGroup::Rifle, 0, "Sticker | AK-47 (Foil)")]),
    ];
    for draft in wrong {
        let name = format!("{draft:?}");
        let result = app.engine.save_loadout(draft).await;
        assert_eq!(result.unwrap_err().code, "invalid_input", "{name}");
    }
    assert!(app.engine.list_loadouts().await.unwrap().is_empty());
    for _ in 0..20 {
        app.engine.save_loadout(draft(&[])).await.unwrap();
    }
    let full = app.engine.save_loadout(draft(&[])).await.unwrap_err();
    assert_eq!(full.code, "invalid_input");
    let known = app.engine.list_loadouts().await.unwrap()[3].id;
    let still = LoadoutDraft {
        id: Some(known),
        ..draft(&[])
    };
    app.engine.save_loadout(still).await.unwrap();
}

#[tokio::test(start_paused = true)]
async fn the_choice_for_a_place_has_every_skin_of_the_weapon_once() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(dir.path());
    let listed = [
        (REDLINE, 2_000),
        (WORN, 1_500),
        (STATTRAK, 500),
        (KARAMBIT, 70_000),
    ];
    let app = running(dir.path(), &[&Arc::new(fake("good", &listed))]);
    app.settle().await;
    let options = async |group, weapon: Option<&str>| {
        let weapon = weapon.map(str::to_owned);
        let options = app.engine.loadout_options(group, weapon).await.unwrap();
        let options = options.into_iter();
        options
            .map(|option| {
                let skin = option.skin;
                let price = (skin.low_cents, skin.high_cents);
                (skin.item.name, price, option.collections)
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(
        options(SlotGroup::Rifle, Some("AK-47")).await,
        [
            (LAMINATE.into(), (None, None), vec![]),
            (
                REDLINE.into(),
                (Some(1_500), Some(2_000)),
                vec!["The Phoenix Collection".into()]
            ),
        ]
    );
    let knives = options(SlotGroup::Knife, None).await;
    let knives: Vec<_> = knives
        .iter()
        .map(|(name, price, _)| (&**name, *price))
        .collect();
    assert_eq!(
        knives,
        [
            (KARAMBIT, (Some(70_000), Some(70_000))),
            ("★ Karambit | Doppler (Factory New)", (None, None)),
        ]
    );
    assert!(options(SlotGroup::Rifle, Some("AK")).await.is_empty());
    let ak = Some("AK-47".to_owned());
    let hits = app.engine.loadout_options(SlotGroup::Rifle, ak).await;
    let cheapest = hits.unwrap().into_iter().map(|option| option.skin.low_name);
    assert_eq!(cheapest.collect::<Vec<_>>(), [None, Some(WORN.into())]);
    let every_weapon = options(SlotGroup::Rifle, None).await;
    assert!(every_weapon.iter().any(|(name, ..)| name == REDLINE));
    assert!(every_weapon.iter().all(|(name, ..)| !name.starts_with('★')));
}

#[tokio::test(start_paused = true)]
async fn a_wish_list_of_skins_finds_its_places() {
    let dir = tempfile::tempdir().unwrap();
    let agent = "Sir Bloody Miami Darryl | The Professionals";
    let rare = "G3SG1 | Flux (Field-Tested)";
    let items = [
        (REDLINE, "Gewehr"),
        (LAMINATE, "Gewehr"),
        (ASIIMOV, "Gewehr"),
        (DOPPLER, "Messer"),
        (rare, "Gewehr"),
        (agent, "Agent"),
    ];
    let mut items = items.to_vec();
    items.sort_unstable();
    let items = items.into_iter();
    let items: Vec<_> = items
        .map(|(name, category)| json!({ "name": name, "category": category }))
        .collect();
    let catalog = json!({ "items": items, "phases": [], "skins": {}, "sources": [] });
    std::fs::write(dir.path().join("catalog.json"), catalog.to_string()).unwrap();
    let app = running(dir.path(), &[&Arc::new(fake("good", &[(REDLINE, 2_000)]))]);
    app.settle().await;
    let build = |id: Option<i64>, name: Option<&str>, skins: &[(&str, Option<Team>)]| {
        let skins = skins.iter().map(|(name, team)| WishedSkin {
            name: (*name).into(),
            team: *team,
        });
        app.engine.build_loadout(LoadoutWish {
            id,
            name: name.map(str::to_owned),
            budget_cents: None,
            skins: skins.collect(),
        })
    };
    let worn = |loadout: &Loadout| -> Vec<(Team, Option<String>, String)> {
        let slots = loadout.slots.iter();
        slots
            .filter_map(|slot| Some((slot.team, slot.weapon.clone(), slot.skin.clone()?)))
            .collect()
    };
    let every_side = None;
    let skins = [
        (REDLINE, every_side),
        (ASIIMOV, every_side),
        (DOPPLER, Some(Team::Ct)),
        (rare, every_side),
        (agent, every_side),
    ];
    let saved = build(None, Some("Rot"), &skins).await.unwrap();
    let awp = || Some("AWP".to_owned());
    assert_eq!(
        worn(&saved),
        [
            (Team::T, None, agent.to_owned()),
            (Team::T, Some("AK-47".into()), REDLINE.to_owned()),
            (Team::T, awp(), ASIIMOV.to_owned()),
            (Team::T, Some("G3SG1".into()), rare.to_owned()),
            (Team::Ct, None, DOPPLER.to_owned()),
            (Team::Ct, awp(), ASIIMOV.to_owned()),
        ]
    );
    let changed = build(Some(saved.id), None, &[(LAMINATE, None)]);
    let changed = changed.await.unwrap();
    assert_eq!((changed.id, &*changed.name), (saved.id, "Rot"));
    assert_eq!(
        worn(&changed),
        [(Team::T, Some("AK-47".into()), LAMINATE.to_owned())]
    );
    for (id, name, skins) in [
        (None, Some("A"), vec![(REDLINE, Some(Team::Ct))]),
        (None, Some("A"), vec![(agent, Some(Team::Ct))]),
        (None, Some("A"), vec![(REDLINE, None), (LAMINATE, None)]),
        (None, None, vec![(REDLINE, None)]),
    ] {
        let refused = build(id, name, &skins).await.unwrap_err();
        assert_eq!(refused.code, "invalid_input", "{}", refused.message);
    }
    let gone = build(Some(99), None, &[]).await.unwrap_err();
    assert_eq!(gone.code, "not_found");
}
