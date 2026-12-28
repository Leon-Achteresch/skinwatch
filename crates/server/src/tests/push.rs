use skinwatch_core::message::Message;
use skinwatch_core::now_ms;
use skinwatch_core::types::AlertKind;
use skinwatch_engine::{AccountArchive, AccountData};

use super::accounts::Real;
use super::*;
use crate::push::TESTS_PER_DEVICE;
use crate::push::tests::{open, target};

const GOOGLE: &str = "https://fcm.googleapis.com/fcm/send/ganz-geheim";
const PATIENCE: Duration = Duration::from_secs(30);

async fn push_service(answer: ResponseTemplate) -> MockServer {
    let service = MockServer::start().await;
    Mock::given(method("POST"))
        .respond_with(answer)
        .mount(&service)
        .await;
    service
}

async fn arrived(service: &MockServer, count: usize) -> Vec<(String, Value)> {
    let received = async {
        loop {
            let requests = service.received_requests().await.unwrap();
            if requests.len() >= count {
                return requests;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    };
    let received = timeout(PATIENCE, received).await.unwrap();
    assert_eq!(received.len(), count);
    received
        .iter()
        .map(|request| (request.url.path().to_owned(), open(&request.body)))
        .collect()
}

fn letter(title: &str) -> Message {
    Message {
        kind: AlertKind::Goal,
        title: title.into(),
        body: "Kilowatt Case".into(),
        tag: title.into(),
        item: Some("Kilowatt Case".into()),
        view: None,
    }
}

fn switch_on(server: &Server, device: usize, endpoint: &str) {
    let id = server.devices()[device].id.clone();
    let mut devices = server.shared.devices();
    devices.set_target(&id, Some(target(endpoint))).unwrap();
}

impl Setup {
    fn tell(&self, guest: Option<&str>, title: &str) {
        let letter = (guest.map(str::to_owned), letter(title));
        self.backend.messages.send(letter).unwrap();
    }

    async fn command(&self, session: &str, command: &str, args: Value) -> Value {
        let answer = self.call(session, command, args).await;
        assert_eq!(answer.status(), StatusCode::OK, "{command}");
        answer.json().await.unwrap()
    }

    async fn switched_on(&self, session: &str) -> Vec<bool> {
        let account = self.command(session, "get_account", json!({})).await;
        let devices = account["devices"].as_array().unwrap().iter();
        devices
            .map(|device| device["push"].as_bool().unwrap())
            .collect()
    }
}

#[tokio::test]
async fn a_browser_switches_messages_on_and_off_and_nobody_sees_its_address() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let mac = setup.sign_in().await;
    let phone = setup.sign_in().await;
    for command in [
        "push_key",
        "push_subscribe",
        "push_unsubscribe",
        "push_test",
    ] {
        let refused = setup.call("", command, json!({})).await;
        expect_error(refused, StatusCode::UNAUTHORIZED, "unpaired").await;
    }
    let key = setup.command(&mac, "push_key", json!({})).await;
    assert_eq!(key["key"].as_str().unwrap().len(), 87);

    let args = json!({ "target": target(GOOGLE) });
    let account = setup.command(&phone, "push_subscribe", args).await;
    let shown = account.to_string();
    assert!(!shown.contains("geheim") && !shown.contains(&target("").auth));
    assert_eq!(setup.switched_on(&mac).await, [false, true]);

    let elsewhere = json!({ "target": target("https://example.org/abc") });
    let refused = setup.call(&mac, "push_subscribe", elsewhere).await;
    expect_error(refused, StatusCode::FORBIDDEN, "unsupported").await;
    for odd in [json!({}), json!({ "target": target("http://localhost/") })] {
        let refused = setup.call(&mac, "push_subscribe", odd).await;
        expect_error(refused, StatusCode::BAD_REQUEST, "invalid_input").await;
    }

    drop(setup);
    let setup = start(dir.path(), None).await;
    assert_eq!(setup.switched_on(&mac).await, [false, true]);
    assert_eq!(setup.command(&mac, "push_key", json!({})).await, key);
    setup.command(&phone, "push_unsubscribe", json!({})).await;
    assert_eq!(setup.switched_on(&mac).await, [false, false]);
    let stored = std::fs::read_to_string(dir.path().join("devices.json"));
    assert!(!stored.unwrap().contains("geheim"));
}

#[tokio::test]
async fn messages_reach_only_the_devices_of_their_account() {
    let dir = TempDir::new().unwrap();
    let service = push_service(ResponseTemplate::new(201)).await;
    let setup = start(dir.path(), None).await;
    setup.sign_in().await;
    let guest = setup.log_in("gast@example.org", PASSWORD).await;
    let guest = cookie(&guest).split(';').next().unwrap().to_owned();
    switch_on(&setup.server, 0, &format!("{}/betreiber", service.uri()));
    switch_on(&setup.server, 1, &format!("{}/gast", service.uri()));

    setup.tell(Some(GUEST_ID), "Für den Gast");
    let received = arrived(&service, 1).await;
    assert_eq!(received[0].0, "/gast");
    assert_eq!(received[0].1["title"], "Für den Gast");
    assert_eq!(received[0].1["item"], "Kilowatt Case");

    setup.tell(None, "Für den Betreiber");
    let received = arrived(&service, 2).await;
    assert_eq!(received[1].0, "/betreiber");
    assert_eq!(received[1].1["title"], "Für den Betreiber");

    setup.command(&guest, "logout", json!({})).await;
    setup.tell(Some(GUEST_ID), "Zu spät");
    setup.tell(Some("fremd"), "Unbekannt");
    setup.tell(None, "Noch eine");
    let received = arrived(&service, 3).await;
    assert_eq!(received[2].1["title"], "Noch eine");
}

#[tokio::test]
async fn the_same_browser_gets_messages_of_one_account_only() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let owner = setup.sign_in().await;
    let guest = setup.log_in("gast@example.org", PASSWORD).await;
    let guest = cookie(&guest).split(';').next().unwrap().to_owned();
    let args = json!({ "target": target(GOOGLE) });
    setup.command(&owner, "push_subscribe", args.clone()).await;
    assert_eq!(setup.switched_on(&owner).await, [true]);
    setup.command(&guest, "push_subscribe", args).await;
    assert_eq!(setup.switched_on(&owner).await, [false]);
    assert_eq!(setup.switched_on(&guest).await, [true]);
}

#[tokio::test]
async fn a_gone_browser_is_forgotten_and_a_broken_service_is_not() {
    let dir = TempDir::new().unwrap();
    let gone = push_service(ResponseTemplate::new(410)).await;
    let broken = push_service(ResponseTemplate::new(500)).await;
    let slow = ResponseTemplate::new(201).set_delay(Duration::from_secs(60));
    let slow = push_service(slow).await;
    let healthy = push_service(ResponseTemplate::new(201)).await;
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    for _ in 1..4 {
        setup.sign_in().await;
    }
    for (device, service) in [&gone, &broken, &slow, &healthy].into_iter().enumerate() {
        switch_on(&setup.server, device, &format!("{}/x", service.uri()));
    }
    setup.tell(None, "Eins");
    arrived(&healthy, 1).await;
    let forgotten = async {
        while setup.switched_on(&session).await[0] {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    };
    timeout(PATIENCE, forgotten).await.unwrap();
    assert_eq!(setup.switched_on(&session).await, [false, true, true, true]);
    setup.tell(None, "Zwei");
    arrived(&healthy, 2).await;
    arrived(&broken, 2).await;
    arrived(&gone, 1).await;
}

#[tokio::test]
async fn a_test_message_goes_to_the_own_device_and_has_a_limit() {
    let dir = TempDir::new().unwrap();
    let service = push_service(ResponseTemplate::new(201)).await;
    let setup = start(dir.path(), None).await;
    let mac = setup.sign_in().await;
    let phone = setup.sign_in().await;
    switch_on(&setup.server, 0, &format!("{}/mac", service.uri()));
    let refused = setup.call(&phone, "push_test", json!({})).await;
    expect_error(refused, StatusCode::UNPROCESSABLE_ENTITY, "push_failed").await;

    switch_on(&setup.server, 1, &format!("{}/handy", service.uri()));
    let answer = setup.command(&phone, "push_test", json!({})).await;
    assert_eq!(answer, Value::Null);
    let received = arrived(&service, 1).await;
    assert_eq!(received[0].0, "/handy");
    assert_eq!(received[0].1["title"], "Mitteilungen sind an");

    for _ in 1..TESTS_PER_DEVICE {
        setup.command(&phone, "push_test", json!({})).await;
    }
    let refused = setup.call(&phone, "push_test", json!({})).await;
    expect_error(refused, StatusCode::UNPROCESSABLE_ENTITY, "too_many_tries").await;
    setup.command(&mac, "push_test", json!({})).await;

    let gone = push_service(ResponseTemplate::new(404)).await;
    switch_on(&setup.server, 0, &format!("{}/mac", gone.uri()));
    let refused = setup.call(&mac, "push_test", json!({})).await;
    expect_error(refused, StatusCode::UNPROCESSABLE_ENTITY, "push_failed").await;
    assert_eq!(setup.switched_on(&mac).await, [false, true]);
}

#[tokio::test]
async fn a_new_key_makes_the_old_addresses_worthless() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    switch_on(&setup.server, 0, GOOGLE);
    drop(setup);
    std::fs::remove_file(dir.path().join("push.key")).unwrap();
    let setup = start(dir.path(), None).await;
    assert_eq!(setup.switched_on(&session).await, [false]);
}

struct Known(Value);

#[async_trait::async_trait]
impl AccountArchive for Known {
    async fn load(&self) -> Result<Option<AccountData>, EngineError> {
        Ok(serde_json::from_value(self.0.clone()).unwrap())
    }

    async fn save(&self, _data: &AccountData) -> Result<(), EngineError> {
        Ok(())
    }
}

#[tokio::test]
async fn an_opened_lock_of_a_guest_is_told_to_the_guest_alone() {
    let dir = TempDir::new().unwrap();
    let service = push_service(ResponseTemplate::new(201)).await;
    let item = json!({
        "asset_id": "1", "name": "Kilowatt Case", "image_url": null, "quantity": 1,
        "marketable": true, "tradable": true, "tradable_after": now_ms() - 60_000,
        "float_value": null, "paint_seed": null, "inspect_url": null,
    });
    let owned = json!({ "items": [item], "hidden_count": 0 });
    let data = json!({
        "steam": { "steamId": "76561198000000000", "name": "Gast", "avatarUrl": null, "verified": true },
        "inventory": { "steam_id": "76561198000000000", "fetched_at": now_ms(), "owned": owned },
    });
    let archives =
        Box::new(move |_: &str| -> Arc<dyn AccountArchive> { Arc::new(Known(data.clone())) });
    let running = Real::start_with(dir.path(), Some(archives)).await;
    let owner = running.enter("ich@example.org").await;
    let guest = running.enter("gast@example.org").await;
    switch_on(&running.server, 0, &format!("{}/betreiber", service.uri()));
    switch_on(&running.server, 1, &format!("{}/gast", service.uri()));
    running.answer(&owner, "get_state", json!({})).await;
    running.answer(&guest, "get_state", json!({})).await;

    let received = arrived(&service, 1).await;
    assert_eq!(received[0].0, "/gast");
    assert_eq!(received[0].1["title"], "1 Skin ist frei");
    assert_eq!(received[0].1["item"], "Kilowatt Case");
    running.stop().await;
    arrived(&service, 1).await;
}
