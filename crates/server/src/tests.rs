use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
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
use skinwatch_engine::EngineError;
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{Semaphore, broadcast};
use tokio::time::timeout;
use url::Url;
use wiremock::matchers::{body_json, header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

use crate::login::{TRIES_FOR_ALL, TRIES_PER_ADDRESS};
use crate::routes::{CONTENT_POLICY, RETURN_POLICY, RETURN_STYLE};
use crate::{
    Addressed, Answer, Asset, Backend, LoginConfig, MAX_CONNECTIONS, MAX_STREAMS, Server,
    ServerConfig, ServerError, ServerEvent,
};

mod accounts;
mod matches;
mod mcp;
mod push;
mod self_service;
mod viewer;

type Log<T> = Arc<Mutex<Vec<T>>>;

#[derive(Clone)]
struct Fake {
    finished: Log<(String, Value)>,
    delivered: Log<(String, usize)>,
    asked_by: Log<Option<String>>,
    closed: Log<String>,
    events: broadcast::Sender<ServerEvent>,
    events_of_guests: broadcast::Sender<ServerEvent>,
    messages: broadcast::Sender<Addressed>,
    is_full: Arc<AtomicBool>,
    released: Arc<Semaphore>,
}

impl Default for Fake {
    fn default() -> Self {
        Self {
            finished: Log::default(),
            delivered: Log::default(),
            asked_by: Log::default(),
            closed: Log::default(),
            events: broadcast::Sender::new(4),
            events_of_guests: broadcast::Sender::new(4),
            messages: broadcast::Sender::new(4),
            is_full: Arc::default(),
            released: Arc::new(Semaphore::new(0)),
        }
    }
}

impl Backend for Fake {
    fn has_room(&self) -> bool {
        !self.is_full.load(Ordering::Relaxed)
    }

    fn listen(&self, guest: Option<String>) -> Answer<broadcast::Receiver<ServerEvent>> {
        let events = match guest {
            Some(_) => &self.events_of_guests,
            None => &self.events,
        };
        let events = events.subscribe();
        async move { Ok(events) }.boxed()
    }

    fn messages(&self) -> broadcast::Receiver<Addressed> {
        self.messages.subscribe()
    }

    fn dispatch(&self, guest: Option<String>, command: String, args: Value) -> Answer<Value> {
        let finished = Arc::clone(&self.finished);
        let released = Arc::clone(&self.released);
        self.asked_by.lock().unwrap().push(guest);
        async move {
            match command.as_str() {
                "fail" => return Err(EngineError::new("invalid_input", "Das passt nicht.")),
                "crash" => panic!("kaputt"),
                "held" | "list_bargains" => drop(released.acquire().await),
                "slow" => tokio::time::sleep(Duration::from_millis(200)).await,
                _ => {}
            }
            finished.lock().unwrap().push((command, args.clone()));
            Ok(args)
        }
        .boxed()
    }

    fn picture(&self, _guest: Option<String>, name: String) -> Answer<Vec<u8>> {
        let picture = match &*name {
            "Sticker | 1/2 100% | Rio 2022" => Ok(b"RIFF0000WEBPbild".to_vec()),
            "Seite" => Ok(b"<html>".to_vec()),
            _ => Err(EngineError::new("not_found", "Unbekannt.")),
        };
        async { picture }.boxed()
    }

    fn finish_steam_login(&self, query: String) -> Answer<()> {
        async move {
            let code = match &*query {
                "state=gut" => return Ok(()),
                "state=abbruch" => "login_cancelled",
                _ => "login_rejected",
            };
            Err(EngineError::new(code, "Das hat nicht geklappt."))
        }
        .boxed()
    }

    fn contribute(&self, from: String, packed: Vec<u8>) -> Answer<bool> {
        let delivered = Arc::clone(&self.delivered);
        async move {
            if packed.is_empty() {
                return Err(EngineError::new("implausible", "Da fehlt etwas."));
            }
            delivered.lock().unwrap().push((from, packed.len()));
            Ok(true)
        }
        .boxed()
    }

    fn close(&self, guest: String) -> BoxFuture<'static, ()> {
        self.closed.lock().unwrap().push(guest);
        async {}.boxed()
    }
}

struct Setup {
    server: Server,
    backend: Fake,
    events: broadcast::Sender<ServerEvent>,
    asked_assets: Log<String>,
    client: Client,
    base: String,
    _supabase: Option<MockServer>,
}

async fn start(data_dir: &Path, public_url: Option<&str>) -> Setup {
    start_at(IpAddr::V4(Ipv4Addr::LOCALHOST), data_dir, public_url).await
}

async fn start_at(ip: IpAddr, data_dir: &Path, public_url: Option<&str>) -> Setup {
    let supabase = supabase().await;
    let setup = start_with(ip, data_dir, public_url, &supabase.uri()).await;
    Setup {
        _supabase: Some(supabase),
        ..setup
    }
}

async fn start_with(
    ip: IpAddr,
    data_dir: &Path,
    public_url: Option<&str>,
    supabase: &str,
) -> Setup {
    start_as(ip, data_dir, public_url, accounts(supabase)).await
}

async fn start_as(
    ip: IpAddr,
    data_dir: &Path,
    public_url: Option<&str>,
    login: LoginConfig,
) -> Setup {
    let backend = Fake::default();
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
                "assets/index-abc.js" | "sw.js" | "theme.js" => "text/javascript",
                "icon-192.png" | "icon-maskable-512.png" => "image/png",
                "landing/start.webp" => "image/webp",
                "robots.txt" => "text/plain; charset=utf-8",
                _ => return None,
            };
            Some(Asset {
                bytes: path.as_bytes().to_vec().into(),
                mime: mime.into(),
            })
        }),
        viewer_dir: Some(data_dir.join("3d")),
        login,
    };
    let server = Server::start(config, backend.clone()).await.unwrap();
    let base = format!("http://{}", server.address());
    Setup {
        server,
        events: backend.events.clone(),
        backend,
        asked_assets,
        client: Client::new(),
        base,
        _supabase: None,
    }
}

fn address_in_the_network() -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then_some(ip)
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

    async fn sign_in(&self) -> String {
        let response = self.log_in("ich@example.org", PASSWORD).await;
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
async fn a_login_opens_the_api_until_logout() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    let device: Value = setup
        .get("/api/session")
        .header("cookie", &session)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(device["name"], "Mac");
    assert_eq!(device["id"], setup.server.devices()[0].id);

    let args = json!({ "query": "AK-47", "limit": 5 });
    let answer = setup.call(&session, "search_items", args.clone()).await;
    assert_eq!(answer.headers()["cache-control"], "no-store");
    assert_eq!(answer.json::<Value>().await.unwrap(), args);
    let empty = setup
        .post("/api/get_state")
        .header("cookie", &session)
        .send()
        .await
        .unwrap();
    assert_eq!(empty.json::<Value>().await.unwrap(), json!({}));

    let logout = setup.call(&session, "logout", json!({})).await;
    assert!(cookie(&logout).starts_with("skinwatch_session=; Path=/; Max-Age=0;"));
    assert!(setup.server.devices().is_empty());
    let request = setup.get("/api/session").header("cookie", &session);
    let gone = request.send().await.unwrap();
    expect_error(gone, StatusCode::UNAUTHORIZED, "unpaired").await;
}

#[tokio::test]
async fn without_a_session_nothing_reaches_the_engine() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    setup.sign_in().await;
    for session in [
        "",
        "skinwatch_session=",
        "skinwatch_session=0000",
        "skinwatch_sessionx=1; andere=2",
    ] {
        for request in [
            setup.post("/api/get_state"),
            setup.post("/api/logout"),
            setup.post("/api/contribute").body("x"),
            setup.get("/api/events"),
        ] {
            let response = request.header("cookie", session).send().await.unwrap();
            expect_error(response, StatusCode::UNAUTHORIZED, "unpaired").await;
        }
    }
    assert_eq!(setup.finished(), 0);
    assert!(setup.backend.delivered.lock().unwrap().is_empty());
    assert_eq!(setup.server.devices().len(), 1);
}

#[tokio::test]
async fn events_arrive_until_the_device_is_removed() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let revoked = setup.sign_in().await;
    let kept = setup.sign_in().await;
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
    let removed = setup.call(&kept, "remove_device", json!({ "id": id }));
    assert_eq!(removed.await.status(), StatusCode::OK);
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
    let session = setup.sign_in().await;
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
    let session = setup.sign_in().await;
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
        (&setup.base, "/api/login"),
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
        ("/impressum", "text/html", "no-cache", "index.html"),
        ("/datenschutz", "text/html", "no-cache", "index.html"),
        ("/sw.js", "text/javascript", "no-cache", "sw.js"),
        ("/theme.js", "text/javascript", "no-cache", "theme.js"),
        (
            "/robots.txt",
            "text/plain; charset=utf-8",
            "no-cache",
            "robots.txt",
        ),
        (
            "/landing/start.webp",
            "image/webp",
            "public, max-age=86400",
            "landing/start.webp",
        ),
    ] {
        let response = setup.get(path).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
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
    assert_eq!(manifest["icons"][2]["purpose"], "maskable");
    assert_eq!(
        (&manifest["id"], &manifest["scope"]),
        (&json!("/"), &json!("/"))
    );
    let shortcuts = manifest["shortcuts"].as_array().unwrap().iter();
    let shortcuts: Vec<_> = shortcuts
        .map(|shortcut| (shortcut["name"].as_str(), shortcut["url"].as_str()))
        .collect();
    assert_eq!(
        shortcuts,
        [
            (Some("Tauschplan"), Some("/#plan")),
            (Some("Trade-Ups"), Some("/#tradeups")),
            (Some("Inventar"), Some("/#inventory")),
            (Some("Alarme"), Some("/#alerts")),
        ]
    );
    let policy = CONTENT_POLICY.split(';').map(str::trim);
    assert!(policy.into_iter().any(|rule| rule == "worker-src 'self'"));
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
async fn only_imports_may_be_big() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    let send = |command: &str, size: usize| {
        let request = setup
            .post(&format!("/api/{command}"))
            .header("cookie", &session);
        request.json(&json!({ "json": "x".repeat(size) })).send()
    };
    let mebibyte = 1024 * 1024;
    for command in ["import_inventory", "import_account"] {
        let answer = send(command, 5 * mebibyte).await.unwrap();
        assert_eq!(answer.status(), StatusCode::OK);
    }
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
    assert_eq!(setup.finished(), 2);
}

#[tokio::test]
async fn delivered_prices_carry_the_device_and_have_a_limit() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    let send = |size: usize| {
        let request = setup.post("/api/contribute").header("cookie", &session);
        request.body(vec![0; size]).send()
    };
    let mebibyte = 1024 * 1024;
    let taken = send(5 * mebibyte).await.unwrap();
    assert_eq!(
        taken.json::<Value>().await.unwrap(),
        json!({ "taken": true })
    );
    let big = send(7 * mebibyte).await.unwrap();
    expect_error(big, StatusCode::PAYLOAD_TOO_LARGE, "too_large").await;
    let refused = send(0).await.unwrap();
    expect_error(refused, StatusCode::UNPROCESSABLE_ENTITY, "implausible").await;
    let id = setup.server.devices()[0].id.clone();
    let delivered = setup.backend.delivered.lock().unwrap().clone();
    assert_eq!(delivered, [(id, 5 * mebibyte)]);
}

#[tokio::test]
async fn engine_errors_crashes_and_odd_arguments_are_answered() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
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
    let session = setup.sign_in().await;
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
        let entered = setup.log_in("ich@example.org", PASSWORD).await;
        let expected = format!("; Path=/; Max-Age=7776000; HttpOnly; {suffix}");
        assert!(cookie(&entered).ends_with(&expected));
        let session = cookie(&entered).split(';').next().unwrap().to_owned();
        assert_eq!(session.len(), "skinwatch_session=".len() + 64);
        let renewed = setup
            .get("/api/session")
            .header("cookie", &session)
            .send()
            .await
            .unwrap();
        assert_eq!(cookie(&renewed), cookie(&entered));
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
            viewer_dir: None,
            login: accounts("http://127.0.0.1:9"),
        };
        let started = Server::start(config, Fake::default()).await;
        assert!(matches!(started, Err(ServerError::PublicUrl)));
    }
}

#[tokio::test]
async fn stopping_ends_streams_and_a_restart_keeps_devices() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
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
async fn the_account_lists_its_devices_and_can_sign_them_out() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), Some("https://skins.example.org")).await;
    for command in ["get_account", "remove_device"] {
        let refused = setup.call("", command, json!({ "id": "x" })).await;
        expect_error(refused, StatusCode::UNAUTHORIZED, "unpaired").await;
    }
    let first = setup.sign_in().await;
    let second = setup.sign_in().await;
    let account = setup.call(&second, "get_account", json!({})).await;
    let account: Value = account.json().await.unwrap();
    assert_eq!(account["email"], OWNER);
    assert_eq!(account["url"], "https://skins.example.org");
    let devices = account["devices"].as_array().unwrap();
    let current: Vec<_> = devices.iter().map(|device| &device["current"]).collect();
    assert_eq!(current, [false, true]);
    let fields: Vec<_> = devices[0].as_object().unwrap().keys().collect();
    assert_eq!(
        fields,
        ["createdAt", "current", "id", "lastSeenAt", "name", "push"]
    );

    let args = json!({ "id": devices[0]["id"] });
    let left = setup.call(&second, "remove_device", args).await;
    let left: Value = left.json().await.unwrap();
    assert_eq!(left["devices"].as_array().unwrap().len(), 1);
    let gone = setup.call(&first, "get_account", json!({})).await;
    expect_error(gone, StatusCode::UNAUTHORIZED, "unpaired").await;
    let odd = setup.call(&second, "remove_device", json!({ "id": 5 }));
    expect_error(odd.await, StatusCode::BAD_REQUEST, "invalid_input").await;
    assert_eq!(setup.finished(), 0);
}

#[tokio::test]
async fn market_keys_travel_only_encrypted_or_inside_the_computer() {
    let dir = TempDir::new().unwrap();
    let args = json!({ "id": "csfloat", "key": "geheim" });
    for public_url in [None, Some("https://skins.example.org")] {
        let setup = start(dir.path(), public_url).await;
        let session = setup.sign_in().await;
        let stored = setup.call(&session, "set_market_key", args.clone()).await;
        assert_eq!(stored.status(), StatusCode::OK);
    }

    let proxied = start(dir.path(), Some("http://nas.example")).await;
    let session = proxied.sign_in().await;
    let request = |origin: &str| {
        proxied
            .post("/api/set_market_key")
            .headers([(ORIGIN, origin.parse().unwrap())].into_iter().collect())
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
    let hidden = proxied
        .post("/api/set%5Fmarket%5Fkey")
        .headers(
            [(ORIGIN, "http://nas.example".parse().unwrap())]
                .into_iter()
                .collect(),
        )
        .header("cookie", &session)
        .json(&args);
    let refused = hidden.send().await.unwrap();
    expect_error(refused, StatusCode::FORBIDDEN, "unsupported").await;
}

#[tokio::test]
async fn other_computers_reach_only_the_public_name() {
    let dir = TempDir::new().unwrap();
    let Some(ip) = address_in_the_network() else {
        return;
    };
    let setup = start_at(ip, dir.path(), None).await;
    let answer = setup.get("/").send().await.unwrap();
    expect_error(answer, StatusCode::FORBIDDEN, "wrong_host").await;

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
    let session = setup.sign_in().await;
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
    let session = setup.sign_in().await;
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
        let session = setup.sign_in().await;
        let forged = json!({ "returnUrl": "https://evil.example/steam/return" });
        let begun = setup.call(&session, "steam_begin_login", forged).await;
        let begun: Value = begun.json().await.unwrap();
        let here = setup.base.replace("127.0.0.1", "localhost");
        let base = base.unwrap_or(&here);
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
    let session = setup.sign_in().await;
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
    let (busy, other) = (setup.sign_in().await, setup.sign_in().await);
    let mut untouched = setup.stream(&other).await;
    let mut streams = Vec::new();
    for _ in 0..=MAX_STREAMS {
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
    let session = setup.sign_in().await;
    let mut stream = setup.stream(&session).await;
    let slow_login = "POST /api/login HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\nContent-Length: 100\r\n\r\n{";
    let mut held = Vec::new();
    for start in ["", "GET / HTTP/1.1\r\nHost: lo", slow_login] {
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

#[tokio::test]
async fn a_refused_request_keeps_the_connection_or_announces_its_end() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let head = |length: usize| {
        format!(
            "POST /api/get_state HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\nContent-Length: {length}\r\n\r\n"
        )
    };
    let mut stream = TcpStream::connect(setup.server.address()).await.unwrap();
    for _ in 0..2 {
        stream.write_all(head(2).as_bytes()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        stream.write_all(b"{}").await.unwrap();
        let mut answer = vec![0; 4096];
        let read = timeout(Duration::from_secs(2), stream.read(&mut answer));
        let length = read.await.unwrap().unwrap();
        let answer = String::from_utf8_lossy(&answer[..length]);
        assert!(answer.starts_with("HTTP/1.1 401"), "{answer}");
    }
    let answer = setup.raw(&head(100_000)).await.to_lowercase();
    assert!(answer.starts_with("http/1.1 401"), "{answer}");
    assert!(answer.contains("connection: close"), "{answer}");
}

const OWNER: &str = "Ich@Example.org";
const PASSWORD: &str = "sehr-geheim";
const ADMIN_KEY: &str = "admin-geheim";
const OWNER_ID: &str = "00000000-0000-4000-8000-000000000001";
const GUEST_ID: &str = "00000000-0000-4000-8000-000000000002";

async fn supabase() -> MockServer {
    let supabase = MockServer::start().await;
    let refused = json!({ "code": 400, "error_code": "invalid_credentials", "msg": "Invalid login credentials" });
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(400).set_body_json(refused))
        .with_priority(9)
        .mount(&supabase)
        .await;
    for (typed, id, email) in [
        ("ich@example.org", OWNER_ID, "ich@example.org"),
        ("gast@example.org", GUEST_ID, "gast@example.org"),
        ("ohne-konto@example.org", "1", "ohne-konto@example.org"),
    ] {
        let user =
            json!({ "id": id, "email": email, "email_confirmed_at": "2026-12-01T00:00:00Z" });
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

fn accounts(supabase: &str) -> LoginConfig {
    LoginConfig {
        supabase_url: Url::parse(supabase).unwrap(),
        supabase_key: "anon".into(),
        admin_key: Some(ADMIN_KEY.into()),
        owner: OWNER.into(),
    }
}

async fn start_with_login(data_dir: &Path, public_url: Option<&str>, supabase: &str) -> Setup {
    let ip = IpAddr::V4(Ipv4Addr::LOCALHOST);
    start_with(ip, data_dir, public_url, supabase).await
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
async fn a_session_shows_no_token_and_outlives_supabase() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let answer = setup.log_in(" ich@example.org ", PASSWORD).await;
    assert_eq!(answer.status(), StatusCode::OK);
    let cookie = cookie(&answer);
    assert!(cookie.ends_with("; Path=/; Max-Age=7776000; HttpOnly; SameSite=Strict"));
    let session = cookie.split(';').next().unwrap();
    let device: Value = answer.json().await.unwrap();
    assert!(!device.to_string().contains("token"));

    drop(supabase);
    let answer = setup.call(session, "echo", json!({ "a": 1 })).await;
    assert_eq!(answer.status(), StatusCode::OK);
}

#[tokio::test]
async fn wrong_and_unknown_logins_get_the_same_answer() {
    let dir = TempDir::new().unwrap();
    let supabase = supabase().await;
    let setup = start_with_login(dir.path(), None, &supabase.uri()).await;
    let mut answers = Vec::new();
    for (email, password) in [
        ("ich@example.org", "falsch"),
        ("niemand@example.org", PASSWORD),
        ("gast@example.org", "falsch"),
    ] {
        let answer = setup.log_in(email, password).await;
        assert!(!answer.headers().contains_key("set-cookie"));
        answers.push((answer.status(), answer.text().await.unwrap()));
    }
    assert_eq!(answers[0].0, StatusCode::FORBIDDEN);
    assert!(answers[0].1.contains("invalid_login"));
    assert!(answers.iter().all(|answer| *answer == answers[0]));
    let answer = setup.log_in("ohne-konto@example.org", PASSWORD).await;
    expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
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
async fn without_supabase_known_devices_still_work() {
    let dir = TempDir::new().unwrap();
    let session = start(dir.path(), None).await.sign_in().await;
    let setup = start_with_login(dir.path(), None, "http://127.0.0.1:9").await;
    for _ in 0..=TRIES_PER_ADDRESS {
        let answer = setup.log_in("ich@example.org", PASSWORD).await;
        expect_error(answer, StatusCode::FAILED_DEPENDENCY, "login_unavailable").await;
    }
    let answer = setup.call(&session, "echo", json!({})).await;
    assert_eq!(answer.status(), StatusCode::OK);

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

    let setup = start_with_login(dir.path(), Some("http://nas.example"), &supabase.uri()).await;
    let request = setup
        .client
        .post(format!("{}/api/login", setup.base))
        .header(HOST, "nas.example")
        .header(ORIGIN, "http://nas.example")
        .json(&json!({ "email": "ich@example.org", "password": PASSWORD, "deviceName": "" }));
    let answer = request.send().await.unwrap();
    expect_error(answer, StatusCode::FORBIDDEN, "insecure").await;
    assert!(supabase.received_requests().await.unwrap().is_empty());
}
