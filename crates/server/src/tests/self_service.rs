use std::collections::HashMap;
use std::sync::atomic::AtomicUsize;
use std::time::Instant;

use futures::future::join;
use skinwatch_core::now_ms;
use skinwatch_engine::{AccountArchive, AccountData};
use wiremock::matchers::{any, path_regex};
use wiremock::{Request, Respond};

use super::accounts::{NEW, Real, refused};
use super::*;
use crate::Archives;
use crate::login::TRIES_PER_ACCOUNT;
use crate::push::tests::target;

const GUEST: &str = "gast@example.org";
const OTHER: &str = "andere@example.org";
const OTHER_ID: &str = "00000000-0000-4000-8000-000000000003";
const NEXT: &str = "ein neues Passwort";
const LEAKED: &str = "password123";
const WRONG_CODE: &str = "ABCD-EFGH-JKLM-NPQR";
const PATIENCE: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, PartialEq)]
struct Person {
    id: &'static str,
    email: String,
    password: String,
}

#[derive(Clone)]
struct People {
    known: Log<Person>,
    loses_an_answer: Arc<AtomicBool>,
}

impl People {
    fn all(&self) -> Vec<Person> {
        self.known.lock().unwrap().clone()
    }

    fn lose_an_answer(&self) {
        self.loses_an_answer.store(true, Ordering::Relaxed);
    }

    fn password(&self, id: &str) -> String {
        let person = self.all().into_iter().find(|person| person.id == id);
        person.unwrap().password
    }
}

impl Respond for People {
    fn respond(&self, request: &Request) -> ResponseTemplate {
        let answer = self.answer(request);
        let is_change = request.method == "PUT" || request.method == "DELETE";
        match is_change && self.loses_an_answer.swap(false, Ordering::Relaxed) {
            true => ResponseTemplate::new(504),
            false => answer,
        }
    }
}

impl People {
    fn answer(&self, request: &Request) -> ResponseTemplate {
        let mut people = self.known.lock().unwrap();
        let body: Value = serde_json::from_slice(&request.body).unwrap_or_default();
        let header = |name: &str| request.headers[name].to_str().unwrap().to_owned();
        let show = |person: &Person| json!({ "id": person.id, "email": person.email });
        let done = |body: Value| ResponseTemplate::new(200).set_body_json(body);
        let place = request.url.path().strip_prefix("/auth/v1/").unwrap();
        if place == "token" {
            let email = body["email"].as_str().unwrap().to_lowercase();
            let known = people
                .iter()
                .find(|person| person.email == email && body["password"] == person.password);
            return match known {
                Some(person) => done(json!({ "access_token": person.id, "user": show(person) })),
                None => refused(400, "invalid_credentials"),
            };
        }
        let permission = header("authorization").replace("Bearer ", "");
        let id = match place.strip_prefix("admin/users") {
            None => permission,
            Some(_) if [permission, header("apikey")] != [ADMIN_KEY; 2] => {
                return refused(403, "not_admin");
            }
            Some("") => {
                let (_, filter) = request.url.query_pairs().next().unwrap();
                let found = people
                    .iter()
                    .filter(|person| person.email.contains(&*filter));
                return done(json!({ "users": found.map(show).collect::<Vec<_>>() }));
            }
            Some(id) => id.trim_start_matches('/').to_owned(),
        };
        let Some(index) = people.iter().position(|person| person.id == id) else {
            return refused(404, "user_not_found");
        };
        if request.method.as_str() == "DELETE" {
            assert_eq!(body["should_soft_delete"], false);
            people.remove(index);
            return done(json!({}));
        }
        if let Some(email) = body["email"].as_str() {
            assert_eq!(body["email_confirm"], true);
            let mut others = people.iter().filter(|person| person.id != id);
            if others.any(|person| person.email == email) {
                return ResponseTemplate::new(500);
            }
            people[index].email = email.into();
        }
        match body["password"].as_str() {
            Some(LEAKED) => return refused(422, "weak_password"),
            Some(password) if place == "user" && people[index].password == password => {
                return refused(422, "same_password");
            }
            Some(password) => people[index].password = password.into(),
            None => {}
        }
        done(show(&people[index]))
    }
}

struct Slow(People);

impl Respond for Slow {
    fn respond(&self, request: &Request) -> ResponseTemplate {
        self.0
            .respond(request)
            .set_delay(Duration::from_millis(300))
    }
}

async fn answers_slowly(supabase: &MockServer, people: &People, verb: &str) {
    Mock::given(method(verb))
        .respond_with(Slow(people.clone()))
        .with_priority(1)
        .mount(supabase)
        .await;
}

async fn town() -> (MockServer, People) {
    let people = [
        (OWNER_ID, "ich@example.org"),
        (GUEST_ID, GUEST),
        (OTHER_ID, OTHER),
    ];
    let people = people.map(|(id, email)| Person {
        id,
        email: email.into(),
        password: PASSWORD.into(),
    });
    let people = People {
        known: Arc::new(Mutex::new(people.into())),
        loses_an_answer: Arc::default(),
    };
    let supabase = MockServer::start().await;
    let answers = Mock::given(any()).respond_with(people.clone());
    answers.mount(&supabase).await;
    (supabase, people)
}

async fn fails(supabase: &MockServer, verb: &str, status: u16, times: u64) {
    Mock::given(method(verb))
        .and(path_regex("^/auth/v1/admin/"))
        .respond_with(ResponseTemplate::new(status))
        .up_to_n_times(times)
        .with_priority(1)
        .mount(supabase)
        .await;
}

async fn requests(supabase: &MockServer) -> usize {
    supabase.received_requests().await.unwrap().len()
}

struct World {
    dir: TempDir,
    supabase: MockServer,
    people: People,
    setup: Setup,
}

impl World {
    async fn new(public_url: Option<&str>) -> Self {
        let dir = TempDir::new().unwrap();
        let (supabase, people) = town().await;
        let setup = start_with_login(dir.path(), public_url, &supabase.uri()).await;
        Self {
            dir,
            supabase,
            people,
            setup,
        }
    }

    fn stored(&self, file: &str) -> String {
        std::fs::read_to_string(self.dir.path().join(file)).unwrap()
    }
}

fn reset(email: &str, password: &str, code: &str) -> Value {
    json!({ "email": email, "password": password, "code": code, "deviceName": "Neues Handy" })
}

fn confirmed() -> Value {
    json!({ "password": PASSWORD })
}

fn session_of(answer: &Response) -> String {
    assert_eq!(answer.status(), StatusCode::OK);
    cookie(answer).split(';').next().unwrap().to_owned()
}

impl Setup {
    async fn recover(&self, email: &str, password: &str, code: &str) -> Response {
        self.call("", "recover", reset(email, password, code)).await
    }

    async fn code(&self, session: &str) -> String {
        let answer = self.answer(session, "create_recovery_code", confirmed());
        answer.await["code"].as_str().unwrap().to_owned()
    }

    async fn is_in(&self, session: &str) -> bool {
        let answer = self.call(session, "get_account", json!({})).await;
        answer.status() == StatusCode::OK
    }

    async fn from(&self, address: usize, session: &str, command: &str, args: Value) -> Response {
        self.client
            .post(format!("{}/api/{command}", self.base))
            .header(HOST, "skins.example.org")
            .header(ORIGIN, "https://skins.example.org")
            .header("x-forwarded-for", format!("203.0.113.{address}"))
            .header("cookie", session)
            .json(&args)
            .send()
            .await
            .unwrap()
    }
}

#[tokio::test]
async fn an_account_knows_its_own_code_also_after_a_restart() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let guest = setup.enter(GUEST).await;
    let others = [setup.enter(OTHER).await, setup.sign_in().await];
    let account = setup.answer(&guest, "get_account", json!({})).await;
    assert_eq!(account["selfService"], true);
    assert_eq!(account["recoveryAt"], Value::Null);
    setup.code(&guest).await;
    let account = setup.answer(&guest, "get_account", json!({})).await;
    let created = &account["recoveryAt"];
    assert!((now_ms() - created.as_i64().unwrap()).abs() < 60_000);
    for other in &others {
        let account = setup.answer(other, "get_account", json!({})).await;
        assert_eq!(account["recoveryAt"], Value::Null);
    }
    setup.code(&others[1]).await;

    let again = start_with_login(world.dir.path(), None, &world.supabase.uri()).await;
    let account = again.answer(&guest, "get_account", json!({})).await;
    assert_eq!(account["recoveryAt"], *created);
    let account = again.answer(&others[1], "get_account", json!({})).await;
    assert!(account["recoveryAt"].is_i64());
}

#[tokio::test]
async fn without_the_admin_key_only_the_password_can_be_changed() {
    let dir = TempDir::new().unwrap();
    let (supabase, people) = town().await;
    let login = LoginConfig {
        admin_key: None,
        ..accounts(&supabase.uri())
    };
    let setup = start_as(Ipv4Addr::LOCALHOST.into(), dir.path(), None, login).await;
    let guest = setup.enter(GUEST).await;
    let account = setup.answer(&guest, "get_account", json!({})).await;
    assert_eq!(account["selfService"], false);
    for (command, args) in [
        ("create_recovery_code", confirmed()),
        ("delete_account", confirmed()),
        (
            "change_email",
            json!({ "password": PASSWORD, "email": NEW }),
        ),
        ("recover", reset(GUEST, NEXT, WRONG_CODE)),
    ] {
        let answer = setup.call(&guest, command, args).await;
        expect_error(answer, StatusCode::FORBIDDEN, "unsupported").await;
    }
    let args = json!({ "current": PASSWORD, "next": NEXT, "signOutOthers": true });
    setup.answer(&guest, "change_password", args).await;
    assert_eq!(people.password(GUEST_ID), NEXT);
}

#[tokio::test]
async fn a_wrong_password_changes_nothing() {
    let world = World::new(None).await;
    let setup = &world.setup;
    world.people.known.lock().unwrap()[2].password = "von-jemand-anderem".into();
    let before = world.people.all();
    let (mac, phone) = (setup.enter(GUEST).await, setup.enter(GUEST).await);
    let wrong = before[2].password.clone();
    for (command, args) in [
        (
            "change_password",
            json!({ "current": wrong, "next": NEXT, "signOutOthers": true }),
        ),
        ("change_email", json!({ "password": wrong, "email": NEW })),
        ("create_recovery_code", json!({ "password": wrong })),
        ("delete_account", json!({ "password": wrong })),
    ] {
        let answer = setup.call(&mac, command, args).await;
        assert!(!answer.headers().contains_key("set-cookie"));
        expect_error(answer, StatusCode::FORBIDDEN, "invalid_login").await;
    }
    assert_eq!(world.people.all(), before);
    let asked = world.supabase.received_requests().await.unwrap();
    let mut places = asked.iter().map(|request| request.url.path());
    assert!(places.all(|place| place == "/auth/v1/token"));
    let account = setup.answer(&phone, "get_account", json!({})).await;
    assert_eq!(account["devices"].as_array().unwrap().len(), 2);
    assert_eq!(account["recoveryAt"], Value::Null);
}

#[tokio::test]
async fn an_old_session_has_no_power_over_a_new_account_with_the_same_address() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let sessions = [setup.enter(GUEST).await, setup.sign_in().await];
    world.people.known.lock().unwrap()[1].id = "00000000-0000-4000-8000-000000000004";
    world.people.known.lock().unwrap()[0].id = "kein-konto";
    let before = world.people.all();
    let password = json!({ "current": PASSWORD, "next": NEXT, "signOutOthers": true });
    for (session, command, args) in [
        (&sessions[0], "change_password", password.clone()),
        (
            &sessions[0],
            "change_email",
            json!({ "password": PASSWORD, "email": NEW }),
        ),
        (&sessions[0], "create_recovery_code", confirmed()),
        (&sessions[0], "delete_account", confirmed()),
        (&sessions[1], "create_recovery_code", confirmed()),
    ] {
        let answer = setup.call(session, command, args).await;
        expect_error(answer, StatusCode::FORBIDDEN, "invalid_login").await;
    }
    assert_eq!(world.people.all(), before);
    assert!(!world.dir.path().join("recovery.json").exists());
}

#[tokio::test]
async fn a_request_with_missing_parts_does_not_use_up_a_try() {
    let world = World::new(None).await;
    let guest = world.setup.enter(GUEST).await;
    let before = requests(&world.supabase).await;
    for command in crate::self_service::COMMANDS {
        for args in [json!({}), json!({ "password": 5 })] {
            let answer = world.setup.call(&guest, command, args).await;
            expect_error(answer, StatusCode::BAD_REQUEST, "invalid_input").await;
        }
        let answer = world.setup.call("", command, confirmed()).await;
        expect_error(answer, StatusCode::UNAUTHORIZED, "unpaired").await;
    }
    assert_eq!(requests(&world.supabase).await, before);
}

#[tokio::test]
async fn the_operator_keeps_the_address_and_the_account() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let owner = setup.sign_in().await;
    let before = requests(&world.supabase).await;
    for (command, args) in [
        (
            "change_email",
            json!({ "password": PASSWORD, "email": NEW }),
        ),
        ("delete_account", confirmed()),
    ] {
        let answer = setup.call(&owner, command, args).await;
        expect_error(answer, StatusCode::FORBIDDEN, "owner_only").await;
    }
    assert_eq!(requests(&world.supabase).await, before);

    let args = json!({ "current": PASSWORD, "next": NEXT, "signOutOthers": false });
    setup.answer(&owner, "change_password", args).await;
    assert_eq!(world.people.password(OWNER_ID), NEXT);
    let code = setup.answer(&owner, "create_recovery_code", json!({ "password": NEXT }));
    let code = code.await["code"].as_str().unwrap().to_owned();
    let answer = setup.recover("ICH@example.org", PASSWORD, &code).await;
    let again = session_of(&answer);
    assert!(!setup.is_in(&owner).await);
    setup.answer(&again, "get_state", json!({})).await;
    assert_eq!(*setup.backend.asked_by.lock().unwrap(), [None]);
}

#[tokio::test]
async fn a_new_password_can_sign_out_the_other_devices() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let (mac, phone) = (setup.enter(GUEST).await, setup.enter(GUEST).await);
    let stranger = setup.enter(OTHER).await;
    let change = |current: &str, next: &str, others: bool| {
        let args = json!({ "current": current, "next": next, "signOutOthers": others });
        setup.call(&mac, "change_password", args)
    };
    let before = requests(&world.supabase).await;
    for weak in ["kurz123", &"x".repeat(73)] {
        let answer = change(PASSWORD, weak, true).await;
        expect_error(answer, StatusCode::BAD_REQUEST, "weak_password").await;
    }
    assert_eq!(requests(&world.supabase).await, before);
    let answer = change(PASSWORD, LEAKED, true).await;
    expect_error(answer, StatusCode::BAD_REQUEST, "weak_password").await;
    assert_eq!(world.people.password(GUEST_ID), PASSWORD);

    assert_eq!(change(PASSWORD, NEXT, false).await.status(), StatusCode::OK);
    assert!(setup.is_in(&phone).await);
    assert_eq!(change(NEXT, NEXT, false).await.status(), StatusCode::OK);
    let answer = setup.log_in(GUEST, PASSWORD).await;
    expect_error(answer, StatusCode::FORBIDDEN, "invalid_login").await;
    session_of(&setup.log_in(GUEST, NEXT).await);

    let code = setup.answer(&phone, "create_recovery_code", json!({ "password": NEXT }));
    let code = code.await["code"].as_str().unwrap().to_owned();
    let account: Value = change(NEXT, NEXT, false).await.json().await.unwrap();
    assert!(account["recoveryAt"].is_i64());
    let account: Value = change(NEXT, PASSWORD, true).await.json().await.unwrap();
    assert!(account["recoveryAt"].is_null());
    let answer = setup.recover(GUEST, NEXT, &code).await;
    expect_error(answer, StatusCode::FORBIDDEN, "invalid_code").await;
    assert_eq!(account["devices"].as_array().unwrap().len(), 1);
    assert_eq!(account["devices"][0]["current"], true);
    assert!(setup.is_in(&mac).await && setup.is_in(&stranger).await);
    assert!(!setup.is_in(&phone).await);
    let used = world.supabase.received_requests().await.unwrap();
    let mut keys = used.iter().map(|request| &request.headers["apikey"]);
    assert!(keys.all(|key| key == "anon"));
}

#[tokio::test]
async fn everybody_signs_out_only_own_devices() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let owner = [setup.sign_in().await, setup.sign_in().await];
    let guest = [setup.enter(GUEST).await, setup.enter(GUEST).await];
    let id = world.setup.server.devices()[3].id.clone();
    let mine = Some(target("https://fcm.googleapis.com/fcm/send/handy"));
    setup.server.shared.devices().set_target(&id, mine).unwrap();
    let mut stream = setup.stream(&guest[1]).await;
    let mut kept = setup.stream(&guest[0]).await;

    let account = setup.answer(&guest[0], "sign_out_others", json!({})).await;
    assert_eq!(account["devices"].as_array().unwrap().len(), 1);
    assert_eq!(next(&mut stream).await, None);
    assert!(!setup.is_in(&guest[1]).await);
    assert!(!world.stored("devices.json").contains("fcm.googleapis.com"));
    assert!(setup.is_in(&owner[0]).await && setup.is_in(&owner[1]).await);
    let events = &setup.backend.events_of_guests;
    events.send(event("alert", Value::Null)).unwrap();
    assert!(next(&mut kept).await.is_some());

    setup.answer(&owner[1], "sign_out_others", json!({})).await;
    assert!(!setup.is_in(&owner[0]).await);
    assert!(setup.is_in(&owner[1]).await && setup.is_in(&guest[0]).await);
    assert!(setup.backend.closed.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_new_address_counts_everywhere() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let (mac, phone) = (setup.enter(GUEST).await, setup.enter(GUEST).await);
    let code = setup.code(&mac).await;
    let args = json!({ "password": PASSWORD, "email": " Neu@Example.org " });
    let account = setup.answer(&mac, "change_email", args).await;
    assert_eq!(account["email"], NEW);
    assert_eq!(world.people.all()[1].email, NEW);
    let account = setup.answer(&phone, "get_account", json!({})).await;
    assert_eq!(account["email"], NEW);
    assert!(account["recoveryAt"].is_i64());
    let args = json!({ "current": PASSWORD, "next": NEXT, "signOutOthers": false });
    setup.answer(&phone, "change_password", args).await;
    for file in ["devices.json", "recovery.json"] {
        assert!(!world.stored(file).contains(GUEST), "{file}");
    }

    let answer = setup.recover(GUEST, PASSWORD, &code).await;
    expect_error(answer, StatusCode::FORBIDDEN, "invalid_code").await;
    session_of(&setup.recover(NEW, PASSWORD, &code).await);
    session_of(&setup.log_in(NEW, PASSWORD).await);
}

#[tokio::test]
async fn a_taken_or_odd_address_changes_nothing() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let guest = setup.enter(GUEST).await;
    let before = world.people.all();
    let change = |email: &str| {
        let args = json!({ "password": PASSWORD, "email": email });
        setup.call(&guest, "change_email", args)
    };
    for (email, status, code) in [
        ("ICH@example.org", StatusCode::CONFLICT, "account_exists"),
        ("ANDERE@example.org", StatusCode::CONFLICT, "account_exists"),
        ("neu", StatusCode::BAD_REQUEST, "invalid_email"),
        ("", StatusCode::BAD_REQUEST, "invalid_email"),
    ] {
        expect_error(change(email).await, status, code).await;
    }
    fails(&world.supabase, "PUT", 500, 1).await;
    let answer = change(NEW).await;
    expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
    Mock::given(method("PUT"))
        .respond_with(refused(422, "email_exists"))
        .with_priority(1)
        .mount(&world.supabase)
        .await;
    let answer = change(NEW).await;
    expect_error(answer, StatusCode::CONFLICT, "account_exists").await;
    assert_eq!(world.people.all(), before);
    let account = setup.answer(&guest, "get_account", json!({})).await;
    assert_eq!(account["email"], GUEST);
}

#[tokio::test]
async fn asking_for_addresses_ends_after_the_same_tries() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let guest = setup.enter(GUEST).await;
    let change = |email: &str| {
        let args = json!({ "password": PASSWORD, "email": email });
        setup.call(&guest, "change_email", args)
    };
    for number in 0..TRIES_PER_ACCOUNT {
        let started = Instant::now();
        let (email, status) = match number % 3 {
            0 => (OTHER, StatusCode::CONFLICT),
            1 => ("ich@example.org", StatusCode::CONFLICT),
            _ => (NEW, StatusCode::OK),
        };
        assert_eq!(change(email).await.status(), status, "{email}");
        assert!(status == StatusCode::OK || started.elapsed() >= Duration::from_millis(20));
    }
    for email in [OTHER, "frei@example.org"] {
        let answer = change(email).await;
        expect_error(answer, StatusCode::TOO_MANY_REQUESTS, "too_many_tries").await;
    }
}

#[tokio::test]
async fn a_code_sets_a_new_password_once_and_signs_out_everything() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let devices = [setup.enter(GUEST).await, setup.enter(GUEST).await];
    let stranger = setup.enter(OTHER).await;
    let old = setup.code(&devices[0]).await;
    let code = setup.code(&devices[1]).await;
    assert!(!world.stored("recovery.json").contains(&code));
    for (email, code) in [
        (GUEST, WRONG_CODE),
        (GUEST, &old),
        (OTHER, &code),
        ("niemand@example.org", &code),
    ] {
        let started = Instant::now();
        let answer = setup.recover(email, NEXT, code).await;
        assert!(started.elapsed() >= Duration::from_millis(20));
        assert!(!answer.headers().contains_key("set-cookie"));
        expect_error(answer, StatusCode::FORBIDDEN, "invalid_code").await;
    }
    assert!(setup.is_in(&devices[0]).await);
    assert_eq!(world.people.password(GUEST_ID), PASSWORD);

    let typed = code.to_ascii_lowercase().replace('-', " ");
    let answer = setup.recover(" Gast@example.org ", NEXT, &typed).await;
    let phone = session_of(&answer);
    assert_eq!(world.people.password(GUEST_ID), NEXT);
    let account = setup.answer(&phone, "get_account", json!({})).await;
    assert_eq!(account["devices"].as_array().unwrap().len(), 1);
    assert_eq!(account["devices"][0]["name"], "Neues Handy");
    assert_eq!(account["recoveryAt"], Value::Null);
    assert!(setup.is_in(&stranger).await);
    for device in &devices {
        assert!(!setup.is_in(device).await);
    }
    let answer = setup.recover(GUEST, PASSWORD, &code).await;
    expect_error(answer, StatusCode::FORBIDDEN, "invalid_code").await;
    assert_eq!(world.people.password(GUEST_ID), NEXT);
}

#[tokio::test]
async fn of_two_resets_with_the_same_code_only_one_wins() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let guest = setup.enter(GUEST).await;
    let code = setup.code(&guest).await;
    answers_slowly(&world.supabase, &world.people, "PUT").await;
    let passwords = ["das erste Passwort", "das zweite Passwort"];
    let [first, second] = passwords.map(|password| setup.recover(GUEST, password, &code));
    let (first, second) = join(first, second).await;
    let (won, lost, password) = match first.status() {
        StatusCode::OK => (first, second, passwords[0]),
        _ => (second, first, passwords[1]),
    };
    assert!(setup.is_in(&session_of(&won)).await);
    expect_error(lost, StatusCode::FORBIDDEN, "invalid_code").await;
    assert_eq!(world.people.password(GUEST_ID), password);
    assert_eq!(setup.server.devices().len(), 1);
}

#[tokio::test]
async fn a_reset_that_failed_keeps_the_code() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let guest = setup.enter(GUEST).await;
    let code = setup.code(&guest).await;
    for (status, times) in [(500, 1), (503, 2)] {
        fails(&world.supabase, "PUT", status, times).await;
        let answer = setup.recover(GUEST, NEXT, &code).await;
        expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
    }
    for weak in ["kurz123", LEAKED] {
        let answer = setup.recover(GUEST, weak, &code).await;
        expect_error(answer, StatusCode::BAD_REQUEST, "weak_password").await;
    }
    assert!(setup.is_in(&guest).await);
    session_of(&setup.recover(GUEST, NEXT, &code).await);
}

#[tokio::test]
async fn a_change_whose_answer_got_lost_is_complete_all_the_same() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let guest = setup.enter(GUEST).await;
    world.people.lose_an_answer();
    let args = json!({ "current": PASSWORD, "next": NEXT, "signOutOthers": false });
    setup.answer(&guest, "change_password", args).await;
    world.people.lose_an_answer();
    let args = json!({ "password": NEXT, "email": NEW });
    let account = setup.answer(&guest, "change_email", args).await;
    assert_eq!(account["email"], NEW);
    let code = setup.answer(&guest, "create_recovery_code", json!({ "password": NEXT }));
    let code = code.await["code"].as_str().unwrap().to_owned();
    world.people.lose_an_answer();
    session_of(&setup.recover(NEW, PASSWORD, &code).await);
    let person = world.people.all().remove(1);
    assert_eq!((&*person.email, &*person.password), (NEW, PASSWORD));
}

#[tokio::test]
async fn a_code_for_a_removed_user_is_worthless() {
    let world = World::new(None).await;
    let guest = world.setup.enter(GUEST).await;
    let code = world.setup.code(&guest).await;
    world.people.known.lock().unwrap().remove(1);
    let answer = world.setup.recover(GUEST, NEXT, &code).await;
    expect_error(answer, StatusCode::FORBIDDEN, "invalid_code").await;
    assert_eq!(world.stored("recovery.json"), "[]");
}

#[tokio::test]
async fn guessing_stops_after_the_same_tries_on_every_way() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let guest = setup.enter(GUEST).await;
    let code = setup.code(&guest).await;
    let password = |current: &str| {
        let args = json!({ "current": current, "next": NEXT, "signOutOthers": false });
        setup.call(&guest, "change_password", args)
    };
    let removal = json!({ "password": "falsch" });
    let mut wrong = vec![
        setup.log_in(GUEST, "falsch").await,
        password("falsch").await,
        setup.call(&guest, "delete_account", removal).await,
    ];
    while wrong.len() < TRIES_PER_ADDRESS {
        wrong.push(setup.recover(GUEST, NEXT, WRONG_CODE).await);
    }
    for answer in wrong {
        assert_eq!(answer.status(), StatusCode::FORBIDDEN);
    }
    let before = requests(&world.supabase).await;
    for answer in [
        setup.log_in(GUEST, PASSWORD).await,
        password(PASSWORD).await,
        setup.call(&guest, "delete_account", confirmed()).await,
        setup.recover(GUEST, NEXT, &code).await,
    ] {
        expect_error(answer, StatusCode::TOO_MANY_REQUESTS, "too_many_tries").await;
    }
    assert_eq!(requests(&world.supabase).await, before);
    assert_eq!(world.people.password(GUEST_ID), PASSWORD);
}

#[tokio::test]
async fn many_addresses_win_no_further_tries_for_one_account() {
    let world = World::new(Some("https://skins.example.org")).await;
    let setup = &world.setup;
    let (guest, other) = (setup.enter(GUEST).await, setup.enter(OTHER).await);
    for address in 0..TRIES_PER_ACCOUNT {
        let args = json!({ "password": "falsch" });
        let answer = setup.from(address, &guest, "delete_account", args).await;
        expect_error(answer, StatusCode::FORBIDDEN, "invalid_login").await;
    }
    let create =
        |address, session| setup.from(address, session, "create_recovery_code", confirmed());
    let answer = create(100, &guest).await;
    expect_error(answer, StatusCode::TOO_MANY_REQUESTS, "too_many_tries").await;
    assert_eq!(create(100, &other).await.status(), StatusCode::OK);
}

#[tokio::test]
async fn a_sign_in_that_began_before_a_change_is_refused() {
    let late = async |command: &str, args: Value| {
        let world = World::new(None).await;
        let setup = &world.setup;
        let guest = setup.enter(GUEST).await;
        let user = json!({ "id": GUEST_ID, "email": GUEST });
        let slow = ResponseTemplate::new(200)
            .set_body_json(json!({ "access_token": GUEST_ID, "user": user }))
            .set_delay(Duration::from_secs(2));
        Mock::given(path("/auth/v1/token"))
            .respond_with(slow)
            .up_to_n_times(1)
            .with_priority(1)
            .mount(&world.supabase)
            .await;
        let before = requests(&world.supabase).await;
        let change = async {
            while requests(&world.supabase).await == before {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            setup.answer(&guest, command, args).await
        };
        let (answer, _) = join(setup.log_in(GUEST, PASSWORD), change).await;
        expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
        assert_eq!(setup.server.devices().len(), 1);
    };
    let address = json!({ "password": PASSWORD, "email": NEW });
    join(
        late("sign_out_others", json!({})),
        late("change_email", address),
    )
    .await;
}

#[tokio::test]
async fn passwords_and_codes_travel_only_encrypted() {
    let world = World::new(Some("http://nas.example")).await;
    let setup = &world.setup;
    let guest = setup.enter(GUEST).await;
    let before = requests(&world.supabase).await;
    for command in crate::self_service::COMMANDS.into_iter().chain(["recover"]) {
        let origin = [(ORIGIN, "http://nas.example".parse().unwrap())];
        let answer = setup
            .post(&format!("/api/{command}"))
            .headers(origin.into_iter().collect())
            .header("cookie", &guest)
            .json(&reset(GUEST, PASSWORD, WRONG_CODE))
            .send()
            .await
            .unwrap();
        expect_error(answer, StatusCode::FORBIDDEN, "insecure").await;
    }
    assert_eq!(requests(&world.supabase).await, before);
}

#[tokio::test]
async fn everybody_reads_the_legal_texts_and_only_the_operator_writes_them() {
    let world = World::new(None).await;
    let setup = &world.setup;
    let (owner, guest) = (setup.sign_in().await, setup.enter(GUEST).await);
    let shown = async |setup: &Setup| -> Value {
        let answer = setup.get("/api/legal").send().await.unwrap();
        assert_eq!(answer.status(), StatusCode::OK);
        answer.json().await.unwrap()
    };
    let empty = json!({ "operator": "", "hosting": "" });
    assert_eq!(shown(setup).await, empty);

    let legal = json!({ "operator": "Ein Name\nEine Straße 1", "hosting": "ä".repeat(4_000) });
    let args = json!({ "legal": legal });
    let answer = setup.call("", "save_legal", args.clone()).await;
    expect_error(answer, StatusCode::UNAUTHORIZED, "unpaired").await;
    let answer = setup.call(&guest, "save_legal", args.clone()).await;
    expect_error(answer, StatusCode::FORBIDDEN, "owner_only").await;
    let long = json!({ "legal": { "operator": "x".repeat(4_001), "hosting": "" } });
    for odd in [long, json!({}), json!({ "legal": { "operator": 5 } })] {
        let answer = setup.call(&owner, "save_legal", odd).await;
        expect_error(answer, StatusCode::BAD_REQUEST, "invalid_input").await;
    }
    assert_eq!(shown(setup).await, empty);

    assert_eq!(setup.answer(&owner, "save_legal", args).await, legal);
    assert_eq!(setup.answer(&guest, "get_legal", json!({})).await, legal);
    let again = start_with_login(world.dir.path(), None, &world.supabase.uri()).await;
    assert_eq!(shown(&again).await, legal);
}

#[derive(Default)]
struct Shelf {
    kept: Mutex<HashMap<String, AccountData>>,
    broken: Mutex<&'static str>,
    saving: AtomicUsize,
    gate: tokio::sync::Mutex<()>,
}

struct Drawer(Arc<Shelf>, String);

impl Shelf {
    fn archives(self: &Arc<Self>) -> Option<Archives> {
        let shelf = Arc::clone(self);
        Some(Box::new(move |id| {
            Arc::new(Drawer(Arc::clone(&shelf), id.to_owned()))
        }))
    }

    fn answer(&self, step: &str) -> Result<(), EngineError> {
        match *self.broken.lock().unwrap() == step {
            true => Err(EngineError::new("archive", "Weg.")),
            false => Ok(()),
        }
    }

    fn breaks(&self, step: &'static str) {
        *self.broken.lock().unwrap() = step;
    }

    fn loadouts(&self, id: &str) -> Vec<String> {
        let kept = self.kept.lock().unwrap();
        let loadouts = kept.get(id).into_iter().flat_map(|kept| &kept.loadouts);
        loadouts.map(|loadout| loadout.name.clone()).collect()
    }

    fn is_empty(&self, id: &str) -> bool {
        self.kept.lock().unwrap()[id] == AccountData::default()
    }
}

#[async_trait::async_trait]
impl AccountArchive for Drawer {
    async fn load(&self) -> Result<Option<AccountData>, EngineError> {
        self.0.answer("load")?;
        let kept = self.0.kept.lock().unwrap().get(&self.1).cloned();
        Ok(kept.filter(|kept| *kept != AccountData::default()))
    }

    async fn save(&self, data: &AccountData) -> Result<(), EngineError> {
        self.0.answer("save")?;
        self.0.saving.fetch_add(1, Ordering::Relaxed);
        let _open = self.0.gate.lock().await;
        let mut kept = self.0.kept.lock().unwrap();
        kept.insert(self.1.clone(), data.clone());
        Ok(())
    }
}

struct Home {
    dir: TempDir,
    people: People,
    shelf: Arc<Shelf>,
    running: Real,
}

impl Home {
    async fn new() -> Self {
        let dir = TempDir::new().unwrap();
        let (supabase, people) = town().await;
        let shelf = Arc::new(Shelf::default());
        let running = Real::start_in(supabase, dir.path(), shelf.archives()).await;
        Self {
            dir,
            people,
            shelf,
            running,
        }
    }

    async fn delete(&self, session: &str) -> Response {
        let running = &self.running;
        running.send(session, "delete_account", confirmed()).await
    }

    async fn store(&self) {
        self.running.accounts.close(GUEST_ID.into()).await;
    }

    fn folder(&self) -> std::path::PathBuf {
        self.dir.path().join("accounts").join(GUEST_ID)
    }

    async fn is_gone(&self, sessions: &[&str]) {
        assert!(!self.folder().exists());
        assert!(self.shelf.is_empty(GUEST_ID));
        assert!(self.people.all().iter().all(|person| person.id != GUEST_ID));
        for file in ["devices.json", "recovery.json"] {
            let text = std::fs::read_to_string(self.dir.path().join(file)).unwrap_or_default();
            assert!(!text.contains(GUEST_ID) && !text.contains(GUEST), "{file}");
        }
        for session in sessions {
            let answer = self.running.send(session, "get_state", json!({})).await;
            expect_error(answer, StatusCode::UNAUTHORIZED, "unpaired").await;
        }
    }
}

#[tokio::test]
async fn a_deleted_account_leaves_nothing_behind() {
    let home = Home::new().await;
    let running = &home.running;
    let owner = running.enter("ich@example.org").await;
    let other = running.enter(OTHER).await;
    let (mac, phone) = (running.enter(GUEST).await, running.enter(GUEST).await);
    for (session, name) in [(&owner, "Meins"), (&other, "Fremd"), (&mac, "Vom Gast")] {
        running.save(session, name).await;
    }
    home.store().await;
    assert_eq!(home.shelf.loadouts(GUEST_ID), ["Vom Gast"]);
    let code = running.answer(&mac, "create_recovery_code", confirmed());
    let code = code.await["code"].as_str().unwrap().to_owned();
    let id = running.server.devices()[3].id.clone();
    let messages = Some(target("https://fcm.googleapis.com/fcm/send/handy"));
    let shared = &running.server.shared;
    shared.devices().set_target(&id, messages).unwrap();
    let mut stream = Client::new()
        .get(format!("{}/api/events", running.setup()))
        .header("cookie", &phone)
        .send()
        .await
        .unwrap();

    let answer = home.delete(&mac).await;
    assert_eq!(answer.status(), StatusCode::OK);
    let cleared = cookie(&answer);
    assert!(cleared.starts_with("skinwatch_session=; "), "{cleared}");
    assert!(cleared.contains("Max-Age=0"));
    assert_eq!(answer.json::<Value>().await.unwrap(), Value::Null);
    home.is_gone(&[&mac, &phone]).await;
    let ends = async { while next(&mut stream).await.is_some() {} };
    timeout(PATIENCE, ends).await.unwrap();

    let args = json!({ "email": GUEST, "password": PASSWORD, "deviceName": "Mac" });
    let answer = running.send("", "login", args).await;
    expect_error(answer, StatusCode::FORBIDDEN, "invalid_login").await;
    let answer = running.send("", "recover", reset(GUEST, NEXT, &code)).await;
    expect_error(answer, StatusCode::FORBIDDEN, "invalid_code").await;
    assert_eq!(running.loadouts(&owner).await, ["Meins"]);
    assert_eq!(running.loadouts(&other).await, ["Fremd"]);
    assert_eq!(home.people.all().len(), 2);
}

#[tokio::test]
async fn a_deletion_that_failed_can_be_repeated_and_nothing_comes_back() {
    let home = Home::new().await;
    let (running, shelf) = (&home.running, &home.shelf);
    let guest = running.enter(GUEST).await;
    running.save(&guest, "Vom Gast").await;
    home.store().await;

    fails(&running.supabase, "GET", 401, 1).await;
    let answer = home.delete(&guest).await;
    expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
    assert_eq!(running.loadouts(&guest).await, ["Vom Gast"]);
    assert_eq!(shelf.loadouts(GUEST_ID), ["Vom Gast"]);

    shelf.breaks("load");
    let answer = home.delete(&guest).await;
    expect_error(answer, StatusCode::UNPROCESSABLE_ENTITY, "storage").await;
    assert_eq!(running.loadouts(&guest).await, ["Vom Gast"]);
    shelf.breaks("save");
    let answer = home.delete(&guest).await;
    assert!(!answer.headers().contains_key("set-cookie"));
    expect_error(answer, StatusCode::UNPROCESSABLE_ENTITY, "storage").await;
    assert_eq!(shelf.loadouts(GUEST_ID), ["Vom Gast"]);
    shelf.breaks("");
    assert!(running.loadouts(&guest).await.is_empty());
    home.store().await;
    assert!(shelf.is_empty(GUEST_ID));

    for (status, times) in [(500, 1), (503, 2)] {
        fails(&running.supabase, "DELETE", status, times).await;
        let answer = home.delete(&guest).await;
        expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
        assert_eq!(home.people.all().len(), 3);
        running.answer(&guest, "get_state", json!({})).await;
    }

    home.people.lose_an_answer();
    assert_eq!(home.delete(&guest).await.status(), StatusCode::OK);
    home.is_gone(&[&guest]).await;
}

#[tokio::test]
async fn deleting_twice_at_the_same_time_removes_the_account_once() {
    let home = Home::new().await;
    let running = &home.running;
    let (mac, phone) = (running.enter(GUEST).await, running.enter(GUEST).await);
    answers_slowly(&running.supabase, &home.people, "DELETE").await;
    let (first, second) = join(home.delete(&mac), home.delete(&phone)).await;
    let (done, late) = match first.status() {
        StatusCode::OK => (first, second),
        _ => (second, first),
    };
    assert_eq!(done.status(), StatusCode::OK);
    expect_error(late, StatusCode::UNAUTHORIZED, "unpaired").await;
    home.is_gone(&[&mac, &phone]).await;
    let asked = running.supabase.received_requests().await.unwrap();
    let removed = asked.iter().filter(|request| request.method == "DELETE");
    assert_eq!(removed.count(), 1);
}

#[tokio::test]
async fn a_running_save_does_not_bring_a_deleted_account_back() {
    let home = Home::new().await;
    let (running, shelf) = (&home.running, &home.shelf);
    let (mac, phone) = (running.enter(GUEST).await, running.enter(GUEST).await);
    running.save(&mac, "Alt").await;
    home.store().await;
    let gate = shelf.gate.lock().await;
    let before = shelf.saving.load(Ordering::Relaxed);
    running.save(&mac, "Zuletzt").await;
    let saving = tokio::spawn(running.accounts.close(GUEST_ID.into()));
    let started = async {
        while shelf.saving.load(Ordering::Relaxed) == before {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    timeout(PATIENCE, started).await.unwrap();

    let meanwhile = async {
        loop {
            let answer = running.send(&phone, "get_state", json!({})).await;
            if answer.status() == StatusCode::CONFLICT {
                break;
            }
            assert_eq!(answer.status(), StatusCode::OK);
        }
        let args = json!({ "email": GUEST, "password": PASSWORD, "deviceName": "Mac" });
        let answer = running.send("", "login", args).await;
        expect_error(answer, StatusCode::CONFLICT, "busy").await;
        drop(gate);
    };
    let meanwhile = timeout(PATIENCE, meanwhile);
    let (answer, waited) = join(home.delete(&mac), meanwhile).await;
    waited.unwrap();
    assert_eq!(answer.status(), StatusCode::OK);
    saving.await.unwrap();
    home.is_gone(&[&mac, &phone]).await;
}

#[tokio::test]
async fn an_export_holds_everything_of_the_account_and_no_secrets() {
    let home = Home::new().await;
    let running = &home.running;
    let owner = running.enter("ich@example.org").await;
    let guest = running.enter(GUEST).await;
    let photo = format!("data:image/webp;base64,{}", "A".repeat(49_128));
    let profile = json!({ "name": "Mia", "picture": "photo", "photo": photo, "favorite": null });
    running
        .answer(&guest, "save_profile", json!({ "profile": profile }))
        .await;
    running.save(&guest, "Vom Gast").await;
    running.save(&owner, "Meins").await;
    let code = running.answer(&guest, "create_recovery_code", confirmed());
    let code = code.await["code"].as_str().unwrap().to_owned();

    let data = running.answer(&guest, "export_account", json!({})).await;
    let parts: Vec<_> = data.as_object().unwrap().keys().collect();
    assert_eq!(
        parts,
        [
            "alerts",
            "depot_days",
            "devices",
            "email",
            "enabled",
            "entries",
            "exportedAt",
            "fees",
            "inventory",
            "loadouts",
            "looks",
            "matchLoading",
            "notices",
            "profile",
            "purchases",
            "registered",
            "settings",
            "steam",
            "trade_ups",
        ]
    );
    assert_eq!(data["email"], GUEST);
    assert_eq!(data["profile"]["name"], "Mia");
    assert_eq!(data["profile"]["photo"], photo);
    assert_eq!(data["loadouts"][0]["name"], "Vom Gast");
    let devices = data["devices"].as_array().unwrap();
    let fields: Vec<_> = devices[0].as_object().unwrap().keys().collect();
    assert_eq!(devices.len(), 1);
    assert_eq!(fields, ["createdAt", "lastSeenAt", "name"]);
    let text = data.to_string();
    let token = guest.split_once('=').unwrap().1;
    let hash = crate::devices::digest(token);
    for secret in [GUEST_ID, PASSWORD, ADMIN_KEY, token, &hash, &code, "Meins"] {
        assert!(!text.contains(secret), "{secret}");
    }

    let data = running.answer(&owner, "export_account", json!({})).await;
    assert_eq!(data["email"], OWNER);
    assert_eq!(data["loadouts"][0]["name"], "Meins");
    assert_eq!(data["devices"].as_array().unwrap().len(), 1);
    let answer = running.send("", "export_account", json!({})).await;
    expect_error(answer, StatusCode::UNAUTHORIZED, "unpaired").await;
}
