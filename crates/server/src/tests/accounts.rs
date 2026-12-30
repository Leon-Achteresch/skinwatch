use std::net::{Ipv4Addr, SocketAddr};

use async_trait::async_trait;
use futures::future::join_all;
use skinwatch_engine::{AccountArchive, AccountData, Engine, EngineConfig, EngineEvent, Secrets};
use tokio::sync::mpsc::unbounded_channel;

use super::*;
use crate::login::NEW_PER_ADDRESS;
use crate::{
    Accounts, Archives, CONNECTIONS_OF_GUESTS, LARGE_UPLOADS_OF_GUESTS, MatchSource,
    REQUESTS_PER_GUEST, Visitor, weakest,
};

pub const NEW: &str = "neu@example.org";

impl Setup {
    async fn register_as(&self, email: &str, password: &str) -> Response {
        self.post("/api/register")
            .json(&json!({ "email": email, "password": password, "deviceName": "Handy" }))
            .send()
            .await
            .unwrap()
    }

    pub async fn enter(&self, email: &str) -> String {
        let answer = self.log_in(email, PASSWORD).await;
        assert_eq!(answer.status(), StatusCode::OK);
        cookie(&answer).split(';').next().unwrap().to_owned()
    }

    pub async fn answer(&self, session: &str, command: &str, args: Value) -> Value {
        let answer = self.call(session, command, args).await;
        assert_eq!(answer.status(), StatusCode::OK, "{command}");
        answer.json().await.unwrap()
    }

    async fn upload_slowly(&self, session: &str) -> TcpStream {
        let request = format!(
            "POST /api/import_inventory HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\n\
             Cookie: {session}\r\nContent-Length: 100000\r\n\r\n{{"
        );
        let mut connection = TcpStream::connect(self.server.address()).await.unwrap();
        let _ = connection.write_all(request.as_bytes()).await;
        connection
    }
}

async fn sign_up_answers(supabase: &MockServer, answer: ResponseTemplate) {
    Mock::given(method("POST"))
        .and(path("/auth/v1/signup"))
        .and(header("apikey", "anon"))
        .respond_with(answer)
        .with_priority(1)
        .mount(supabase)
        .await;
}

fn new_account(id: &str, email: &str) -> ResponseTemplate {
    let user = json!({ "id": id, "email": email, "role": "authenticated" });
    ResponseTemplate::new(200).set_body_json(json!({ "access_token": "geheim", "user": user }))
}

pub fn refused(status: u16, code: &str) -> ResponseTemplate {
    let body = json!({ "code": status, "error_code": code, "msg": "No" });
    ResponseTemplate::new(status).set_body_json(body)
}

async fn asked(supabase: &MockServer) -> Vec<Value> {
    let requests = supabase.received_requests().await.unwrap();
    let requests = requests.iter();
    requests
        .map(|request| serde_json::from_slice(&request.body).unwrap())
        .collect()
}

#[tokio::test]
async fn a_new_account_is_signed_in_at_once_and_is_not_the_owner() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    sign_up_answers(&supabase, new_account(GUEST_ID, NEW)).await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let owner = setup.sign_in().await;
    let answer = setup
        .register_as(" neu@example.org ", "ein gutes Passwort")
        .await;
    assert_eq!(answer.status(), StatusCode::OK);
    let guest = cookie(&answer).split(';').next().unwrap().to_owned();
    let sent = asked(&supabase).await.pop().unwrap();
    assert_eq!(
        sent,
        json!({ "email": NEW, "password": "ein gutes Passwort" })
    );

    let own = setup.answer(&guest, "get_account", json!({})).await;
    assert_eq!(own["email"], NEW);
    let devices = own["devices"].as_array().unwrap();
    assert_eq!(devices.len(), 1);
    assert_eq!(devices[0]["name"], "Handy");
    assert!(!own.to_string().contains(GUEST_ID));
    let known = setup.answer(&owner, "get_account", json!({})).await;
    assert_eq!(known["email"], OWNER);
    assert_eq!(known["devices"].as_array().unwrap().len(), 1);

    setup.answer(&guest, "get_state", json!({})).await;
    setup.answer(&owner, "get_state", json!({})).await;
    let asked_by = setup.backend.asked_by.lock().unwrap().clone();
    assert_eq!(asked_by, [Some(GUEST_ID.to_owned()), None]);

    let prices = setup.post("/api/contribute").header("cookie", &guest);
    let answer = prices.body("x").send().await.unwrap();
    expect_error(answer, StatusCode::FORBIDDEN, "owner_only").await;
    assert!(setup.backend.delivered.lock().unwrap().is_empty());
}

#[tokio::test]
async fn nobody_signs_out_devices_of_another_account() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let owner = setup.sign_in().await;
    let guest = setup.enter("gast@example.org").await;
    let phone = setup.enter("gast@example.org").await;
    let id = |index: usize| json!({ "id": setup.server.devices()[index].id });

    let own = setup.answer(&guest, "remove_device", id(0)).await;
    assert_eq!(own["devices"].as_array().unwrap().len(), 2);
    let own = setup.answer(&owner, "remove_device", id(1)).await;
    assert_eq!(own["devices"].as_array().unwrap().len(), 1);
    assert_eq!(setup.server.devices().len(), 3);

    let own = setup.answer(&guest, "remove_device", id(2)).await;
    assert_eq!(own["devices"].as_array().unwrap().len(), 1);
    let gone = setup.call(&phone, "get_state", json!({})).await;
    expect_error(gone, StatusCode::UNAUTHORIZED, "unpaired").await;

    drop(setup);
    let setup = start(dir.path(), None).await;
    let own = setup.answer(&guest, "get_account", json!({})).await;
    assert_eq!(own["email"], "gast@example.org");
}

#[tokio::test]
async fn every_refusal_has_its_own_answer() {
    let dir = TempDir::new().unwrap();
    let good = "ein gutes Passwort";
    for (answer, status, code) in [
        (
            refused(422, "user_already_exists"),
            StatusCode::CONFLICT,
            "account_exists",
        ),
        (
            refused(422, "weak_password"),
            StatusCode::BAD_REQUEST,
            "weak_password",
        ),
        (
            refused(400, "validation_failed"),
            StatusCode::BAD_REQUEST,
            "invalid_email",
        ),
        (
            refused(422, "signup_disabled"),
            StatusCode::FORBIDDEN,
            "registration_closed",
        ),
        (
            refused(422, "etwas_neues"),
            StatusCode::FAILED_DEPENDENCY,
            "login_unavailable",
        ),
        (
            ResponseTemplate::new(200).set_body_json(json!({ "id": GUEST_ID, "email": NEW })),
            StatusCode::FAILED_DEPENDENCY,
            "login_unavailable",
        ),
        (
            new_account(OWNER_ID, "ich@example.org"),
            StatusCode::CONFLICT,
            "account_exists",
        ),
    ] {
        let supabase = MockServer::start().await;
        sign_up_answers(&supabase, answer).await;
        let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
        let answer = setup.register_as(NEW, good).await;
        assert!(!answer.headers().contains_key("set-cookie"));
        expect_error(answer, status, code).await;
        assert!(setup.server.devices().is_empty());
    }

    let supabase = MockServer::start().await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let long = "x".repeat(73);
    for (email, password, status, code) in [
        ("neu", good, StatusCode::BAD_REQUEST, "invalid_email"),
        (NEW, "kurz123", StatusCode::BAD_REQUEST, "weak_password"),
        (NEW, &long, StatusCode::BAD_REQUEST, "weak_password"),
        (
            "ICH@example.org",
            good,
            StatusCode::CONFLICT,
            "account_exists",
        ),
    ] {
        let answer = setup.register_as(email, password).await;
        expect_error(answer, status, code).await;
    }
    setup.backend.is_full.store(true, Ordering::Relaxed);
    let answer = setup.register_as(NEW, good).await;
    expect_error(answer, StatusCode::FORBIDDEN, "registration_closed").await;
    assert!(asked(&supabase).await.is_empty());
}

#[tokio::test]
async fn one_address_creates_only_a_few_accounts() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let answer = setup.register_as(NEW, "ein gutes Passwort").await;
    expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
    sign_up_answers(&supabase, new_account(GUEST_ID, NEW)).await;
    for _ in 0..NEW_PER_ADDRESS {
        let answer = setup.register_as(NEW, "ein gutes Passwort").await;
        assert_eq!(answer.status(), StatusCode::OK);
    }
    let answer = setup.register_as(NEW, "ein gutes Passwort").await;
    expect_error(answer, StatusCode::FORBIDDEN, "registration_closed").await;
    let answer = setup.register_as(NEW, "ein gutes Passwort").await;
    expect_error(answer, StatusCode::TOO_MANY_REQUESTS, "too_many_tries").await;
}

#[tokio::test]
async fn events_stay_in_their_account_and_streams_have_a_limit() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let owner = setup.sign_in().await;
    let (mac, phone) = (
        setup.enter("gast@example.org").await,
        setup.enter("gast@example.org").await,
    );
    let mut own = setup.stream(&owner).await;
    let mut first = setup.stream(&mac).await;
    let mut others = Vec::new();
    for _ in 0..MAX_STREAMS {
        others.push(setup.stream(&phone).await);
    }
    assert_eq!(next(&mut first).await, None);

    let send = |events: &broadcast::Sender<ServerEvent>, name: &str| {
        events.send(event(name, Value::Null)).unwrap();
    };
    send(&setup.backend.events_of_guests, "alert");
    send(&setup.events, "notice");
    assert_eq!(
        next(&mut own).await.as_deref(),
        Some("event: notice\ndata: null\n\n")
    );
    for stream in &mut others {
        assert_eq!(
            next(stream).await.as_deref(),
            Some("event: alert\ndata: null\n\n")
        );
    }
}

#[tokio::test]
async fn a_busy_guest_waits_and_the_owner_does_not() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let owner = setup.sign_in().await;
    let guest = setup.enter("gast@example.org").await;
    let requests = (0..2 * REQUESTS_PER_GUEST).map(|_| {
        let request = setup.post("/api/held").header("cookie", &guest);
        request.timeout(Duration::from_secs(1)).send()
    });
    for answer in join_all(requests).await {
        assert!(answer.unwrap_err().is_timeout());
    }
    let started = || setup.backend.asked_by.lock().unwrap().len();
    assert_eq!(started(), REQUESTS_PER_GUEST);
    setup.answer(&owner, "echo", json!({})).await;
    assert_eq!(started(), REQUESTS_PER_GUEST + 1);
    setup.backend.released.add_permits(REQUESTS_PER_GUEST);
    setup.answer(&guest, "echo", json!({})).await;
}

#[tokio::test]
async fn an_assistant_shares_the_turns_of_its_account() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let guest = setup.enter("gast@example.org").await;
    let created = setup
        .answer(&guest, "create_ai_key", json!({ "name": "Claude" }))
        .await;
    let key = created["token"].as_str().unwrap();
    let ask = || {
        let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "bargains", "arguments": {} } });
        let request = setup
            .client
            .post(format!("{}/mcp", setup.base))
            .bearer_auth(key);
        let request = request.header("accept", "application/json, text/event-stream");
        request
            .json(&body)
            .timeout(Duration::from_millis(500))
            .send()
    };
    for _ in 0..2 {
        for answer in join_all((0..REQUESTS_PER_GUEST).map(|_| ask())).await {
            assert!(answer.unwrap_err().is_timeout());
        }
    }
    let started = || setup.backend.asked_by.lock().unwrap().len();
    assert_eq!(started(), REQUESTS_PER_GUEST);
    setup.backend.released.add_permits(REQUESTS_PER_GUEST);
    setup.answer(&guest, "echo", json!({})).await;
}

#[tokio::test]
async fn guests_holding_every_connection_never_block_the_owner() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let user = json!({ "user": { "id": OWNER_ID, "email": "ich@example.org" } });
    let slow = ResponseTemplate::new(200).set_body_json(user);
    Mock::given(body_json(
        json!({ "email": "ich@example.org", "password": PASSWORD }),
    ))
    .respond_with(slow.set_delay(Duration::from_millis(100)))
    .with_priority(1)
    .mount(&supabase)
    .await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let owner = setup.sign_in().await;
    let guest = setup.enter("gast@example.org").await;
    let mut stream = setup.stream(&owner).await;
    let mut held = Vec::new();
    for _ in 0..2 * MAX_CONNECTIONS {
        held.push(setup.upload_slowly(&guest).await);
    }
    let request = |path: &str, args: Value| {
        Client::new()
            .post(format!("{}{path}", setup.base))
            .header(ORIGIN, &setup.base)
            .header("cookie", &owner)
            .timeout(Duration::from_secs(1))
            .json(&args)
            .send()
    };
    let answer = request("/api/get_state", json!({})).await.unwrap();
    assert_eq!(answer.status(), StatusCode::OK);

    let flood = async {
        loop {
            held.push(setup.upload_slowly(&guest).await);
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    };
    let login =
        json!({ "email": "ich@example.org", "password": PASSWORD, "deviceName": "Neuer Mac" });
    let answer = tokio::select! {
        () = flood => unreachable!(),
        answer = request("/api/login", login) => answer.unwrap(),
    };
    assert_eq!(answer.status(), StatusCode::OK);
    setup.events.send(event("alert", Value::Null)).unwrap();
    assert!(next(&mut stream).await.unwrap().starts_with("event: alert"));
}

#[test]
fn a_full_server_closes_the_connection_that_matters_least() {
    let owner = || Visitor::Owner;
    let stranger = || Visitor::Stranger;
    let guest = |name: &str| Visitor::Guest(name.into());
    assert_eq!(weakest(&[]), None);
    assert_eq!(weakest(&[owner(), owner()]), None);
    let mixed = [owner(), guest("a"), stranger(), stranger()];
    assert_eq!(weakest(&mixed), Some(2));
    let signed_in = [owner(), guest("a"), guest("b"), guest("b")];
    assert_eq!(weakest(&signed_in), Some(2));

    let mut full = vec![stranger(), guest("b")];
    full.extend(vec![guest("a"); CONNECTIONS_OF_GUESTS - 1]);
    assert_eq!(weakest(&full), Some(0));
    full.push(guest("b"));
    assert_eq!(weakest(&full), Some(2));
}

#[tokio::test]
async fn own_sign_ins_win_no_further_tries_for_the_password_of_the_owner() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    for _ in 0..TRIES_PER_ADDRESS {
        setup.enter("gast@example.org").await;
        let answer = setup.log_in("ich@example.org", "falsch").await;
        expect_error(answer, StatusCode::FORBIDDEN, "invalid_login").await;
    }
    for email in ["gast@example.org", "ich@example.org"] {
        let answer = setup.log_in(email, PASSWORD).await;
        expect_error(answer, StatusCode::TOO_MANY_REQUESTS, "too_many_tries").await;
    }
}

#[tokio::test]
async fn only_the_first_sessions_of_a_request_are_looked_up() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    let after = |wrong: usize| format!("{}{session}", "skinwatch_session=x; ".repeat(wrong));
    setup.answer(&after(3), "echo", json!({})).await;
    let answer = setup.call(&after(4), "echo", json!({})).await;
    expect_error(answer, StatusCode::UNAUTHORIZED, "unpaired").await;
}

#[tokio::test]
async fn slow_uploads_of_one_guest_do_not_hold_up_another() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let id = "00000000-0000-4000-8000-000000000003";
    sign_up_answers(&supabase, new_account(id, NEW)).await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let answer = setup.register_as(NEW, PASSWORD).await;
    let other = cookie(&answer).split(';').next().unwrap().to_owned();
    let slow = setup.enter("gast@example.org").await;
    let mut held = Vec::new();
    for _ in 0..=LARGE_UPLOADS_OF_GUESTS {
        held.push(setup.upload_slowly(&slow).await);
    }
    tokio::time::sleep(Duration::from_millis(100)).await;
    let request = setup.post("/api/import_inventory").header("cookie", &other);
    let request = request.json(&json!({})).timeout(Duration::from_secs(1));
    assert_eq!(request.send().await.unwrap().status(), StatusCode::OK);
}

#[tokio::test]
async fn large_uploads_of_guests_are_unpacked_one_after_the_other() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let owner = setup.sign_in().await;
    let guest = setup.enter("gast@example.org").await;
    let unpacking = setup.server.shared.unpack().await;
    let request = setup.post("/api/import_inventory").header("cookie", &guest);
    let request = request.json(&json!({})).timeout(Duration::from_millis(200));
    assert!(request.send().await.unwrap_err().is_timeout());
    setup.answer(&guest, "echo", json!({})).await;
    setup.answer(&owner, "import_inventory", json!({})).await;
    drop(unpacking);
    setup.answer(&guest, "import_inventory", json!({})).await;
}

#[tokio::test]
async fn a_text_that_would_fill_the_memory_is_refused() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let guest = setup.enter("gast@example.org").await;
    let send = |command: &str, body: String| {
        let request = setup.post(&format!("/api/{command}"));
        request.header("cookie", &guest).body(body).send()
    };
    let layers = format!("{}0{},", "{\"\":".repeat(124), "}".repeat(124));
    for (command, size) in [("import_inventory", 6 * 1024 * 1024), ("echo", 64 * 1024)] {
        let list = layers.repeat(size / layers.len() - 1);
        let answer = send(command, format!("{{\"a\":[{list}0]}}")).await.unwrap();
        expect_error(answer, StatusCode::PAYLOAD_TOO_LARGE, "too_large").await;
    }
    assert!(setup.backend.asked_by.lock().unwrap().is_empty());

    let page = include_str!("../../../steam/fixtures/inventory_context2.json");
    let quoted = json!(page).to_string();
    let export = quoted
        .trim_matches('"')
        .repeat(6 * 1024 * 1024 / quoted.len() - 1);
    let answer = send("import_inventory", format!("{{\"json\":\"{export}\"}}"));
    assert_eq!(answer.await.unwrap().status(), StatusCode::OK);
}

#[tokio::test]
async fn a_displaced_device_loses_its_stream() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let first = setup.enter("gast@example.org").await;
    let mut stream = setup.stream(&first).await;
    for _ in 0..20 {
        setup.enter("gast@example.org").await;
    }
    assert_eq!(setup.server.devices().len(), 20);
    assert_eq!(next(&mut stream).await, None);
}

#[tokio::test]
async fn an_account_rests_when_its_last_device_is_gone() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let closed = || setup.backend.closed.lock().unwrap().clone();
    let owner = setup.sign_in().await;
    let mac = setup.enter("gast@example.org").await;
    let phone = setup.enter("gast@example.org").await;
    setup.answer(&owner, "logout", json!({})).await;
    setup.answer(&mac, "logout", json!({})).await;
    assert!(closed().is_empty());
    let last = json!({ "id": setup.server.devices()[0].id });
    setup.answer(&phone, "remove_device", last).await;
    assert_eq!(closed(), [GUEST_ID]);
}

struct NoKeys;

impl Secrets for NoKeys {
    fn get(&self, _: &str) -> Result<Option<String>, EngineError> {
        Ok(None)
    }

    fn set(&self, _: &str, _: &str) -> Result<(), EngineError> {
        Ok(())
    }

    fn delete(&self, _: &str) -> Result<(), EngineError> {
        Ok(())
    }
}

pub struct Real {
    pub server: Server,
    pub accounts: Arc<Accounts>,
    main: Arc<Engine>,
    pub supabase: MockServer,
    pub client: Client,
}

struct Kept(Arc<Mutex<Vec<String>>>);

#[async_trait]
impl AccountArchive for Kept {
    async fn load(&self) -> Result<Option<AccountData>, EngineError> {
        Ok(None)
    }

    async fn save(&self, data: &AccountData) -> Result<(), EngineError> {
        let loadouts = data.loadouts.iter();
        *self.0.lock().unwrap() = loadouts.map(|loadout| loadout.name.clone()).collect();
        Ok(())
    }
}

impl Real {
    async fn start(data_dir: &Path) -> Self {
        Self::start_with(data_dir, None).await
    }

    pub async fn start_with(data_dir: &Path, archives: Option<Archives>) -> Self {
        Self::start_in(supabase().await, data_dir, archives).await
    }

    pub async fn start_in(
        supabase: MockServer,
        data_dir: &Path,
        archives: Option<Archives>,
    ) -> Self {
        Self::start_loading(supabase, data_dir, archives, None).await
    }

    pub async fn start_loading(
        supabase: MockServer,
        data_dir: &Path,
        archives: Option<Archives>,
        source: Option<Arc<dyn MatchSource>>,
    ) -> Self {
        let nowhere = "http://127.0.0.1:9";
        let steam = supabase.uri();
        let config = EngineConfig {
            rates_url: nowhere.into(),
            steam_url: source.as_ref().map_or(nowhere.into(), |_| steam),
            csfloat_url: nowhere.into(),
            averages_url: nowhere.into(),
            markets: Vec::new(),
            ..EngineConfig::new(data_dir.into())
        };
        let (sender, events) = unbounded_channel::<EngineEvent>();
        let main = Engine::open(config, Arc::new(NoKeys), sender).unwrap();
        let accounts = Accounts::new(Arc::clone(&main), events, data_dir, archives, source);
        let accounts = Arc::new(accounts);
        let config = ServerConfig {
            bind: SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
            data_dir: data_dir.into(),
            public_url: None,
            assets: Arc::new(|_| None),
            viewer_dir: None,
            login: super::accounts(&supabase.uri()),
        };
        let server = Server::start(config, Arc::clone(&accounts)).await.unwrap();
        Self {
            server,
            accounts,
            main,
            supabase,
            client: Client::new(),
        }
    }

    pub fn setup(&self) -> String {
        format!("http://{}", self.server.address())
    }

    fn in_use(&self) -> usize {
        Arc::strong_count(&self.main)
    }

    async fn rests(&self, unused: usize) {
        let resting = async {
            while self.in_use() > unused {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };
        timeout(Duration::from_secs(5), resting).await.unwrap();
    }

    pub async fn send(&self, session: &str, command: &str, args: Value) -> Response {
        let base = self.setup();
        self.client
            .post(format!("{base}/api/{command}"))
            .header(ORIGIN, &base)
            .header("cookie", session)
            .json(&args)
            .send()
            .await
            .unwrap()
    }

    pub async fn answer(&self, session: &str, command: &str, args: Value) -> Value {
        let answer = self.send(session, command, args).await;
        assert_eq!(answer.status(), StatusCode::OK, "{command}");
        answer.json().await.unwrap()
    }

    pub async fn enter(&self, email: &str) -> String {
        let args = json!({ "email": email, "password": PASSWORD, "deviceName": "Mac" });
        let answer = self.send("", "login", args).await;
        assert_eq!(answer.status(), StatusCode::OK);
        cookie(&answer).split(';').next().unwrap().to_owned()
    }

    pub async fn loadouts(&self, session: &str) -> Vec<String> {
        let found = self.answer(session, "list_loadouts", json!({})).await;
        let found = found.as_array().unwrap().iter();
        found
            .map(|loadout| loadout["name"].as_str().unwrap().to_owned())
            .collect()
    }

    pub async fn save(&self, session: &str, name: &str) {
        let places = [
            ("knife", 1),
            ("gloves", 1),
            ("agent", 1),
            ("zeus", 1),
            ("musicKit", 1),
            ("startPistol", 1),
            ("pistol", 4),
            ("midTier", 5),
            ("rifle", 5),
        ];
        let mut slots = Vec::new();
        for team in ["t", "ct"] {
            for (group, count) in places {
                let slot = json!({ "team": team, "group": group, "weapon": null, "skin": null });
                slots.extend(vec![slot; count]);
            }
        }
        let loadout = json!({ "id": null, "name": name, "budgetCents": null, "slots": slots });
        self.answer(session, "save_loadout", json!({ "loadout": loadout }))
            .await;
    }

    pub async fn stop(self) {
        self.server.stop().await;
        self.accounts.stop().await;
    }
}

#[tokio::test]
async fn every_account_has_its_own_lists_also_after_a_restart() {
    let dir = TempDir::new().unwrap();
    let running = Real::start(dir.path()).await;
    let owner = running.enter("ich@example.org").await;
    let guest = running.enter("gast@example.org").await;
    let base = running.setup();
    let stream = running.client.get(format!("{base}/api/events"));
    let mut stream = stream.header("cookie", &guest).send().await.unwrap();

    running.save(&owner, "Meins").await;
    running.save(&guest, "Vom Gast").await;
    assert_eq!(running.loadouts(&owner).await, ["Meins"]);
    assert_eq!(running.loadouts(&guest).await, ["Vom Gast"]);
    let told = async {
        loop {
            let chunk = next(&mut stream).await.unwrap();
            if chunk.starts_with("event: loadouts-updated") {
                return;
            }
        }
    };
    timeout(Duration::from_secs(5), told).await.unwrap();

    let state = running.answer(&owner, "get_state", json!({})).await;
    assert_eq!(state["isOwner"], true);
    let state = running.answer(&guest, "get_state", json!({})).await;
    assert_eq!(state["isOwner"], false);
    let refused = running.send(&guest, "price_demand", json!({})).await;
    expect_error(refused, StatusCode::FORBIDDEN, "owner_only").await;
    let folder = dir.path().join("accounts").join(GUEST_ID);
    assert!(folder.join("skinwatch.db").is_file());
    running.stop().await;

    let running = Real::start(dir.path()).await;
    running.accounts.wake(&running.server.devices()).await;
    assert_eq!(running.loadouts(&owner).await, ["Meins"]);
    assert_eq!(running.loadouts(&guest).await, ["Vom Gast"]);
    drop(running.supabase);
    running.server.stop().await;
    running.accounts.stop().await;
    running.main.shutdown();
}

#[tokio::test]
async fn an_account_without_devices_stops_and_finds_its_lists_again() {
    let dir = TempDir::new().unwrap();
    let running = Real::start(dir.path()).await;
    let unused = running.in_use();
    let guest = running.enter("gast@example.org").await;
    running.save(&guest, "Vom Gast").await;
    assert!(running.in_use() > unused);
    running.answer(&guest, "logout", json!({})).await;
    running.rests(unused).await;
    let guest = running.enter("gast@example.org").await;
    assert_eq!(running.loadouts(&guest).await, ["Vom Gast"]);
    running.stop().await;
}

#[tokio::test]
async fn signing_in_again_allows_no_further_requests_to_other_sites() {
    let dir = TempDir::new().unwrap();
    let running = Real::start(dir.path()).await;
    let unused = running.in_use();
    let guest = running.enter("gast@example.org").await;
    for _ in 0..15 {
        running.answer(&guest, "steam_begin_login", json!({})).await;
    }
    running.answer(&guest, "logout", json!({})).await;
    running.rests(unused).await;
    let guest = running.enter("gast@example.org").await;
    let refused = running.send(&guest, "steam_begin_login", json!({})).await;
    expect_error(refused, StatusCode::UNPROCESSABLE_ENTITY, "rate_limited").await;
}

#[tokio::test]
async fn a_request_that_ends_after_signing_out_is_refused() {
    let dir = TempDir::new().unwrap();
    let running = Real::start(dir.path()).await;
    let unused = running.in_use();
    let guest = running.enter("gast@example.org").await;
    let request = format!(
        "POST /api/get_state HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\n\
         Cookie: {guest}\r\nContent-Length: 5000\r\n\r\n{{"
    );
    let mut slow = TcpStream::connect(running.server.address()).await.unwrap();
    slow.write_all(request.as_bytes()).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    running.answer(&guest, "logout", json!({})).await;
    running.rests(unused).await;
    let rest = format!("{:>4999}", "}");
    slow.write_all(rest.as_bytes()).await.unwrap();
    let mut answer = [0; 12];
    slow.read_exact(&mut answer).await.unwrap();
    assert_eq!(&answer, b"HTTP/1.1 401");
    assert_eq!(running.in_use(), unused);
}

#[tokio::test]
async fn the_last_change_before_signing_out_is_kept() {
    let dir = TempDir::new().unwrap();
    let kept: Arc<Mutex<Vec<String>>> = Arc::default();
    let shelf = Arc::clone(&kept);
    let archives: Archives = Box::new(move |_| Arc::new(Kept(Arc::clone(&shelf))));
    let running = Real::start_with(dir.path(), Some(archives)).await;
    let unused = running.in_use();
    let guest = running.enter("gast@example.org").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    running.save(&guest, "Zuletzt").await;
    running.answer(&guest, "logout", json!({})).await;
    running.rests(unused).await;
    assert_eq!(*kept.lock().unwrap(), ["Zuletzt"]);
}

#[tokio::test]
async fn the_steam_answer_reaches_the_account_that_waits_for_it() {
    let dir = TempDir::new().unwrap();
    let running = Real::start(dir.path()).await;
    let owner = running.enter("ich@example.org").await;
    let guest = running.enter("gast@example.org").await;
    let own = running.answer(&owner, "steam_begin_login", json!({})).await;
    let begun = running.answer(&guest, "steam_begin_login", json!({})).await;
    let url = Url::parse(begun["url"].as_str().unwrap()).unwrap();
    let mut fields = url.query_pairs();
    let return_to = fields.find(|(name, _)| name == "openid.return_to").unwrap();
    let state = return_to.1.split_once('?').unwrap().1.to_owned();

    let back = format!(
        "{}/steam/return?{state}&openid.mode=cancel",
        running.setup()
    );
    let page = running.client.get(&back).send().await.unwrap();
    assert!(page.text().await.unwrap().contains("abgebrochen"));
    let refused = running
        .send(&guest, "steam_await_login", json!({ "id": begun["id"] }))
        .await;
    let refused: Value = refused.json().await.unwrap();
    assert_eq!(refused["code"], "login_cancelled");

    let open = running.send(&owner, "steam_await_login", json!({ "id": own["id"] }));
    assert!(timeout(Duration::from_millis(300), open).await.is_err());
    let again = running.client.get(&back).send().await.unwrap();
    assert_eq!(again.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_full_server_opens_no_further_account_but_keeps_the_known_ones() {
    let dir = TempDir::new().unwrap();
    let running = Real::start(dir.path()).await;
    let guest = running.enter("gast@example.org").await;
    running.save(&guest, "Vom Gast").await;
    for number in 0..99 {
        std::fs::create_dir(dir.path().join(format!("accounts/{number}"))).unwrap();
    }
    running.stop().await;

    let running = Real::start(dir.path()).await;
    assert_eq!(running.loadouts(&guest).await, ["Vom Gast"]);
    let user = new_account("00000000-0000-4000-8000-000000000003", NEW);
    running.supabase.reset().await;
    Mock::given(method("POST"))
        .respond_with(user)
        .mount(&running.supabase)
        .await;
    for command in ["register", "login"] {
        let args = json!({ "email": NEW, "password": PASSWORD, "deviceName": "Mac" });
        let refused = running.send("", command, args).await;
        expect_error(refused, StatusCode::FORBIDDEN, "registration_closed").await;
    }
    assert_eq!(running.server.devices().len(), 1);
}
