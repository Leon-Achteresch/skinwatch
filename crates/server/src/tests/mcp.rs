use reqwest::header::{AUTHORIZATION, WWW_AUTHENTICATE};

use super::accounts::Real;
use super::*;
use crate::devices::MOST_AI;

const MODERN: &str = "2026-07-28";
const BLUE: &str = "MP7 | Blue (Field-Tested)";
const PURPLE: &str = "MP9 | Purple (Field-Tested)";
const GLOVES: &str = "★ Driver Gloves | Racing Green (Field-Tested)";

fn write_catalog(dir: &Path) {
    let item = |name: &str, category: &str, color: &str| json!({ "name": name, "category": category, "rarityColor": color });
    let paint = json!({ "minFloat": 0.0, "maxFloat": 1.0, "paintIndex": 1, "collections": [0], "crates": [] });
    let catalog = json!({
        "items": [
            item(BLUE, "Maschinenpistole", "#4b69ff"),
            item(PURPLE, "Maschinenpistole", "#8847ff"),
            item(GLOVES, "Handschuhe", "#eb4b4b"),
        ],
        "phases": [],
        "skins": {
            "MP7 | Blue": paint,
            "MP9 | Purple": paint,
            "★ Driver Gloves | Racing Green": paint,
        },
        "bare": {},
        "sources": [{ "name": "The Prisma Collection", "imageUrl": null }],
    });
    std::fs::write(dir.join("catalog.json"), catalog.to_string()).unwrap();
}

struct Assistant {
    client: Client,
    url: String,
    key: String,
}

impl Assistant {
    async fn on(app: &Real, session: &str) -> Self {
        let created = app
            .answer(session, "create_ai_key", json!({ "name": "Claude" }))
            .await;
        Self {
            client: Client::new(),
            url: format!("{}/mcp", app.setup()),
            key: created["token"].as_str().unwrap().into(),
        }
    }

    fn post(&self, body: &Value) -> RequestBuilder {
        let request = self.client.post(&self.url).bearer_auth(&self.key);
        request
            .header("accept", "application/json, text/event-stream")
            .json(body)
    }

    async fn ask(&self, method: &str, params: Value) -> Value {
        let body = json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params });
        let answer = self.post(&body).send().await.unwrap();
        assert_eq!(answer.status(), StatusCode::OK, "{method}");
        let answer: Value = answer.json().await.unwrap();
        assert_eq!(
            (&answer["jsonrpc"], &answer["id"]),
            (&json!("2.0"), &json!(7))
        );
        answer
    }

    async fn try_use(&self, tool: &str, args: Value) -> (String, bool) {
        let params = json!({ "name": tool, "arguments": args });
        let answer = self.ask("tools/call", params).await;
        let result = &answer["result"];
        (
            result["content"][0]["text"].as_str().unwrap().to_owned(),
            result["isError"].as_bool().unwrap(),
        )
    }

    async fn pictures(&self, tool: &str, args: Value) -> Vec<(String, String)> {
        let params = json!({ "name": tool, "arguments": args });
        let answer = self.ask("tools/call", params).await;
        let content = answer["result"]["content"].as_array().unwrap();
        let pictures = content[1..].chunks(2).map(|pair| {
            assert_eq!(pair[1]["type"], "image");
            let part = |value: &Value| value.as_str().unwrap().to_owned();
            (part(&pair[0]["text"]), part(&pair[1]["data"]))
        });
        pictures.collect()
    }

    async fn using(&self, tool: &str, args: Value) -> Value {
        let (text, is_error) = self.try_use(tool, args).await;
        assert!(!is_error, "{tool}: {text}");
        serde_json::from_str(&text).unwrap()
    }
}

#[tokio::test]
async fn an_assistant_builds_what_the_account_then_sees() {
    let dir = TempDir::new().unwrap();
    write_catalog(dir.path());
    let app = Real::start_with(dir.path(), None).await;
    let owner = app.enter("ich@example.org").await;
    let guest = app.enter("gast@example.org").await;
    let assistant = Assistant::on(&app, &guest).await;

    let hello = json!({ "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "x", "version": "1" } });
    let greeted = assistant.ask("initialize", hello).await;
    assert_eq!(greeted["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(greeted["result"]["serverInfo"]["name"], "skinwatch");
    let started = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
    let started = assistant.post(&started).send().await.unwrap();
    assert_eq!(started.status(), StatusCode::ACCEPTED);
    let listed = assistant.ask("tools/list", json!({})).await;
    let tools = listed["result"]["tools"].as_array().unwrap();
    assert!(tools.iter().any(|tool| tool["name"] == "save_trade_up"));

    let found = assistant.using("search_skins", json!({ "query": "mp7 blue" }));
    let found = found.await;
    assert_eq!(
        (&found[0]["item"], &found[0]["rarity"]),
        (&json!(BLUE), &json!("Mil-Spec"))
    );
    let wish =
        json!({ "name": "Grün", "skins": [{ "name": BLUE, "team": "ct" }, { "name": GLOVES }] });
    let built = assistant.using("save_loadout", wish).await;
    assert_eq!(built["skins"].as_array().unwrap().len(), 3);
    let planned = json!({
        "name": "Blau zu Lila",
        "note": "Nur ein Ergebnis",
        "skins": [{ "name": BLUE, "quantity": 9 }, { "name": BLUE, "floatValue": 0.2 }],
    });
    let saved = assistant.using("save_trade_up", planned).await;
    assert_eq!(saved["contract"]["skins"][0]["quantity"], 9);

    assert_eq!(app.loadouts(&guest).await, ["Grün"]);
    let seen = app.answer(&guest, "list_trade_ups", json!({})).await;
    assert_eq!(
        (&seen[0]["name"], &seen[0]["byAi"], &seen[0]["note"]),
        (
            &json!("Blau zu Lila"),
            &json!(true),
            &json!("Nur ein Ergebnis")
        )
    );
    assert_eq!(seen[0]["picks"].as_array().unwrap().len(), 10);
    assert!(app.loadouts(&owner).await.is_empty());
    let own = app.answer(&owner, "list_trade_ups", json!({})).await;
    assert_eq!(own, json!([]));

    let changed = json!({
        "id": seen[0]["id"],
        "name": "Neu",
        "skins": [
            { "name": BLUE, "quantity": 4, "owned": true, "floatValue": 0.2 },
            { "name": BLUE, "quantity": 5, "floatValue": 0.2 },
            { "name": BLUE },
        ],
    });
    let changed = assistant.using("save_trade_up", changed).await;
    assert_eq!(changed["note"], "Nur ein Ergebnis");
    let skins = changed["contract"]["skins"].as_array().unwrap();
    let shown: Vec<_> = skins
        .iter()
        .map(|skin| (&skin["quantity"], skin.get("owned"), skin.get("floatValue")))
        .collect();
    let float = json!(0.2);
    assert_eq!(
        shown,
        [
            (&json!(4), Some(&json!(true)), Some(&float)),
            (&json!(5), None, Some(&float)),
            (&json!(1), None, None),
        ]
    );
    assert_eq!(skins[2]["estimatedFloat"], 0.265);

    let gone = json!({ "id": seen[0]["id"] });
    assistant.using("delete_trade_up", gone.clone()).await;
    let (text, is_error) = assistant.try_use("delete_trade_up", gone).await;
    assert!(is_error && !text.is_empty());
    let (text, is_error) = assistant.try_use("skin", json!({ "namen": 1 })).await;
    assert!(is_error && text.contains("name"));
    app.stop().await;
}

#[tokio::test]
async fn an_assistant_proposes_a_look_and_gets_the_answer() {
    let dir = TempDir::new().unwrap();
    write_catalog(dir.path());
    let app = Real::start_with(dir.path(), None).await;
    let stranger = app.enter("ich@example.org").await;
    let guest = app.enter("gast@example.org").await;
    let assistant = Assistant::on(&app, &guest).await;

    let look = json!({
        "name": "Grün",
        "note": "Passt zu den Handschuhen",
        "skins": [{ "name": BLUE, "floatValue": 0.2, "paintSeed": 7 }, { "name": PURPLE }, { "name": GLOVES }],
    });
    let tried = assistant.using("try_on", look).await;
    let id = tried["id"].clone();
    assert_eq!(
        (&tried["appOpen"], &tried["withoutPrice"]),
        (&json!(false), &json!(3))
    );
    let (text, is_error) = assistant
        .try_use(
            "try_on",
            json!({ "name": "x", "skins": [{ "name": "MP7 | Erfunden" }] }),
        )
        .await;
    assert!(is_error && text.contains("Erfunden"));

    let seen = app.answer(&guest, "list_looks", json!({})).await;
    assert_eq!(
        (&seen[0]["author"], &seen[0]["note"]),
        (&json!("Claude"), &json!("Passt zu den Handschuhen"))
    );
    let foreign = app.answer(&stranger, "list_looks", json!({})).await;
    assert_eq!(foreign, json!([]));

    let asked = json!({ "id": id, "seconds": 30 });
    let answer = json!({
        "id": id,
        "updatedAt": seen[0]["updatedAt"],
        "liked": null,
        "comment": "Bitte ruhiger",
        "pieces": [
            { "name": BLUE, "liked": true, "comment": null },
            { "name": PURPLE, "liked": false, "comment": "Zu lila" },
        ],
    });
    let (waited, _) = tokio::join!(assistant.using("wait_for_answer", asked), async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        app.answer(&guest, "answer_look", json!({ "answer": answer }))
            .await
    });
    assert_eq!(waited["answered"], true);
    assert_eq!(waited["suggestion"]["comment"], "Bitte ruhiger");
    let known = assistant.using("suggestions", json!({})).await;
    assert_eq!(
        known["taste"],
        json!({ "liked": [{ "name": BLUE }], "disliked": [{ "name": PURPLE, "comment": "Zu lila" }] })
    );

    let shown = &app.answer(&guest, "list_looks", json!({})).await[0];
    let picture = json!({
        "id": id,
        "version": shown["answeredAt"],
        "weapon": BLUE,
        "picture": "data:image/jpeg;base64,/9j/4AAQ",
    });
    app.answer(&guest, "save_look_picture", picture).await;
    assert_eq!(
        assistant.pictures("look_at", json!({ "id": id })).await,
        [(BLUE.to_owned(), "/9j/4AAQ".to_owned())]
    );
    let other = json!({ "id": id, "weapon": "MP9" });
    assert!(assistant.pictures("look_at", other).await.is_empty());

    let again =
        json!({ "id": id, "name": "Grün 2", "skins": [{ "name": BLUE }, { "name": GLOVES }] });
    let again = assistant.using("try_on", again).await;
    assert_eq!(again["skins"][0]["liked"], true);
    let known = assistant.using("suggestions", json!({})).await;
    assert_eq!(
        known["taste"]["disliked"],
        json!([{ "name": PURPLE, "comment": "Zu lila" }])
    );
    let pending = json!({ "id": id, "seconds": 1 });
    assert_eq!(
        assistant.using("wait_for_answer", pending).await["answered"],
        false
    );
    assistant
        .using("remove_suggestion", json!({ "id": id }))
        .await;
    let (_, is_error) = assistant.try_use("look_at", json!({ "id": id })).await;
    assert!(is_error);
    app.stop().await;
}

#[tokio::test]
async fn waiting_is_limited_and_ends_when_the_client_leaves() {
    let dir = TempDir::new().unwrap();
    write_catalog(dir.path());
    let app = Real::start_with(dir.path(), None).await;
    let guest = app.enter("gast@example.org").await;
    let assistant = Assistant::on(&app, &guest).await;
    let look = json!({ "name": "Blau", "skins": [{ "name": BLUE }] });
    let id = assistant.using("try_on", look).await["id"].clone();
    let params = json!({ "name": "wait_for_answer", "arguments": { "id": id, "seconds": 45 } });
    let body = json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": params });
    let waiting: Vec<_> = (0..3)
        .map(|_| tokio::spawn(assistant.post(&body).send()))
        .collect();
    tokio::time::sleep(Duration::from_millis(500)).await;
    let short = json!({ "id": id, "seconds": 0 });
    let (text, is_error) = assistant.try_use("wait_for_answer", short.clone()).await;
    assert!(is_error && text.contains("gleichzeitig"), "{text}");
    for wait in waiting {
        wait.abort();
    }
    let mut is_free = false;
    for _ in 0..50 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        is_free = !assistant.try_use("wait_for_answer", short.clone()).await.1;
        if is_free {
            break;
        }
    }
    assert!(is_free);
    let wrong = json!({ "name": "single_pieces", "arguments": "x" });
    let refused = assistant.ask("tools/call", wrong).await;
    assert_eq!(refused["error"]["code"], -32602);
    app.stop().await;
}

#[tokio::test]
async fn an_assistant_asks_for_prices_sites_and_colours() {
    let dir = TempDir::new().unwrap();
    write_catalog(dir.path());
    let app = Real::start_with(dir.path(), None).await;
    let guest = app.enter("gast@example.org").await;
    let assistant = Assistant::on(&app, &guest).await;
    assert_eq!(assistant.using("sites", json!({})).await, json!([]));
    let (_, is_error) = assistant
        .try_use("set_site", json!({ "id": "fremd", "registered": true }))
        .await;
    assert!(is_error);
    for (tool, args) in [
        ("prices", json!({ "name": BLUE })),
        ("price_history", json!({ "name": BLUE })),
        (
            "matching_skins",
            json!({ "place": "MP7", "colors": ["#4b69ff"] }),
        ),
        ("one_site", json!({ "buy": [BLUE], "sell": [PURPLE] })),
        ("one_site", json!({})),
    ] {
        assistant.using(tool, args).await;
    }
    app.stop().await;
}

#[tokio::test]
async fn every_reading_tool_answers_an_empty_account() {
    let dir = TempDir::new().unwrap();
    write_catalog(dir.path());
    let app = Real::start_with(dir.path(), None).await;
    let guest = app.enter("gast@example.org").await;
    let assistant = Assistant::on(&app, &guest).await;
    let overview = assistant.using("overview", json!({})).await;
    assert_eq!(overview["tradeUps"], 0);
    for (tool, args) in [
        ("bargains", json!({})),
        ("watchlist", json!({})),
        ("loadouts", json!({})),
        ("find_trade_ups", json!({ "maxCostCents": 5000 })),
        ("trade_ups", json!({})),
        ("cases", json!({ "prices": "markets" })),
    ] {
        assert_eq!(assistant.using(tool, args).await, json!([]), "{tool}");
    }
    assert_eq!(assistant.using("matches", json!({})).await["all"], 0);
    assert_eq!(
        assistant.using("skin", json!({ "name": BLUE })).await["name"],
        BLUE
    );
    let places = [("MP7", 1), ("gloves", 1), ("knife", 0)];
    for (place, count) in places {
        let found = assistant.using("loadout_options", json!({ "place": place }));
        let found = found.await;
        assert_eq!(found["found"], count, "{place}");
        assert_eq!(found["skins"][0].get("rarity").is_some(), place == "MP7");
    }
    let skins = json!([{ "name": BLUE, "quantity": 10 }]);
    let checked = assistant.using("check_trade_up", json!({ "skins": skins }));
    assert_eq!(checked.await["outcomes"].as_array().unwrap().len(), 1);
    assistant.using("craft_skin", json!({ "name": BLUE })).await;
    let wish = json!({ "side": "buy", "name": BLUE, "quantity": 2, "targetCents": 100 });
    let watched = assistant.using("watch_skin", wish).await;
    let wish = json!({ "side": "buy", "name": BLUE, "targetCents": 90 });
    assert_eq!(assistant.using("watch_skin", wish).await["quantity"], 2);
    let entries = app.answer(&guest, "list_entries", json!({})).await;
    assert_eq!(entries.as_array().unwrap().len(), 1);
    assert_eq!(
        (&entries[0]["id"], &entries[0]["targetCents"]),
        (&watched["id"], &json!(90))
    );
    assistant.using("trade_plan", json!({})).await;
    assistant
        .using("unwatch_skin", json!({ "id": watched["id"] }))
        .await;
    app.stop().await;
}

#[tokio::test]
async fn a_key_opens_only_the_assistants_door_until_it_is_removed() {
    let dir = TempDir::new().unwrap();
    let app = Real::start_with(dir.path(), None).await;
    let session = app.enter("gast@example.org").await;
    let assistant = Assistant::on(&app, &session).await;
    let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });

    let as_cookie = format!("skinwatch_session={}", assistant.key);
    let refused = app.send(&as_cookie, "list_loadouts", json!({})).await;
    assert_eq!(refused.status(), StatusCode::UNAUTHORIZED);
    let token = session.split_once('=').unwrap().1;
    for wrong in [token, "skinwatch_00", ""] {
        let request = assistant.client.post(&assistant.url).bearer_auth(wrong);
        let refused = request.json(&ping).send().await.unwrap();
        assert_eq!(refused.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(refused.headers()[WWW_AUTHENTICATE], "Bearer");
    }
    let by_cookie = assistant
        .client
        .post(&assistant.url)
        .header("cookie", &session);
    let refused = by_cookie.json(&ping).send().await.unwrap();
    assert_eq!(refused.status(), StatusCode::UNAUTHORIZED);
    let foreign = assistant.post(&ping).header(ORIGIN, "https://evil.example");
    let refused = foreign.send().await.unwrap();
    expect_error(refused, StatusCode::FORBIDDEN, "wrong_origin").await;
    let read = assistant.client.get(&assistant.url);
    let read = read.header(AUTHORIZATION, format!("Bearer {}", assistant.key));
    assert_eq!(
        read.send().await.unwrap().status(),
        StatusCode::METHOD_NOT_ALLOWED
    );

    let known = app.answer(&session, "get_account", json!({})).await;
    let devices = known["devices"].as_array().unwrap();
    let ai: Vec<_> = devices
        .iter()
        .filter(|device| device["ai"] == true)
        .collect();
    assert_eq!(
        (devices.len(), ai.len(), &ai[0]["name"]),
        (2, 1, &json!("Claude"))
    );
    assert!(!known.to_string().contains(&assistant.key));
    assert_eq!(
        assistant.post(&ping).send().await.unwrap().status(),
        StatusCode::OK
    );
    let id = json!({ "id": ai[0]["id"] });
    app.answer(&session, "remove_device", id).await;
    let refused = assistant.post(&ping).send().await.unwrap();
    assert_eq!(refused.status(), StatusCode::UNAUTHORIZED);

    let name = json!({ "name": "Codex" });
    for _ in 0..MOST_AI {
        app.answer(&session, "create_ai_key", name.clone()).await;
    }
    let full = app.send(&session, "create_ai_key", name).await;
    expect_error(full, StatusCode::BAD_REQUEST, "invalid_input").await;
    app.stop().await;
}

#[tokio::test]
async fn both_eras_of_the_protocol_are_spoken() {
    let dir = TempDir::new().unwrap();
    let app = Real::start_with(dir.path(), None).await;
    let session = app.enter("ich@example.org").await;
    let assistant = Assistant::on(&app, &session).await;
    let body = |method: &str, version: &str| {
        let params = json!({ "name": "loadouts", "arguments": {}, "_meta": { "io.modelcontextprotocol/protocolVersion": version } });
        json!({ "jsonrpc": "2.0", "id": "a", "method": method, "params": params })
    };
    let modern = |method: &'static str, version: &str| {
        let request = assistant.post(&body(method, version));
        let request = request.header("mcp-protocol-version", version);
        request
            .header("mcp-method", method)
            .header("mcp-name", "loadouts")
    };
    let read = async |request: RequestBuilder| {
        let answer = request.send().await.unwrap();
        (answer.status(), answer.json::<Value>().await.unwrap())
    };

    let (status, answer) = read(modern("server/discover", MODERN)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(answer["id"], "a");
    assert_eq!(answer["result"]["supportedVersions"][0], MODERN);
    let (_, answer) = read(modern("tools/call", MODERN)).await;
    assert_eq!(answer["result"]["resultType"], "complete");
    assert_eq!(answer["result"]["content"][0]["text"], "[]");
    let (status, answer) = read(modern("initialize", MODERN)).await;
    assert_eq!(
        (status, &answer["error"]["code"]),
        (StatusCode::NOT_FOUND, &json!(-32601))
    );
    let (status, answer) = read(modern("tools/list", "2099-01-01")).await;
    assert_eq!(
        (status, &answer["error"]["code"]),
        (StatusCode::BAD_REQUEST, &json!(-32022))
    );
    assert_eq!(answer["error"]["data"]["requested"], "2099-01-01");
    let (status, answer) = read(assistant.post(&body("tools/call", MODERN))).await;
    assert_eq!(
        (status, &answer["error"]["code"]),
        (StatusCode::BAD_REQUEST, &json!(-32020))
    );

    let greeted = assistant.ask("initialize", json!({ "protocolVersion": "2030-01-01" }));
    assert_eq!(greeted.await["result"]["protocolVersion"], "2025-11-25");
    let unknown = assistant.ask("resources/list", json!({})).await;
    assert_eq!(unknown["error"]["code"], -32601);
    let unknown = assistant.ask("tools/call", json!({ "name": "buy" })).await;
    assert_eq!(unknown["error"]["code"], -32602);
    let broken = assistant
        .client
        .post(&assistant.url)
        .bearer_auth(&assistant.key);
    let (status, answer) = read(broken.body("{")).await;
    assert_eq!(
        (status, &answer["error"]["code"]),
        (StatusCode::BAD_REQUEST, &json!(-32700))
    );
    app.stop().await;
}

#[tokio::test]
async fn an_assistant_studies_a_match_and_leaves_a_review() {
    let dir = TempDir::new().unwrap();
    write_catalog(dir.path());
    let app = Real::start_with(dir.path(), None).await;
    let guest = app.enter("gast@example.org").await;
    let assistant = Assistant::on(&app, &guest).await;
    let report: Value =
        serde_json::from_str(include_str!("../../../matches/tests/sample.json")).unwrap();
    let draft = json!({ "report": report, "replay": null, "playedAt": null, "reference": false, "title": null });
    app.answer(&guest, "save_match", json!({ "match": draft }))
        .await;
    let id = "5a3b1e00";
    let choice = json!({ "id": id, "player": 0 });
    app.answer(&guest, "set_match_player", choice).await;
    for (tool, args) in [
        ("match_report", json!({ "id": id })),
        ("match_round", json!({ "id": id, "round": 2 })),
        ("match_moments", json!({ "id": id })),
        ("match_players", json!({ "id": id })),
        ("match_kills", json!({ "id": id, "player": "all" })),
        ("match_kills", json!({ "only": "deaths" })),
        ("training", json!({})),
        ("compare_with_pros", json!({ "map": "de_mirage" })),
        ("grenades", json!({ "map": "de_mirage" })),
        ("cs_knowledge", json!({})),
    ] {
        let answer = assistant.using(tool, args).await;
        assert!(!answer.is_null(), "{tool}");
    }
    let (_, is_error) = assistant
        .try_use("match_round", json!({ "id": id, "round": 9 }))
        .await;
    assert!(is_error);
    let note =
        json!({ "round": 2, "second": 20, "title": "Allein", "text": "Warte auf dein Team." });
    let review =
        json!({ "id": id, "summary": "Gut gezielt.", "notes": [note], "drills": ["Prefire"] });
    assistant.using("save_match_review", review).await;
    let saved = app.answer(&guest, "get_match", json!({ "id": id })).await;
    assert_eq!(saved["review"]["notes"][0]["title"], "Allein");
    let other = app.enter("ich@example.org").await;
    let theirs = app.answer(&other, "list_matches", json!({})).await;
    assert_eq!(theirs, json!([]));
    app.stop().await;
}
