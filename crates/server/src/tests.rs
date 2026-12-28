use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use base64::prelude::BASE64_STANDARD;
use futures::FutureExt;
use futures::future::BoxFuture;
use reqwest::header::{HOST, ORIGIN};
use reqwest::{Client, Method, RequestBuilder, Response, StatusCode};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use skinwatch_core::now_ms;
use skinwatch_engine::EngineError;
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::broadcast;
use tokio::time::timeout;
use url::Url;
use wiremock::matchers::{body_json, header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

use crate::login::{TRIES_FOR_ALL, TRIES_PER_ADDRESS};
use crate::routes::{CONTENT_POLICY, RETURN_POLICY, RETURN_STYLE};
use crate::{
    Asset, Backend, LoginConfig, MAX_CONNECTIONS, MAX_STREAMS_PER_DEVICE, Server, ServerConfig,
    ServerError, ServerEvent, addresses,
};

type Log<T> = Arc<Mutex<Vec<T>>>;

#[derive(Clone, Default)]
struct Fake {
    finished: Log<(String, Value)>,
}

impl Backend for Fake {
    fn dispatch(
        &self,
        command: String,
        args: Value,
    ) -> BoxFuture<'static, Result<Value, EngineError>> {
        let finished = Arc::clone(&self.finished);
        async move {
            match command.as_str() {
                "fail" => return Err(EngineError::new("invalid_input", "Das passt nicht.")),
                "crash" => panic!("kaputt"),
                "steam_finish_login" => {
                    let query = args["query"].as_str().unwrap();
                    let code = match query {
                        "state=gut" => return Ok(Value::Null),
                        "state=abbruch" => "login_cancelled",
                        _ => "login_rejected",
                    };
                    return Err(EngineError::new(code, "Das hat nicht geklappt."));
                }
                "slow" => tokio::time::sleep(Duration::from_millis(200)).await,
                _ => {}
            }
            finished.lock().unwrap().push((command, args.clone()));
            Ok(args)
        }
        .boxed()
    }
}

struct Setup {
    server: Server,
    backend: Fake,
    events: broadcast::Sender<ServerEvent>,
    asked_assets: Log<String>,
    client: Client,
    base: String,
}

async fn start(data_dir: &Path, public_url: Option<&str>) -> Setup {
    start_at(IpAddr::V4(Ipv4Addr::LOCALHOST), data_dir, public_url).await
}

async fn start_at(ip: IpAddr, data_dir: &Path, public_url: Option<&str>) -> Setup {
    start_with(ip, data_dir, public_url, None).await
}

async fn start_with(
    ip: IpAddr,
    data_dir: &Path,
    public_url: Option<&str>,
    login: Option<LoginConfig>,
) -> Setup {
    let backend = Fake::default();
    let (events, _) = broadcast::channel(4);
    let asked_assets = Log::default();
    let asked = Arc::clone(&asked_assets);
    let config = ServerConfig {
        bind: SocketAddr::new(ip, 0),
        data_dir: data_dir.to_path_buf(),
        public_url: public_url.map(|url| Url::parse(url).unwrap()),
        assets: Arc::new(move |path| {
            asked.lock().unwrap().push(path.to_owned());
            let mime = match path {
                "index.html" => "text/html",
                "assets/index-abc.js" => "text/javascript",
                "icon-192.png" => "image/png",
                _ => return None,
            };
            Some(Asset {
                bytes: path.as_bytes().to_vec(),
                mime: mime.into(),
            })
        }),
        login,
    };
    let server = Server::start(config, backend.clone(), events.clone())
        .await
        .unwrap();
    let base = format!("http://{}", server.address());
    Setup {
        server,
        backend,
        events,
        asked_assets,
        client: Client::new(),
        base,
    }
}

impl Setup {
    fn get(&self, path: &str) -> RequestBuilder {
        self.client.get(format!("{}{path}", self.base))
    }

    fn post(&self, path: &str) -> RequestBuilder {
        self.client
            .post(format!("{}{path}", self.base))
            .header(ORIGIN, &self.base)
    }

    async fn pair_with(&self, code: &str) -> Response {
        self.post("/pair")
            .json(&json!({ "code": code, "deviceName": "Handy" }))
            .send()
            .await
            .unwrap()
    }

    async fn call(&self, session: &str, command: &str, args: Value) -> Response {
        self.post(&format!("/api/{command}"))
            .header("cookie", session)
            .json(&args)
            .send()
            .await
            .unwrap()
    }

    async fn stream(&self, session: &str) -> Response {
        let request = self.get("/api/events").header("cookie", session);
        let response = request.send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        response
    }

    async fn pair(&self) -> String {
        let code = self.server.create_pairing().unwrap().code;
        let response = self.pair_with(&code).await;
        assert_eq!(response.status(), StatusCode::OK);
        cookie(&response).split(';').next().unwrap().to_owned()
    }

    fn finished(&self) -> usize {
        self.backend.finished.lock().unwrap().len()
    }

    async fn raw(&self, request: &str) -> String {
        let mut stream = TcpStream::connect(self.server.address()).await.unwrap();
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut answer = Vec::new();
        timeout(Duration::from_secs(5), stream.read_to_end(&mut answer))
            .await
            .unwrap()
            .unwrap();
        String::from_utf8(answer).unwrap()
    }
}

fn cookie(response: &Response) -> String {
    response.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .to_owned()
}

async fn expect_error(response: Response, status: StatusCode, code: &str) {
    assert_eq!(response.status(), status);
    let body: Value = response.json().await.unwrap();
    assert_eq!(body["code"], code);
    assert!(!body["message"].as_str().unwrap().is_empty());
}

async fn next(stream: &mut Response) -> Option<String> {
    let chunk = timeout(Duration::from_secs(2), stream.chunk()).await;
    let chunk = chunk.unwrap().unwrap()?;
    Some(String::from_utf8(chunk.to_vec()).unwrap())
}

fn event(name: &str, payload: Value) -> ServerEvent {
    ServerEvent {
        name: name.into(),
        payload,
    }
}

#[tokio::test]
async fn pairing_opens_the_api_until_logout() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let pairing = setup.server.create_pairing().unwrap();
    assert_eq!(
        pairing.url,
        format!("{}/#pair={}", setup.base, pairing.code)
    );
    assert!(pairing.qr_svg.contains("<svg"));
    assert!(pairing.expires_at > now_ms() + 4 * 60 * 1000);

    let session = setup.pair().await;
    let device: Value = setup
        .get("/api/session")
        .header("cookie", &session)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(device["name"], "Handy");
    assert_eq!(device["id"], setup.server.devices()[0].id);

    let args = json!({ "query": "AK-47", "limit": 5 });
    let answer = setup
        .post("/api/search_items")
        .header("cookie", &session)
        .json(&args)
        .send()
        .await
        .unwrap();
    assert_eq!(answer.headers()["cache-control"], "no-store");
    assert_eq!(answer.json::<Value>().await.unwrap(), args);
    let empty = setup
        .post("/api/get_state")
        .header("cookie", &session)
        .send()
        .await
        .unwrap();
    assert_eq!(empty.json::<Value>().await.unwrap(), json!({}));

    let logout = setup
        .post("/api/logout")
        .header("cookie", &session)
        .send()
        .await
        .unwrap();
    assert!(cookie(&logout).starts_with("skinwatch_session=; Path=/; Max-Age=0;"));
    assert!(setup.server.devices().is_empty());
    expect_error(
        setup
            .get("/api/session")
            .header("cookie", &session)
            .send()
            .await
            .unwrap(),
        StatusCode::UNAUTHORIZED,
        "unpaired",
    )
    .await;
}

#[tokio::test]
async fn used_expired_and_unreadable_codes_are_refused() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let code = setup.server.create_pairing().unwrap().code;
    assert_eq!(setup.pair_with(&code).await.status(), StatusCode::OK);
    expect_error(
        setup.pair_with(&code).await,
        StatusCode::FORBIDDEN,
        "invalid_code",
    )
    .await;

    let (expired, _) = setup
        .server
        .shared
        .pairings()
        .create(now_ms() - 5 * 60 * 1000)
        .unwrap();
    expect_error(
        setup.pair_with(&expired).await,
        StatusCode::FORBIDDEN,
        "invalid_code",
    )
    .await;

    let garbage = setup.post("/pair").body("kein json").send().await.unwrap();
    expect_error(garbage, StatusCode::BAD_REQUEST, "invalid_input").await;
    assert_eq!(setup.server.devices().len(), 1);
}

#[tokio::test]
async fn without_a_session_nothing_reaches_the_engine() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    setup.pair().await;
    for session in [
        "",
        "skinwatch_session=",
        "skinwatch_session=0000",
        "skinwatch_sessionx=1; andere=2",
    ] {
        for request in [
            setup.post("/api/get_state"),
            setup.post("/api/logout"),
            setup.get("/api/events"),
        ] {
            let response = request.header("cookie", session).send().await.unwrap();
            expect_error(response, StatusCode::UNAUTHORIZED, "unpaired").await;
        }
    }
    assert_eq!(setup.finished(), 0);
    assert_eq!(setup.server.devices().len(), 1);
}

#[tokio::test]
async fn events_arrive_until_the_device_is_revoked() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let revoked = setup.pair().await;
    let kept = setup.pair().await;
    let mut revoked_stream = setup
        .get("/api/events")
        .header("cookie", &revoked)
        .send()
        .await
        .unwrap();
    let mut kept_stream = setup
        .get("/api/events")
        .header("cookie", &kept)
        .send()
        .await
        .unwrap();
    assert_eq!(
        revoked_stream.headers()["content-type"],
        "text/event-stream"
    );

    setup
        .events
        .send(event("alert", json!({ "name": "★ Karambit\n| Doppler" })))
        .unwrap();
    let expected = "event: alert\ndata: {\"name\":\"★ Karambit\\n| Doppler\"}\n\n";
    assert_eq!(revoked_stream.chunk().await.unwrap().unwrap(), expected);
    assert_eq!(kept_stream.chunk().await.unwrap().unwrap(), expected);

    let id = setup.server.devices()[0].id.clone();
    assert!(setup.server.revoke(&id).unwrap());
    assert!(!setup.server.revoke(&id).unwrap());
    assert_eq!(
        timeout(Duration::from_secs(1), revoked_stream.chunk())
            .await
            .unwrap()
            .unwrap(),
        None
    );
    let refused = setup
        .post("/api/get_state")
        .header("cookie", &revoked)
        .send()
        .await
        .unwrap();
    expect_error(refused, StatusCode::UNAUTHORIZED, "unpaired").await;

    setup
        .events
        .send(event("prices-updated", Value::Null))
        .unwrap();
    assert_eq!(
        kept_stream.chunk().await.unwrap().unwrap(),
        "event: prices-updated\ndata: null\n\n"
    );
}

#[tokio::test]
async fn an_event_stream_that_fell_behind_ends_so_the_page_reloads() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.pair().await;
    let mut stream = setup
        .get("/api/events")
        .header("cookie", &session)
        .send()
        .await
        .unwrap();
    for _ in 0..5 {
        setup
            .events
            .send(event("prices-updated", Value::Null))
            .unwrap();
    }
    assert_eq!(
        timeout(Duration::from_secs(1), stream.chunk())
            .await
            .unwrap()
            .unwrap(),
        None
    );
}

#[tokio::test]
async fn changes_need_the_origin_of_the_page() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), Some("https://skins.example.org")).await;
    let session = setup.pair().await;
    let send = |origin: Option<&str>| {
        let request = setup
            .client
            .post(format!("{}/api/get_state", setup.base))
            .header("cookie", &session);
        origin
            .map_or(request.try_clone().unwrap(), |origin| {
                request.header(ORIGIN, origin)
            })
            .send()
    };
    let other_port = "http://127.0.0.1:1";
    for origin in [
        None,
        Some("null"),
        Some("https://evil.example"),
        Some(other_port),
        Some("http://skins.example.org"),
    ] {
        expect_error(
            send(origin).await.unwrap(),
            StatusCode::FORBIDDEN,
            "wrong_origin",
        )
        .await;
    }
    assert_eq!(setup.finished(), 0);
    assert_eq!(
        send(Some("https://skins.example.org"))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        send(Some(&setup.base)).await.unwrap().status(),
        StatusCode::OK
    );
}

#[tokio::test]
async fn only_own_host_names_are_answered() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), Some("https://skins.example.org")).await;
    for host in [
        "evil.example",
        "127.0.0.1.evil.example",
        "skins.example.org.evil.example",
        "8.8.8.8",
        "localhost.",
    ] {
        for path in ["/", "/api/session", "/api/events"] {
            let response = setup.get(path).header(HOST, host).send().await.unwrap();
            expect_error(response, StatusCode::FORBIDDEN, "wrong_host").await;
        }
    }
    for host in [
        "localhost",
        "LOCALHOST:8080",
        "127.0.0.1",
        "[::1]:80",
        "skins.example.org",
    ] {
        assert_eq!(
            setup
                .get("/")
                .header(HOST, host)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::OK,
            "{host}"
        );
    }
    let doubled = setup
        .raw("GET / HTTP/1.1\r\nHost: localhost\r\nHost: evil.example\r\nConnection: close\r\n\r\n")
        .await;
    assert!(doubled.starts_with("HTTP/1.1 403"));
}

#[tokio::test]
async fn cors_preflight_gets_no_permission() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    for (origin, path) in [
        ("https://evil.example", "/api/get_state"),
        (&setup.base, "/pair"),
        (&setup.base, "/"),
    ] {
        let response = setup
            .client
            .request(Method::OPTIONS, format!("{}{path}", setup.base))
            .header(ORIGIN, origin)
            .header("access-control-request-method", "POST")
            .send()
            .await
            .unwrap();
        assert!(response.status().is_client_error());
        assert!(
            !response
                .headers()
                .keys()
                .any(|name| name.as_str().starts_with("access-control"))
        );
    }
}

#[tokio::test]
async fn traversal_never_reaches_the_asset_source() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    for path in [
        "/../devices.json",
        "/assets/../../devices.json",
        "/assets/..",
        "/%2e%2e/%2e%2e/etc/passwd",
        "/assets/%2e%2e%2fdevices.json",
        "/..\\devices.json",
        "/.env",
        "/assets/.git/config",
    ] {
        let answer = setup
            .raw(&format!(
                "GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
            ))
            .await;
        let status = answer.split(' ').nth(1).unwrap().to_owned();
        assert!(status == "404" || status == "400", "{path}: {status}");
    }
    assert!(setup.asked_assets.lock().unwrap().is_empty());
}

#[tokio::test]
async fn static_files_have_fitting_cache_and_security_headers() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    for (path, mime, cache, body) in [
        ("/", "text/html", "no-cache", "index.html"),
        ("/irgendwo", "text/html", "no-cache", "index.html"),
        (
            "/assets/index-abc.js",
            "text/javascript",
            "public, max-age=31536000, immutable",
            "assets/index-abc.js",
        ),
        ("/icon-192.png", "image/png", "no-cache", "icon-192.png"),
    ] {
        let response = setup.get(path).send().await.unwrap();
        assert_eq!(response.headers()["content-type"], mime);
        assert_eq!(response.headers()["cache-control"], cache);
        assert_eq!(
            response.headers()["content-security-policy"],
            CONTENT_POLICY
        );
        assert_eq!(response.headers()["x-content-type-options"], "nosniff");
        assert_eq!(response.headers()["referrer-policy"], "no-referrer");
        assert_eq!(response.text().await.unwrap(), body);
    }
    for path in ["/assets/index-old.js", "/devices.json", "/api/a/b"] {
        expect_error(
            setup.get(path).send().await.unwrap(),
            StatusCode::NOT_FOUND,
            "not_found",
        )
        .await;
    }
    let manifest = setup.get("/manifest.webmanifest").send().await.unwrap();
    assert_eq!(
        manifest.headers()["content-type"],
        "application/manifest+json"
    );
    let manifest: Value = manifest.json().await.unwrap();
    assert_eq!(
        (&manifest["name"], &manifest["display"]),
        (&json!("Skinwatch"), &json!("standalone"))
    );
    assert_eq!(manifest["icons"][1]["src"], "/icon-512.png");
}

#[test]
fn picture_hosts_match_the_desktop_app() {
    let config: Value =
        serde_json::from_str(include_str!("../../../src-tauri/tauri.conf.json")).unwrap();
    let pictures = config["app"]["security"]["csp"]["img-src"]
        .as_str()
        .unwrap();
    assert!(CONTENT_POLICY.contains(&format!("img-src {pictures};")));
}

#[tokio::test]
async fn only_the_inventory_import_may_be_big() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.pair().await;
    let send = |command: &str, size: usize| {
        let request = setup
            .post(&format!("/api/{command}"))
            .header("cookie", &session);
        request.json(&json!({ "json": "x".repeat(size) })).send()
    };
    let mebibyte = 1024 * 1024;
    assert_eq!(
        send("import_inventory", 5 * mebibyte)
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    expect_error(
        send("import_inventory", 6 * mebibyte).await.unwrap(),
        StatusCode::PAYLOAD_TOO_LARGE,
        "too_large",
    )
    .await;
    expect_error(
        send("add_entry", 64 * 1024).await.unwrap(),
        StatusCode::PAYLOAD_TOO_LARGE,
        "too_large",
    )
    .await;
    assert_eq!(setup.finished(), 1);
}

#[tokio::test]
async fn engine_errors_crashes_and_odd_arguments_are_answered() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.pair().await;
    let send = |command: &str, body: &'static str| {
        setup
            .post(&format!("/api/{command}"))
            .header("cookie", &session)
            .body(body)
            .send()
    };
    expect_error(
        send("fail", "{}").await.unwrap(),
        StatusCode::BAD_REQUEST,
        "invalid_input",
    )
    .await;
    expect_error(
        send("crash", "{}").await.unwrap(),
        StatusCode::INTERNAL_SERVER_ERROR,
        "internal",
    )
    .await;
    expect_error(
        send("get_state", "[1]").await.unwrap(),
        StatusCode::BAD_REQUEST,
        "invalid_input",
    )
    .await;
    assert_eq!(setup.finished(), 0);
}

#[tokio::test]
async fn a_command_finishes_even_if_the_phone_disconnects() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.pair().await;
    let request = setup
        .post("/api/slow")
        .header("cookie", &session)
        .timeout(Duration::from_millis(50));
    assert!(request.send().await.unwrap_err().is_timeout());
    assert_eq!(setup.finished(), 0);
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(setup.finished(), 1);
}

#[tokio::test]
async fn the_cookie_is_secure_behind_https() {
    let dir = TempDir::new().unwrap();
    for (public_url, suffix) in [
        (None, "SameSite=Strict"),
        (Some("http://nas.local:8080"), "SameSite=Strict"),
        (Some("https://skins.example.org"), "SameSite=Strict; Secure"),
    ] {
        let setup = start(dir.path(), public_url).await;
        let pairing = setup.server.create_pairing().unwrap();
        assert!(pairing.url.starts_with(public_url.unwrap_or(&setup.base)));
        let paired = setup.pair_with(&pairing.code).await;
        let expected = format!("; Path=/; Max-Age=7776000; HttpOnly; {suffix}");
        assert!(cookie(&paired).ends_with(&expected));
        let session = cookie(&paired).split(';').next().unwrap().to_owned();
        assert_eq!(session.len(), "skinwatch_session=".len() + 64);
        let renewed = setup
            .get("/api/session")
            .header("cookie", &session)
            .send()
            .await
            .unwrap();
        assert_eq!(cookie(&renewed), cookie(&paired));
    }
}

#[tokio::test]
async fn a_public_address_with_a_path_is_refused() {
    let dir = TempDir::new().unwrap();
    for address in [
        "https://example.org/skins",
        "ftp://example.org",
        "https://user@example.org",
    ] {
        let config = ServerConfig {
            bind: "127.0.0.1:0".parse().unwrap(),
            data_dir: dir.path().to_path_buf(),
            public_url: Some(Url::parse(address).unwrap()),
            assets: Arc::new(|_| None),
            login: None,
        };
        let started = Server::start(config, Fake::default(), broadcast::channel(1).0).await;
        assert!(matches!(started, Err(ServerError::PublicUrl)));
    }
}

#[tokio::test]
async fn stopping_ends_streams_and_a_restart_keeps_devices() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.pair().await;
    let mut stream = setup
        .get("/api/events")
        .header("cookie", &session)
        .send()
        .await
        .unwrap();
    let address = setup.server.address();
    let devices = setup.server.devices();
    timeout(Duration::from_secs(1), setup.server.stop())
        .await
        .unwrap();
    assert_eq!(stream.chunk().await.unwrap(), None);
    assert!(TcpStream::connect(address).await.is_err());

    let restarted = start(dir.path(), None).await;
    assert_eq!(restarted.server.devices(), devices);
    let response = restarted
        .post("/api/get_state")
        .header("cookie", &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn dropping_the_server_closes_the_port() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let address = setup.server.address();
    drop(setup);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(TcpStream::connect(address).await.is_err());
}

#[tokio::test]
async fn wrong_guesses_never_lock_out_the_right_code() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let code = setup.server.create_pairing().unwrap().code;
    for _ in 0..5 {
        let guesses = (0..50).map(|_| setup.pair_with("0000-0000-0000"));
        for refused in futures::future::join_all(guesses).await {
            expect_error(refused, StatusCode::FORBIDDEN, "invalid_code").await;
        }
    }
    assert_eq!(setup.pair_with(&code).await.status(), StatusCode::OK);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_code_used_by_many_at_once_pairs_one_device() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let code = setup.server.create_pairing().unwrap().code;
    let answers = futures::future::join_all((0..50).map(|_| setup.pair_with(&code))).await;
    let paired = answers
        .iter()
        .filter(|answer| answer.status() == StatusCode::OK);
    assert_eq!(paired.count(), 1);
    assert_eq!(setup.server.devices().len(), 1);
}

#[tokio::test]
async fn pairing_requests_are_small() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let big = setup.pair_with(&"0".repeat(5_000)).await;
    expect_error(big, StatusCode::PAYLOAD_TOO_LARGE, "too_large").await;
}

#[tokio::test]
async fn a_paired_device_manages_the_others() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), Some("https://skins.example.org")).await;
    for command in ["phone_status", "phone_create_pairing", "phone_revoke"] {
        let refused = setup.call("", command, json!({ "id": "x" })).await;
        expect_error(refused, StatusCode::UNAUTHORIZED, "unpaired").await;
    }
    let first = setup.pair().await;
    let pairing = setup.call(&first, "phone_create_pairing", json!({})).await;
    let pairing: Value = pairing.json().await.unwrap();
    let link = pairing["url"].as_str().unwrap();
    let code = link
        .strip_prefix("https://skins.example.org/#pair=")
        .unwrap();
    assert!(pairing["qrSvg"].as_str().unwrap().contains("<svg"));
    assert!(pairing["expiresAt"].as_i64().unwrap() > now_ms());
    let second = setup.pair_with(code).await;
    let second = cookie(&second).split(';').next().unwrap().to_owned();

    let status = setup.call(&second, "phone_status", json!({})).await;
    let status: Value = status.json().await.unwrap();
    assert_eq!(status["enabled"], true);
    assert_eq!(status["url"], "https://skins.example.org");
    let devices = status["devices"].as_array().unwrap();
    let current: Vec<_> = devices.iter().map(|device| &device["current"]).collect();
    assert_eq!(current, [false, true]);
    let fields: Vec<_> = devices[0].as_object().unwrap().keys().collect();
    assert_eq!(fields, ["createdAt", "current", "id", "lastSeenAt", "name"]);

    let args = json!({ "id": devices[0]["id"] });
    let left = setup.call(&second, "phone_revoke", args).await;
    let left: Value = left.json().await.unwrap();
    assert_eq!(left["devices"].as_array().unwrap().len(), 1);
    let gone = setup.call(&first, "phone_status", json!({})).await;
    expect_error(gone, StatusCode::UNAUTHORIZED, "unpaired").await;
    let odd = setup
        .call(&second, "phone_revoke", json!({ "id": 5 }))
        .await;
    expect_error(odd, StatusCode::BAD_REQUEST, "invalid_input").await;
    assert_eq!(setup.finished(), 0);
}

#[tokio::test]
async fn market_keys_travel_only_encrypted_or_inside_the_computer() {
    let dir = TempDir::new().unwrap();
    let args = json!({ "id": "csfloat", "key": "geheim" });
    for public_url in [None, Some("https://skins.example.org")] {
        let setup = start(dir.path(), public_url).await;
        let session = setup.pair().await;
        let stored = setup.call(&session, "set_market_key", args.clone()).await;
        assert_eq!(stored.status(), StatusCode::OK);
    }

    let proxied = start(dir.path(), Some("http://nas.example")).await;
    let session = proxied.pair().await;
    let request = |origin: &str| {
        proxied
            .post("/api/set_market_key")
            .headers(reqwest::header::HeaderMap::from_iter([(
                ORIGIN,
                origin.parse().unwrap(),
            )]))
            .header("cookie", &session)
            .json(&args)
            .send()
    };
    let refused = request("http://nas.example").await.unwrap();
    expect_error(refused, StatusCode::FORBIDDEN, "unsupported").await;
    assert_eq!(
        request(&proxied.base).await.unwrap().status(),
        StatusCode::OK
    );

    let Some(ip) = addresses::reachable(Ipv4Addr::UNSPECIFIED.into()) else {
        return;
    };
    let setup = start_at(ip, dir.path(), None).await;
    let session = setup.pair().await;
    for command in ["set_market_key", "set%5Fmarket%5Fkey"] {
        let refused = setup.call(&session, command, args.clone()).await;
        expect_error(refused, StatusCode::FORBIDDEN, "unsupported").await;
    }
    assert_eq!(setup.finished(), 0);
}

#[tokio::test]
async fn behind_https_other_computers_must_use_the_public_name() {
    let dir = TempDir::new().unwrap();
    let Some(ip) = addresses::reachable(Ipv4Addr::UNSPECIFIED.into()) else {
        return;
    };
    let setup = start_at(ip, dir.path(), Some("https://skins.example.org")).await;
    for host in [&setup.base[7..], "localhost"] {
        let answer = setup.get("/").header(HOST, host).send().await.unwrap();
        expect_error(answer, StatusCode::FORBIDDEN, "wrong_host").await;
    }
    let public = setup.get("/").header(HOST, "skins.example.org");
    assert_eq!(public.send().await.unwrap().status(), StatusCode::OK);
}

#[tokio::test]
async fn an_unencrypted_page_under_the_public_name_changes_nothing() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), Some("https://skins.example.org")).await;
    let session = setup.pair().await;
    let send = |origin: &str| {
        setup
            .client
            .post(format!("{}/api/get_state", setup.base))
            .header(HOST, "skins.example.org")
            .header(ORIGIN, origin)
            .header("cookie", &session)
            .send()
    };
    let forged = send("http://skins.example.org").await.unwrap();
    expect_error(forged, StatusCode::FORBIDDEN, "wrong_origin").await;
    let genuine = send("https://skins.example.org").await.unwrap();
    assert_eq!(genuine.status(), StatusCode::OK);
}

#[tokio::test]
async fn browsers_are_told_to_stay_with_https() {
    let dir = TempDir::new().unwrap();
    for (public_url, expected) in [
        (None, None),
        (Some("http://nas.example"), None),
        (Some("https://skins.example.org"), Some("max-age=31536000")),
    ] {
        let setup = start(dir.path(), public_url).await;
        for path in ["/", "/api/session", "/steam/return"] {
            let answer = setup.get(path).send().await.unwrap();
            let sent = answer.headers().get("strict-transport-security");
            assert_eq!(sent.map(|value| value.to_str().unwrap()), expected);
        }
    }
}

#[tokio::test]
async fn a_planted_cookie_does_not_hide_the_real_session() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.pair().await;
    let both = format!("skinwatch_session={}; {session}", "0".repeat(64));
    let answer = setup.call(&both, "get_state", json!({})).await;
    assert_eq!(answer.status(), StatusCode::OK);
}

#[tokio::test]
async fn the_steam_login_returns_to_the_public_address() {
    let dir = TempDir::new().unwrap();
    for (public_url, base) in [
        (None, None),
        (
            Some("https://skins.example.org"),
            Some("https://skins.example.org"),
        ),
    ] {
        let setup = start(dir.path(), public_url).await;
        let refused = setup.call("", "steam_begin_login", json!({})).await;
        expect_error(refused, StatusCode::UNAUTHORIZED, "unpaired").await;
        let session = setup.pair().await;
        let forged = json!({ "returnUrl": "https://evil.example/steam/return" });
        let begun = setup.call(&session, "steam_begin_login", forged).await;
        let begun: Value = begun.json().await.unwrap();
        let base = base.unwrap_or(&setup.base);
        assert_eq!(begun["returnUrl"], format!("{base}/steam/return"));
    }
}

#[tokio::test]
async fn the_return_page_needs_no_session_and_runs_no_scripts() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    for (query, status, text) in [
        (
            "?state=gut",
            StatusCode::OK,
            "Geh jetzt zurück zu Skinwatch",
        ),
        ("?state=abbruch", StatusCode::OK, "abgebrochen"),
        (
            "?state=%3Cscript%3Ealert(1)%3C/script%3E",
            StatusCode::BAD_REQUEST,
            "nicht bestätigt",
        ),
        ("", StatusCode::BAD_REQUEST, "nicht bestätigt"),
    ] {
        let path = format!("/steam/return{query}");
        let request = setup.get(&path).header("sec-fetch-site", "cross-site");
        let answer = request.send().await.unwrap();
        assert_eq!(answer.status(), status);
        let headers = answer.headers();
        assert_eq!(headers["content-security-policy"], RETURN_POLICY);
        assert_eq!(headers["cache-control"], "no-store");
        assert_eq!(headers["referrer-policy"], "no-referrer");
        assert_eq!(headers.get("set-cookie"), None);
        let page = answer.text().await.unwrap();
        assert!(page.contains(text) && page.contains("href=\"skinwatch://open\""));
        assert!(!page.contains("script") && !page.contains("state"));
    }
    let session = setup.pair().await;
    let query = json!({ "query": "state=gut" });
    let direct = setup.call(&session, "steam_finish_login", query).await;
    expect_error(direct, StatusCode::NOT_FOUND, "not_found").await;
}

#[test]
fn the_return_page_allows_exactly_its_own_style() {
    let hash = BASE64_STANDARD.encode(Sha256::digest(RETURN_STYLE));
    assert!(RETURN_POLICY.contains(&format!("style-src 'sha256-{hash}';")));
    assert!(!RETURN_POLICY.contains("script") && !RETURN_POLICY.contains("unsafe"));
}

#[tokio::test]
async fn a_device_keeps_only_its_newest_streams() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let (busy, other) = (setup.pair().await, setup.pair().await);
    let mut untouched = setup.stream(&other).await;
    let mut streams = Vec::new();
    for _ in 0..=MAX_STREAMS_PER_DEVICE {
        streams.push(setup.stream(&busy).await);
    }
    assert_eq!(next(&mut streams[0]).await, None);
    let widget = event("widget", json!({ "version": 1 }));
    setup.events.send(widget).unwrap();
    let expected = "event: widget\ndata: {\"version\":1}\n\n";
    for stream in streams[1..].iter_mut().chain([&mut untouched]) {
        assert_eq!(next(stream).await.as_deref(), Some(expected));
    }
}

#[tokio::test]
async fn strangers_holding_every_connection_block_nobody() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.pair().await;
    let mut stream = setup.stream(&session).await;
    let slow_pairing = "POST /pair HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\nContent-Length: 100\r\n\r\n{";
    let mut held = Vec::new();
    for start in ["", "GET / HTTP/1.1\r\nHost: lo", slow_pairing] {
        for _ in 0..MAX_CONNECTIONS {
            let mut stranger = TcpStream::connect(setup.server.address()).await.unwrap();
            let _ = stranger.write_all(start.as_bytes()).await;
            held.push(stranger);
        }
        let answer = Client::new()
            .post(format!("{}/api/get_state", setup.base))
            .header(ORIGIN, &setup.base)
            .header("cookie", &session)
            .timeout(Duration::from_millis(500))
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), StatusCode::OK);
    }
    setup.events.send(event("alert", Value::Null)).unwrap();
    assert!(next(&mut stream).await.unwrap().starts_with("event: alert"));
}

#[tokio::test]
async fn silent_connections_are_closed() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let mut silent = TcpStream::connect(setup.server.address()).await.unwrap();
    let mut answer = Vec::new();
    timeout(Duration::from_secs(3), silent.read_to_end(&mut answer))
        .await
        .unwrap()
        .unwrap();
    assert!(answer.is_empty());
}

const OWNER: &str = "Ich@Example.org";
const PASSWORD: &str = "sehr-geheim";

async fn supabase() -> MockServer {
    let supabase = MockServer::start().await;
    let refused = json!({ "code": 400, "error_code": "invalid_credentials", "msg": "Invalid login credentials" });
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(400).set_body_json(refused))
        .with_priority(9)
        .mount(&supabase)
        .await;
    for (typed, email) in [
        ("ich@example.org", "ich@example.org"),
        ("fremd@example.org", "fremd@example.org"),
        (OWNER, "fremd@example.org"),
    ] {
        let user =
            json!({ "id": "1", "email": email, "email_confirmed_at": "2026-12-01T00:00:00Z" });
        Mock::given(method("POST"))
            .and(path("/auth/v1/token"))
            .and(query_param("grant_type", "password"))
            .and(header("apikey", "anon"))
            .and(body_json(json!({ "email": typed, "password": PASSWORD })))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "access_token": "supabase-token", "refresh_token": "r", "expires_in": 3600, "user": user,
            })))
            .mount(&supabase)
            .await;
    }
    supabase
}

fn accounts(supabase: &str) -> Option<LoginConfig> {
    Some(LoginConfig {
        supabase_url: Url::parse(supabase).unwrap(),
        supabase_key: "anon".into(),
        owner: OWNER.into(),
    })
}

async fn start_with_login(data_dir: &Path, public_url: Option<&str>, supabase: &str) -> Setup {
    let ip = IpAddr::V4(Ipv4Addr::LOCALHOST);
    start_with(ip, data_dir, public_url, accounts(supabase)).await
}

impl Setup {
    async fn log_in(&self, email: &str, password: &str) -> Response {
        self.post("/api/login")
            .json(&json!({ "email": email, "password": password, "deviceName": "Mac" }))
            .send()
            .await
            .unwrap()
    }

    async fn log_in_from(&self, forwarded: &str, password: &str) -> Response {
        self.client
            .post(format!("{}/api/login", self.base))
            .header(HOST, "skins.example.org")
            .header(ORIGIN, "https://skins.example.org")
            .header("x-forwarded-for", forwarded)
            .json(&json!({ "email": "ich@example.org", "password": password, "deviceName": "Mac" }))
            .send()
            .await
            .unwrap()
    }
}

#[tokio::test]
async fn the_owner_logs_in_and_gets_the_same_session_as_by_pairing() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let answer = setup.log_in(" ich@example.org ", PASSWORD).await;
    assert_eq!(answer.status(), StatusCode::OK);
    let cookie = cookie(&answer);
    assert!(cookie.ends_with("; Path=/; Max-Age=7776000; HttpOnly; SameSite=Strict"));
    let session = cookie.split(';').next().unwrap();
    let device: Value = answer.json().await.unwrap();
    assert_eq!(device["name"], "Mac");
    assert!(!device.to_string().contains("token"));
    assert_eq!(setup.server.devices().len(), 1);

    drop(supabase);
    let answer = setup.call(session, "echo", json!({ "a": 1 })).await;
    assert_eq!(answer.status(), StatusCode::OK);
    let answer = setup.call(session, "logout", json!({})).await;
    assert_eq!(answer.status(), StatusCode::OK);
    let answer = setup.call(session, "echo", json!({})).await;
    expect_error(answer, StatusCode::UNAUTHORIZED, "unpaired").await;
}

#[tokio::test]
async fn wrong_unknown_and_foreign_accounts_get_the_same_answer() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let mut answers = Vec::new();
    for (email, password) in [
        ("ich@example.org", "falsch"),
        ("niemand@example.org", PASSWORD),
        ("fremd@example.org", PASSWORD),
        (OWNER, PASSWORD),
    ] {
        let answer = setup.log_in(email, password).await;
        assert!(!answer.headers().contains_key("set-cookie"));
        answers.push((answer.status(), answer.text().await.unwrap()));
    }
    assert_eq!(answers[0].0, StatusCode::FORBIDDEN);
    assert!(answers[0].1.contains("invalid_login"));
    assert!(answers.iter().all(|answer| *answer == answers[0]));
    assert!(setup.server.devices().is_empty());
}

#[tokio::test]
async fn an_unconfirmed_account_is_just_a_failed_login() {
    let dir = TempDir::new().unwrap();
    let supabase = MockServer::start().await;
    let unconfirmed =
        json!({ "code": 400, "error_code": "email_not_confirmed", "msg": "Email not confirmed" });
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(400).set_body_json(unconfirmed))
        .mount(&supabase)
        .await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let answer = setup.log_in("ich@example.org", PASSWORD).await;
    expect_error(answer, StatusCode::FORBIDDEN, "invalid_login").await;
}

#[tokio::test]
async fn without_supabase_known_devices_and_pairing_still_work() {
    let dir = TempDir::new().unwrap();
    let setup = start_with_login(dir.path(), None, "http://127.0.0.1:9").await;
    let session = setup.pair().await;
    for _ in 0..=TRIES_PER_ADDRESS {
        let answer = setup.log_in("ich@example.org", PASSWORD).await;
        expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
    }
    let answer = setup.call(&session, "echo", json!({})).await;
    assert_eq!(answer.status(), StatusCode::OK);
    setup.pair().await;

    let supabase = MockServer::start().await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    for template in [
        ResponseTemplate::new(200).set_body_string("<html>"),
        ResponseTemplate::new(200).set_body_json(json!({ "user": { "id": "1" } })),
        ResponseTemplate::new(401).set_body_json(json!({ "message": "Invalid key" })),
        ResponseTemplate::new(503),
    ] {
        supabase.reset().await;
        Mock::given(method("POST"))
            .respond_with(template)
            .mount(&supabase)
            .await;
        let answer = setup.log_in("ich@example.org", PASSWORD).await;
        expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
    }
}

#[tokio::test]
async fn answers_that_break_supabase_use_up_tries() {
    let dir = TempDir::new().unwrap();
    let supabase = MockServer::start().await;
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(500))
        .mount(&supabase)
        .await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let answer = setup.log_in("ich\u{0}@example.org", PASSWORD).await;
    expect_error(answer, StatusCode::FORBIDDEN, "invalid_login").await;
    for _ in 1..TRIES_PER_ADDRESS {
        let answer = setup.log_in("ich@example.org", PASSWORD).await;
        expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
    }
    let answer = setup.log_in("ich@example.org", PASSWORD).await;
    expect_error(answer, StatusCode::TOO_MANY_REQUESTS, "too_many_tries").await;
    assert_eq!(
        supabase.received_requests().await.unwrap().len(),
        TRIES_PER_ADDRESS - 1
    );
}

#[tokio::test]
async fn the_page_learns_whether_a_login_exists() {
    let dir = TempDir::new().unwrap();
    let without = start(dir.path(), None).await;
    let with = start_with_login(dir.path(), None, "http://127.0.0.1:9").await;
    for (setup, expected) in [(&without, false), (&with, true)] {
        let answer = setup.get("/api/session").send().await.unwrap();
        assert_eq!(answer.status(), StatusCode::UNAUTHORIZED);
        let body: Value = answer.json().await.unwrap();
        assert_eq!(
            (&body["code"], &body["login"]),
            (&json!("unpaired"), &json!(expected))
        );
    }
    let answer = without.log_in("ich@example.org", PASSWORD).await;
    expect_error(answer, StatusCode::NOT_FOUND, "login_not_set_up").await;
}

#[tokio::test]
async fn guessing_passwords_is_stopped_per_address_and_for_all_together() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let public = Some("https://skins.example.org");
    let setup = start_with_login(dir.path(), public, &supabase.uri()).await;
    for guess in 0..TRIES_PER_ADDRESS {
        let forwarded = format!("198.51.100.{guess}, 203.0.113.7");
        let answer = setup.log_in_from(&forwarded, "falsch").await;
        expect_error(answer, StatusCode::FORBIDDEN, "invalid_login").await;
    }
    let answer = setup.log_in_from("203.0.113.7", PASSWORD).await;
    expect_error(answer, StatusCode::TOO_MANY_REQUESTS, "too_many_tries").await;
    let answer = setup.log_in_from("203.0.113.8", PASSWORD).await;
    assert_eq!(answer.status(), StatusCode::OK);

    for guess in TRIES_PER_ADDRESS..TRIES_FOR_ALL {
        let from = format!("198.18.{}.{}", guess / 256, guess % 256);
        let answer = setup.log_in_from(&from, "falsch").await;
        assert_eq!(answer.status(), StatusCode::FORBIDDEN);
    }
    let answer = setup.log_in_from("203.0.113.9", PASSWORD).await;
    expect_error(answer, StatusCode::TOO_MANY_REQUESTS, "too_many_tries").await;
    assert_eq!(
        supabase.received_requests().await.unwrap().len(),
        TRIES_FOR_ALL + 1
    );
}

#[tokio::test]
async fn without_a_public_address_nobody_can_pretend_another_one() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    for guess in 0..=TRIES_PER_ADDRESS {
        let answer = setup
            .post("/api/login")
            .header("x-forwarded-for", format!("203.0.113.{guess}"))
            .json(&json!({ "email": "a", "password": "b", "deviceName": "" }))
            .send()
            .await
            .unwrap();
        let blocked = guess == TRIES_PER_ADDRESS;
        assert_eq!(answer.status() == StatusCode::TOO_MANY_REQUESTS, blocked);
    }
}

#[tokio::test]
async fn login_requests_are_small_and_never_travel_unencrypted() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let answer = setup.log_in("ich@example.org", &"x".repeat(5_000)).await;
    expect_error(answer, StatusCode::PAYLOAD_TOO_LARGE, "too_large").await;
    let answer = setup.post("/api/login").body("{}").send().await.unwrap();
    expect_error(answer, StatusCode::BAD_REQUEST, "invalid_input").await;
    let foreign = setup
        .client
        .post(format!("{}/api/login", setup.base))
        .header(ORIGIN, "https://evil.example")
        .json(&json!({ "email": "ich@example.org", "password": PASSWORD, "deviceName": "" }));
    let answer = foreign.send().await.unwrap();
    expect_error(answer, StatusCode::FORBIDDEN, "wrong_origin").await;

    let Some(home) = addresses::reachable(Ipv4Addr::UNSPECIFIED.into()) else {
        return;
    };
    let login = accounts(&supabase.uri());
    let setup = start_with(home, dir.path(), None, login).await;
    let answer = setup.log_in("ich@example.org", PASSWORD).await;
    expect_error(answer, StatusCode::FORBIDDEN, "insecure").await;
    assert!(supabase.received_requests().await.unwrap().is_empty());
}
