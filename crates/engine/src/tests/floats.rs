use serde_json::{Value, json};
use skinwatch_core::types::{AppliedSticker, FloatOrder, FloatQuery, StickerSpot};
use skinwatch_steam::inventory::OwnedItem;
use tempfile::TempDir;
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::guests::guest_of;
use super::insight::{owned, write_catalog};
use super::*;
use crate::schedule::MINUTE;

const CROWN: &str = "Sticker | Crown (Foil)";
const SCRAPED: &str = "0010D5FBA3D5CA011807209A0228053004389CFDEFF10340BC02620A08001098081D00000000620A08011086151D28D63A3F620A080210A4101D00000000620A0803108D011D00000000728CF640";

fn row(id: &str, price: u32, float: f64) -> Value {
    json!({
        "id": id, "type": "buy_now", "price": price, "state": "listed",
        "created_at": "2026-12-29T00:11:19.947654Z",
        "reference": {"base_price": 2_452, "float_factor": 0.98, "predicted_price": 2_413},
        "item": {
            "market_hash_name": REDLINE, "float_value": float, "paint_seed": 708,
            "icon_url": "abc_-1", "cs2_screenshot_id": "5800162351115152563", "low_rank": 3,
            "fade": {"seed": 1, "percentage": 97.05, "rank": 151, "type": "fade"},
            "blue_gem": {"backside_blue": 12.81, "playside_blue": 18.96},
            "stickers": [
                {"stickerId": 1, "slot": 2, "offset_x": -0.35, "offset_y": 0.01, "rotation": 9,
                 "wear": 0.47, "icon_url": "https://evil.example/x.png", "name": CROWN},
                {"stickerId": 2, "slot": 0, "name": "Sticker | Neu",
                 "icon_url": "https://community.akamai.steamstatic.com/economy/image/neu"},
            ],
            "keychains": [{"slot": 0, "name": "Charm | Lil' Ava", "icon_url": "ava"}],
        },
    })
}

fn query(order: FloatOrder) -> FloatQuery {
    FloatQuery {
        name: REDLINE.into(),
        order,
        min_float: Some(0.15),
        max_float: None,
        paint_seed: Some(708),
        max_price_cents: Some(5_000),
    }
}

async fn app_with(server: &MockServer, dir: &TempDir) -> App {
    write_catalog(dir.path());
    let mut market = fake("csfloat", &[(REDLINE, 2_000)]);
    market.info.access = MarketAccess::OptionalKey;
    let config = EngineConfig {
        csfloat_url: server.uri(),
        ..config(dir.path(), &[&Arc::new(market)])
    };
    open_at(config, Arc::default(), START).unwrap()
}

#[tokio::test]
async fn offers_need_a_key_and_carry_stickers_float_and_photo() {
    let (dir, away) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let server = MockServer::start().await;
    let odd = json!({"id": "x", "price": "teuer", "item": {}});
    let page = json!({"data": [row("11", 2_424, 0.151), odd], "cursor": "weiter"});
    Mock::given(method("GET"))
        .and(path("/listings"))
        .and(header("Authorization", "geheim"))
        .and(query_param("sort_by", "lowest_float"))
        .and(query_param("market_hash_name", REDLINE))
        .and(query_param("min_float", "0.15"))
        .and(query_param("paint_seed", "708"))
        .respond_with(ResponseTemplate::new(200).set_body_json(page))
        .expect(1)
        .mount(&server)
        .await;
    let app = app_with(&server, &dir).await;
    let lowest = || query(FloatOrder::LowestFloat);
    let refused = app.engine.float_offers(lowest()).await.unwrap_err();
    assert_eq!(refused.code, "needs_key");
    let key = Some("geheim".into());
    app.engine.set_market_key("csfloat", key).await.unwrap();

    let found = app.engine.float_offers(lowest()).await.unwrap();
    assert_eq!(found.pieces.len(), 1);
    assert!((START..START + MINUTE).contains(&found.loaded_at));
    let piece = &found.pieces[0];
    assert_eq!(piece.url, "https://csfloat.com/item/11");
    assert!(piece.price_cents < 2_424 && piece.usual_cents.unwrap() < piece.price_cents);
    assert_eq!((piece.float_value, piece.low_rank), (0.151, Some(3)));
    assert_eq!(
        (piece.fade_percent, piece.fade_rank),
        (Some(97.05), Some(151))
    );
    assert_eq!(piece.blue_front_percent, Some(18.96));
    let photo = "https://s.csfloat.com/m/5800162351115152563/playside.png?v=2";
    assert_eq!(piece.photo_url.as_deref(), Some(photo));
    let crown = &piece.stickers[0];
    assert_eq!((crown.scraped, &crown.image_url), (true, &None));
    let spot = StickerSpot {
        slot: 2,
        x: -0.35,
        y: 0.01,
        rotation: 9.0,
        wear: 0.47,
    };
    assert_eq!(crown.spot, Some(spot));
    let new = "https://community.akamai.steamstatic.com/economy/image/neu/360fx360f";
    assert_eq!(piece.stickers[1].image_url.as_deref(), Some(new));
    assert_eq!(piece.charm.as_deref(), Some("Charm | Lil' Ava"));

    let guest = guest_of(&app, &away);
    guest.engine.state().rates = app.engine.state().rates.clone();
    let shared = guest.engine.float_offers(lowest()).await.unwrap();
    assert_eq!(shared, found);

    for bad in [
        FloatQuery {
            max_float: Some(1.5),
            ..lowest()
        },
        FloatQuery {
            max_float: Some(0.1),
            ..lowest()
        },
        FloatQuery {
            paint_seed: Some(1_001),
            ..lowest()
        },
        FloatQuery {
            name: "Unbekannt".into(),
            ..lowest()
        },
    ] {
        let refused = app.engine.float_offers(bad).await.unwrap_err();
        assert_eq!(refused.code, "invalid_input");
    }
}

#[tokio::test]
async fn a_refused_key_and_a_busy_csfloat_are_told_apart() {
    let dir = tempfile::tempdir().unwrap();
    let server = MockServer::start().await;
    for (order, status) in [("newest", 429), ("most_recent", 429), ("best_deal", 403)] {
        Mock::given(query_param("sort_by", order))
            .respond_with(ResponseTemplate::new(status))
            .mount(&server)
            .await;
    }
    Mock::given(query_param("sort_by", "lowest_price"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{"neu": 1}])))
        .mount(&server)
        .await;
    let app = app_with(&server, &dir).await;
    let key = Some("alt".into());
    app.engine.set_market_key("csfloat", key).await.unwrap();
    for (order, code) in [
        (FloatOrder::BestDeal, "key_refused"),
        (FloatOrder::LowestPrice, "offline"),
        (FloatOrder::Newest, "rate_limited"),
    ] {
        let refused = app.engine.float_offers(query(order)).await.unwrap_err();
        assert_eq!(refused.code, code);
    }
    let best = query(FloatOrder::BestDeal);
    let paused = app.engine.float_offers(best.clone()).await.unwrap_err();
    assert_eq!(paused.code, "rate_limited");
    let key = Some("neu".into());
    app.engine.set_market_key("csfloat", key).await.unwrap();
    let refused = app.engine.float_offers(best).await.unwrap_err();
    assert_eq!(refused.code, "key_refused");
}

#[tokio::test]
async fn sales_are_asked_once_a_day_without_a_key() {
    let dir = tempfile::tempdir().unwrap();
    let server = MockServer::start().await;
    let mut sold = row("12", 2_000, 0.2);
    sold["sold_at"] = json!("2026-12-29T10:00:00Z");
    Mock::given(path(
        "/history/AK-47%20%7C%20Redline%20%28Field-Tested%29/sales",
    ))
    .respond_with(ResponseTemplate::new(200).set_body_json(json!([sold])))
    .expect(1)
    .mount(&server)
    .await;
    let app = app_with(&server, &dir).await;
    let first = app.engine.float_sales(REDLINE).await.unwrap();
    assert_eq!(first.pieces[0].at, Some(1_798_538_400_000));
    assert_eq!(app.engine.float_sales(REDLINE).await.unwrap(), first);
}

#[tokio::test]
async fn the_inventory_shows_stickers_with_their_place_and_the_name_tag() {
    let dir = tempfile::tempdir().unwrap();
    let app = app_with(&MockServer::start().await, &dir).await;
    let sticker = AppliedSticker {
        name: CROWN.into(),
        scraped: true,
    };
    app.owns(vec![OwnedItem {
        stickers: vec![sticker; 4],
        name_tag: Some("Der Boss".into()),
        inspect_url: Some(format!(
            "steam://run/730//+csgo_econ_action_preview%20{SCRAPED}"
        )),
        ..owned("1", REDLINE, 1)
    }]);
    let inventory = app.engine.get_inventory().await.unwrap();
    let item = &inventory.items[0];
    assert_eq!(item.name_tag.as_deref(), Some("Der Boss"));
    let spot = item.stickers[1].spot.unwrap();
    assert_eq!(spot.slot, 1);
    assert!((spot.wear - 0.729_83).abs() < 1e-4);
}

#[tokio::test]
async fn sticker_pictures_come_only_from_the_catalog() {
    let dir = tempfile::tempdir().unwrap();
    let server = MockServer::start().await;
    Mock::given(path("/crown.png"))
        .respond_with(ResponseTemplate::new(200).set_body_string("<html>"))
        .up_to_n_times(1)
        .mount(&server)
        .await;
    Mock::given(path("/crown.png"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(b"\x89PNG".to_vec()))
        .expect(1)
        .mount(&server)
        .await;
    write_catalog(dir.path());
    let file = dir.path().join("catalog.json");
    let mut catalog: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    for item in catalog["items"].as_array_mut().unwrap() {
        item["imageUrl"] = json!(format!("{}/crown.png", server.uri()));
    }
    std::fs::write(&file, catalog.to_string()).unwrap();
    let app = open_at(config(dir.path(), &[]), Arc::default(), START).unwrap();
    assert!(app.engine.sticker_picture(CROWN).await.is_err());
    for _ in 0..2 {
        let picture = app.engine.sticker_picture(CROWN).await.unwrap();
        assert_eq!(picture, b"\x89PNG");
    }
    for name in [REDLINE, "Sticker | Unbekannt", "../crown.png"] {
        assert!(app.engine.sticker_picture(name).await.is_err(), "{name}");
    }
}

#[tokio::test]
async fn a_busy_csfloat_is_left_alone_for_as_long_as_it_asks() {
    let dir = tempfile::tempdir().unwrap();
    let server = MockServer::start().await;
    let busy = ResponseTemplate::new(429).insert_header("retry-after", "600");
    Mock::given(method("GET"))
        .respond_with(busy)
        .expect(2)
        .mount(&server)
        .await;
    let app = app_with(&server, &dir).await;
    for name in [REDLINE, ASIIMOV] {
        let refused = app.engine.float_sales(name).await.unwrap_err();
        assert_eq!(refused.code, "rate_limited", "{name}");
    }
    app.clock_error.fetch_add(11 * MINUTE, Ordering::Relaxed);
    let refused = app.engine.float_sales(REDLINE).await.unwrap_err();
    assert_eq!(refused.code, "rate_limited");
}
