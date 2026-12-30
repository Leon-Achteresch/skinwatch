use serde_json::{Value, json};
use skinwatch_core::types::{Edition, Skin, SkinHit, WornSkin};

use super::*;
use crate::db::{self, Db};

const KARAMBIT: &str = "★ Karambit | Doppler";

fn write_catalog(dir: &Path, names: &[&str], skins: Value) {
    let mut names = names.to_vec();
    names.sort_unstable();
    let items: Vec<_> = names
        .iter()
        .map(|name| json!({ "name": name, "category": "Gewehr" }))
        .collect();
    let catalog = json!({
        "items": items,
        "phases": [],
        "skins": skins,
        "bare": { "★ Bayonet": { "collections": [], "crates": [0] } },
        "sources": [{ "name": "Phoenix", "imageUrl": null }],
    });
    std::fs::write(dir.join("catalog.json"), catalog.to_string()).unwrap();
}

fn forget_contents(dir: &Path) {
    let file = dir.join("catalog.json");
    let mut catalog: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    catalog.as_object_mut().unwrap().remove("bare");
    std::fs::write(file, catalog.to_string()).unwrap();
}

fn paint(paint_index: u32) -> Value {
    json!({ "minFloat": 0.1, "maxFloat": 0.7, "paintIndex": paint_index, "collections": [0], "crates": [7] })
}

impl App {
    async fn skin(&self, name: &str) -> Skin {
        self.engine.get_skin(name).await.unwrap()
    }

    async fn hits(&self, query: &str) -> Vec<SkinHit> {
        self.engine.search_skins(query, 30).await.unwrap()
    }
}

fn hit(hits: &[SkinHit]) -> (&str, u32, Option<i64>, Option<i64>) {
    let hit = &hits[0];
    (&hit.item.name, hit.variants, hit.low_cents, hit.high_cents)
}

#[tokio::test(start_paused = true)]
async fn a_skin_shows_all_variants_with_the_range_of_trustworthy_offers() {
    let dir = tempfile::tempdir().unwrap();
    let (worn, stattrak) = (
        "AK-47 | Redline (Well-Worn)",
        "StatTrak™ AK-47 | Redline (Field-Tested)",
    );
    let names = [stattrak, worn, REDLINE, "AK-47 | Red Laminate (Well-Worn)"];
    write_catalog(dir.path(), &names, json!({ "AK-47 | Redline": paint(282) }));
    let prices = [("a", 2_000), ("b", 2_100), ("c", 2_300), ("d", 9_000)];
    let markets = prices.map(|(id, cents)| Arc::new(fake(id, &[(REDLINE, cents)])));
    let app = running(dir.path(), &markets.each_ref());
    app.settle().await;

    let skin = app.skin(REDLINE).await;
    let names: Vec<_> = skin
        .variants
        .iter()
        .map(|variant| {
            (
                &*variant.item.name,
                variant.wear.as_deref(),
                variant.edition,
            )
        })
        .collect();
    assert_eq!(
        names,
        [
            (REDLINE, Some("Field-Tested"), Edition::Normal),
            (worn, Some("Well-Worn"), Edition::Normal),
            (stattrak, Some("Field-Tested"), Edition::StatTrak),
        ]
    );
    let range = skin.variants[0].buy.as_ref().unwrap();
    assert_eq!(
        (
            range.low_cents,
            &*range.low_market_id,
            range.high_cents,
            &*range.high_market_name,
            range.offers
        ),
        (2_000, "a", 2_300, "C", 3)
    );
    let comparison = app.engine.compare_item(REDLINE, 1).await.unwrap();
    assert_eq!(comparison.buy.len(), 4);
    assert_eq!(comparison.best_buy.unwrap().total_cents, range.low_cents);
    assert_eq!(skin.variants[1].buy, None);
    let details = skin.details.unwrap();
    assert_eq!(
        (details.paint_index, details.min_float, details.max_float),
        (282, 0.1, 0.7)
    );
    assert_eq!(details.collections[0].name, "Phoenix");
    assert!(details.crates.is_empty());
    assert_eq!(app.skin(stattrak).await.item.name, stattrak);
    let unknown = app.engine.get_skin("AK-47 | Red").await.unwrap_err();
    assert_eq!(unknown.code, "not_found");
}

#[tokio::test(start_paused = true)]
async fn a_name_only_markets_know_is_its_own_page() {
    let dir = tempfile::tempdir().unwrap();
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let app = running(dir.path(), &[&market]);
    app.settle().await;
    let skin = app.skin(REDLINE).await;
    assert_eq!((skin.variants.len(), &skin.details), (1, &None));
    assert_eq!(skin.variants[0].buy.as_ref().unwrap().low_cents, 2_000);
}

#[tokio::test(start_paused = true)]
async fn a_phase_has_its_own_paint_index_and_price() {
    let dir = tempfile::tempdir().unwrap();
    let plain = format!("{KARAMBIT} (Factory New)");
    let second = format!("{KARAMBIT} Phase 2 (Factory New)");
    let ruby = format!("{KARAMBIT} Ruby (Factory New)");
    let worn_ruby = format!("{KARAMBIT} Ruby (Minimal Wear)");
    let skins = json!({
        KARAMBIT: paint(418),
        format!("{KARAMBIT} Phase 2"): paint(419),
        format!("{KARAMBIT} Ruby"): paint(415),
    });
    let names = [&*ruby, &*second, &*plain, &*worn_ruby];
    write_catalog(dir.path(), &names, skins);
    let prices: [(&str, i64); 4] = [
        (&plain, 90_000),
        (&second, 100_000),
        (&ruby, 700_000),
        (&worn_ruby, 600_000),
    ];
    let app = running(dir.path(), &[&Arc::new(fake("good", &prices))]);
    app.settle().await;

    let skin = app.skin(&second).await;
    assert_eq!(skin.details.unwrap().paint_index, 419);
    let phases: Vec<_> = skin
        .variants
        .iter()
        .map(|variant| variant.phase.as_deref())
        .collect();
    assert_eq!(phases, [None, Some("Phase 2"), Some("Ruby"), Some("Ruby")]);
    assert_eq!(skin.variants[0].buy.as_ref().unwrap().low_cents, 90_000);

    let all = app.hits("karambit doppler").await;
    assert_eq!(hit(&all), (&*plain, 2, Some(90_000), Some(700_000)));
    let rubies = app.hits("karambit ruby").await;
    assert_eq!(hit(&rubies), (&*ruby, 2, Some(600_000), Some(700_000)));
    assert_eq!((all[0].any_phase, rubies[0].any_phase), (true, false));
    assert_eq!(
        hit(&app.hits("karambit p2").await),
        (&*second, 2, Some(100_000), Some(100_000))
    );
}

#[tokio::test(start_paused = true)]
async fn the_search_shows_one_priced_hit_per_skin() {
    let dir = tempfile::tempdir().unwrap();
    let (minimal, worn) = (
        "AK-47 | Redline (Minimal Wear)",
        "AK-47 | Redline (Well-Worn)",
    );
    let stattrak = "StatTrak™ AK-47 | Redline (Field-Tested)";
    let names = [minimal, REDLINE, worn, stattrak, ASIIMOV];
    write_catalog(dir.path(), &names, json!({ "x": paint(1) }));
    let cheap = Arc::new(fake(
        "cheap",
        &[(REDLINE, 2_000), (worn, 1_500), (stattrak, 5_000)],
    ));
    let dear = Arc::new(fake("dear", &[(REDLINE, 2_200), (stattrak, 5_500)]));
    let app = running(dir.path(), &[&cheap, &dear]);
    app.settle().await;

    let hits = app.hits("redline").await;
    assert_eq!(hits.len(), 1);
    assert_eq!(hit(&hits), (REDLINE, 3, Some(1_500), Some(2_000)));
    assert_eq!(hit(&app.hits("redline ww").await).0, worn);
    assert_eq!(hit(&app.hits("redline mw").await).0, minimal);
    assert_eq!(
        hit(&app.hits("redline st").await),
        (stattrak, 1, Some(5_000), Some(5_500))
    );
    assert_eq!(hit(&app.hits("asiimov").await), (ASIIMOV, 1, None, None));
    assert!(app.hits(&"a".repeat(201)).await.is_empty());
    assert!(app.engine.search_skins("ak", 0).await.unwrap().is_empty());
}

#[test]
fn a_catalog_without_details_is_loaded_again_soon() {
    let known = json!({ "x": paint(1) });
    for (skins, is_old, due) in [
        (json!({}), false, true),
        (known.clone(), true, true),
        (known, false, false),
    ] {
        let dir = tempfile::tempdir().unwrap();
        write_catalog(dir.path(), &[REDLINE], skins);
        if is_old {
            forget_contents(dir.path());
        }
        let planned = Schedule::success(START, DAY);
        let (stored, _) = Db::open(dir.path(), START).unwrap();
        stored
            .now(|connection| db::put(connection, "next:catalog", &db::json(&planned)))
            .unwrap();
        drop(stored);
        let engine = Engine::open_with_clock(
            config(dir.path(), &[]),
            Arc::new(Vault::default()),
            unbounded_channel().0,
            Box::new(|| START),
        )
        .unwrap();
        let state = engine.state();
        assert!(state.knows(REDLINE));
        assert_eq!(state.catalog_schedule.ready(START), due);
    }
}

#[tokio::test]
async fn an_inventory_of_the_previous_version_still_loads() {
    let dir = tempfile::tempdir().unwrap();
    let steam_id = "76561190000000001";
    let old = json!({
        "steam_id": steam_id,
        "fetched_at": START,
        "owned": { "hidden_count": 0, "items": [{
            "asset_id": "1", "name": REDLINE, "image_url": null, "quantity": 1,
            "marketable": true, "tradable": true, "tradable_after": null, "float_value": 0.2,
        }] },
    });
    let account = json!({ "steamId": steam_id, "name": "x", "avatarUrl": null, "verified": true });
    let (stored, _) = Db::open(dir.path(), START).unwrap();
    stored
        .now(|connection| {
            db::put(connection, "account", &account.to_string())?;
            db::put(connection, "inventory", &old.to_string())
        })
        .unwrap();
    drop(stored);
    let app = open(dir.path(), &[]);
    let items = app.engine.get_inventory().await.unwrap().items;
    assert_eq!(items[0].float_value, Some(0.2));
    assert_eq!((items[0].paint_seed, &items[0].inspect_url), (None, &None));
}

#[tokio::test(start_paused = true)]
async fn a_skin_worn_in_a_match_gets_its_name_and_colors() {
    let dir = tempfile::tempdir().unwrap();
    write_catalog(
        dir.path(),
        &[REDLINE],
        json!({ "AK-47 | Redline": paint(282) }),
    );
    let app = open(dir.path(), &[]);
    let worn = |weapon: &str, paint| WornSkin {
        weapon: weapon.into(),
        paint,
        wear: 0.2,
    };
    let shown =
        app.engine
            .worn_skins(&[worn("AK-47", 282), worn("AK-47", 9), worn("Unbekannt", 1)]);
    let first = shown[0].as_ref().unwrap();
    assert_eq!(first.item.name, REDLINE);
    assert!(!first.colors.is_empty());
    assert!(first.colors.iter().all(|color| color.starts_with('#')));
    assert_eq!(shown[1..], [None, None]);
}
