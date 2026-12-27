use chrono::Utc;
use serde_json::{Value, json};
use skinwatch_core::types::SteamAccount;
use url::Url;
use url::form_urlencoded::Serializer;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::*;

const STEAM_ID: &str = "76561197960287930";
const RETURN_URL: &str = "https://skins.example.org/steam/return";
const NAMESPACE: &str = "http://specs.openid.net/auth/2.0";
const PROFILE: &str = include_str!("../../../steam/fixtures/profile_ok.xml");

async fn steam(confirmed: bool, delay: Duration, asked: u64) -> MockServer {
    let server = MockServer::start().await;
    let body = format!("ns:{NAMESPACE}\nis_valid:{confirmed}\n");
    Mock::given(method("POST"))
        .and(path("/openid/login"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_string(body)
                .set_delay(delay),
        )
        .expect(asked)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path(format!("/profiles/{STEAM_ID}/")))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_string(PROFILE.replace("76561190000000000", STEAM_ID)),
        )
        .mount(&server)
        .await;
    server
}

fn open_with(dir: &Path, steam: &MockServer) -> App {
    let config = EngineConfig {
        steam_url: steam.uri(),
        ..config(dir, &[])
    };
    open_at(config, Arc::default(), START).unwrap()
}

impl App {
    async fn begin(&self) -> (String, String) {
        let start = self.engine.steam_begin_login(RETURN_URL).await.unwrap();
        let url = Url::parse(&start.url).unwrap();
        assert_eq!(url.host_str(), Some("steamcommunity.com"));
        let return_to = url
            .query_pairs()
            .find(|(key, _)| key == "openid.return_to")
            .unwrap()
            .1
            .into_owned();
        assert!(!return_to.contains(&start.id));
        (start.id, return_to)
    }

    async fn wait(&self, id: &str) -> Result<Option<SteamAccount>, &'static str> {
        let answer = self.engine.steam_await_login(id).await;
        answer.map_err(|error| error.code)
    }

    async fn finish(&self, query: &str) -> Result<(), &'static str> {
        let answer = self.engine.steam_finish_login(query).await;
        answer.map_err(|error| error.code)
    }

    async fn account(&self) -> Option<SteamAccount> {
        self.engine.get_state().await.unwrap().account
    }
}

fn answer(return_to: &str, mode: &str) -> String {
    let claimed_id = format!("https://steamcommunity.com/openid/id/{STEAM_ID}");
    let nonce = Utc::now().format("%Y-%m-%dT%H:%M:%SZabc").to_string();
    let signed = "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle";
    Serializer::new(return_to.split_once('?').unwrap().1.to_owned())
        .extend_pairs([
            ("openid.ns", NAMESPACE),
            ("openid.mode", mode),
            (
                "openid.op_endpoint",
                "https://steamcommunity.com/openid/login",
            ),
            ("openid.claimed_id", &claimed_id),
            ("openid.identity", &claimed_id),
            ("openid.return_to", return_to),
            ("openid.response_nonce", &nonce),
            ("openid.assoc_handle", "1"),
            ("openid.signed", signed),
            ("openid.sig", "c2ln"),
        ])
        .finish()
}

#[tokio::test]
async fn a_returning_browser_signs_in_exactly_once() {
    let dir = tempfile::tempdir().unwrap();
    let steam = steam(true, Duration::ZERO, 1).await;
    let app = open_with(dir.path(), &steam);
    let (id, return_to) = app.begin().await;
    let query = answer(&return_to, "id_res");
    let (waited, finished) = tokio::join!(app.wait(&id), app.finish(&query));
    assert_eq!(finished, Ok(()));
    let account = waited.unwrap().unwrap();
    assert_eq!(
        (
            account.steam_id.as_str(),
            account.name.as_str(),
            account.verified
        ),
        (STEAM_ID, "Example", true)
    );
    assert_eq!(app.wait(&id).await, Ok(Some(account.clone())));

    app.engine.steam_logout().await.unwrap();
    assert_eq!(app.finish(&query).await, Err("login_rejected"));
    assert_eq!(app.account().await, None);
}

#[tokio::test]
async fn two_returns_at_the_same_time_ask_steam_once() {
    let dir = tempfile::tempdir().unwrap();
    let steam = steam(true, Duration::from_millis(100), 1).await;
    let app = open_with(dir.path(), &steam);
    let (_, return_to) = app.begin().await;
    let query = answer(&return_to, "id_res");
    let (first, second) = tokio::join!(app.finish(&query), app.finish(&query));
    assert_eq!((first, second), (Ok(()), Err("login_rejected")));
}

#[tokio::test]
async fn guessed_and_foreign_returns_neither_sign_in_nor_end_the_login() {
    let dir = tempfile::tempdir().unwrap();
    let steam = steam(true, Duration::ZERO, 1).await;
    let app = open_with(dir.path(), &steam);
    assert_eq!(app.finish("state=").await, Err("login_rejected"));
    let (id, return_to) = app.begin().await;
    let foreign = format!("{RETURN_URL}?state={}", "0".repeat(64));
    for query in ["", "state=", &format!("state={id}")] {
        assert_eq!(app.finish(query).await, Err("login_rejected"));
    }
    assert_eq!(
        app.finish(&answer(&foreign, "id_res")).await,
        Err("login_rejected")
    );
    assert_eq!(app.account().await, None);
    assert_eq!(app.finish(&answer(&return_to, "id_res")).await, Ok(()));
}

#[tokio::test]
async fn an_answer_that_steam_does_not_confirm_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let steam = steam(false, Duration::ZERO, 1).await;
    let app = open_with(dir.path(), &steam);
    let (id, return_to) = app.begin().await;
    let query = answer(&return_to, "id_res");
    assert_eq!(app.finish(&query).await, Err("login_rejected"));
    assert_eq!(app.wait(&id).await, Err("login_rejected"));

    let (id, return_to) = app.begin().await;
    let query = answer(&return_to, "cancel");
    assert_eq!(app.finish(&query).await, Err("login_cancelled"));
    assert_eq!(app.wait(&id).await, Err("login_cancelled"));
    assert_eq!(app.account().await, None);
}

#[tokio::test]
async fn trouble_at_steam_is_not_reported_as_being_offline() {
    let dir = tempfile::tempdir().unwrap();
    let steam = MockServer::start().await;
    let failing = Mock::given(wiremock::matchers::any());
    let failing = failing.respond_with(ResponseTemplate::new(503));
    failing.mount(&steam).await;
    let app = open_with(dir.path(), &steam);
    let (id, return_to) = app.begin().await;
    let query = answer(&return_to, "id_res");
    assert_eq!(app.finish(&query).await, Err("steam_unavailable"));
    assert_eq!(app.wait(&id).await, Err("steam_unavailable"));
    let profile = app.engine.steam_set_profile(STEAM_ID).await;
    assert_eq!(profile.unwrap_err().code, "steam_unavailable");
}

#[tokio::test]
async fn a_newer_login_or_a_cancel_ends_the_older_one() {
    let dir = tempfile::tempdir().unwrap();
    let steam = steam(true, Duration::from_secs(5), 1).await;
    let app = open_with(dir.path(), &steam);
    let (old, old_return) = app.begin().await;
    let begin = async {
        tokio::time::sleep(Duration::from_millis(20)).await;
        app.begin().await
    };
    let (waited, (id, return_to)) = tokio::join!(app.wait(&old), begin);
    assert_eq!(waited, Err("login_cancelled"));
    let late = answer(&old_return, "id_res");
    assert_eq!(app.finish(&late).await, Err("login_rejected"));

    let query = answer(&return_to, "id_res");
    let cancel = async {
        while steam.received_requests().await.unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        app.engine.steam_cancel_login().await.unwrap();
    };
    let (finished, ()) = tokio::join!(app.finish(&query), cancel);
    assert_eq!(finished, Err("login_cancelled"));
    assert_eq!(app.wait(&id).await, Err("login_cancelled"));
    assert_eq!(app.account().await, None);
}

#[tokio::test(start_paused = true)]
async fn waiting_is_answered_after_25_seconds_and_the_login_expires_after_five_minutes() {
    let dir = tempfile::tempdir().unwrap();
    let app = open(dir.path(), &[]);
    let (id, return_to) = app.begin().await;
    let started = Instant::now();
    assert_eq!(app.wait(&id).await, Ok(None));
    assert_eq!(started.elapsed().as_secs(), 25);
    tokio::time::sleep(Duration::from_secs(275)).await;
    let late = answer(&return_to, "id_res");
    assert_eq!(app.finish(&late).await, Err("login_rejected"));
    assert_eq!(app.wait(&id).await, Err("login_timeout"));
}

#[tokio::test]
async fn links_and_the_widget_are_answered_as_plain_values() {
    let dir = tempfile::tempdir().unwrap();
    let app = open(dir.path(), &[]);
    let call = async |name: &str, args: Value| app.engine.dispatch(name, args).await;
    assert_eq!(
        call(
            "check_url",
            json!({ "url": "https://steamcommunity.com/id/x" })
        )
        .await,
        Ok(json!("https://steamcommunity.com/id/x"))
    );
    let foreign = call("check_url", json!({ "url": "https://evil.example/" })).await;
    assert_eq!(foreign.unwrap_err().code, "invalid_input");
    let widget = call("get_widget", json!({})).await.unwrap();
    assert_eq!(
        (&widget["version"], &widget["sell"]),
        (&json!(1), &json!([]))
    );
    let event = EngineEvent::Widget(serde_json::from_value(widget.clone()).unwrap());
    assert_eq!((event.name(), event.payload()), (Some("widget"), widget));
}
