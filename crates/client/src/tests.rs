use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use futures::future::{BoxFuture, FutureExt};
use serde_json::{Value, json};
use skinwatch_engine::EngineError;
use skinwatch_server::{
    Addressed, Answer, Backend, LoginConfig, Server, ServerConfig, ServerEvent,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
use wiremock::matchers::{body_json, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::*;

const TOKEN: &str = "0123456789abcdef";
const EMAIL: &str = "ich@example.org";

#[derive(Default)]
struct Commands {
    waits: AtomicUsize,
}

struct Shared(Arc<Commands>, broadcast::Sender<ServerEvent>);

impl Backend for Shared {
    fn has_room(&self) -> bool {
        true
    }

    fn listen(&self, _guest: Option<String>) -> Answer<broadcast::Receiver<ServerEvent>> {
        let events = self.1.subscribe();
        async move { Ok(events) }.boxed()
    }

    fn messages(&self) -> broadcast::Receiver<Addressed> {
        broadcast::Sender::new(1).subscribe()
    }

    fn finish_steam_login(&self, _query: String) -> Answer<()> {
        async move { Ok(()) }.boxed()
    }

    fn dispatch(&self, _guest: Option<String>, command: String, args: Value) -> Answer<Value> {
        let commands = Arc::clone(&self.0);
        async move {
            match command.as_str() {
                "echo" => Ok(args),
                "steam_begin_login" => Ok(
                    json!({ "id": "login", "url": "https://steamcommunity.com/openid/login?a=b" }),
                ),
                "steam_await_login" => {
                    assert_eq!(args, json!({ "id": "login" }));
                    match commands.waits.fetch_add(1, Ordering::Relaxed) {
                        0 | 1 => Ok(Value::Null),
                        _ => Ok(json!({ "steamId": "1" })),
                    }
                }
                _ => Err(EngineError::new("busy", "Es läuft schon etwas.")),
            }
        }
        .boxed()
    }

    fn contribute(&self, _from: String, packed: Vec<u8>) -> Answer<bool> {
        async move { Ok(packed == b"neu") }.boxed()
    }

    fn close(&self, _guest: String) -> BoxFuture<'static, ()> {
        async {}.boxed()
    }
}

struct Running {
    server: Server,
    events: broadcast::Sender<ServerEvent>,
    _supabase: MockServer,
}

impl Running {
    async fn sign_in(&self) -> Connection {
        let server = format!("http://{}", self.server.address());
        login(&server, EMAIL, "geheim", "Test-Mac").await.unwrap()
    }
}

async fn start(dir: &tempfile::TempDir, port: u16) -> Running {
    let supabase = MockServer::start().await;
    Mock::given(path("/auth/v1/token"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({ "user": { "email": EMAIL } })),
        )
        .mount(&supabase)
        .await;
    let user = json!({ "id": "00000000-0000-4000-8000-000000000002", "email": "neu@example.org" });
    Mock::given(path("/auth/v1/signup"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "user": user })))
        .mount(&supabase)
        .await;
    let events = broadcast::Sender::new(16);
    let config = ServerConfig {
        bind: SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
        data_dir: dir.path().into(),
        public_url: None,
        assets: Arc::new(|_| None),
        viewer_dir: None,
        login: LoginConfig {
            supabase_url: Url::parse(&supabase.uri()).unwrap(),
            supabase_key: "anon".into(),
            admin_key: None,
            owner: EMAIL.into(),
        },
    };
    let backend = Shared(Arc::default(), events.clone());
    let server = Server::start(config, backend).await.unwrap();
    Running {
        server,
        events,
        _supabase: supabase,
    }
}

async fn next(events: &mut UnboundedReceiver<ClientEvent>) -> ClientEvent {
    timeout(Duration::from_secs(20), events.recv())
        .await
        .expect("an event should have come")
        .expect("the client should still run")
}

fn client(address: SocketAddr) -> Client {
    Client::new(Connection {
        server: Url::parse(&format!("http://{address}")).unwrap(),
        token: TOKEN.into(),
    })
    .unwrap()
}

async fn accept(listener: &TcpListener, answer: &str) -> (TcpStream, String) {
    let (mut stream, _) = listener.accept().await.unwrap();
    let mut request = Vec::new();
    while !request.ends_with(b"\r\n\r\n") && !request.ends_with(b"}") {
        let mut buffer = [0; 1024];
        let read = stream.read(&mut buffer).await.unwrap();
        assert_ne!(read, 0);
        request.extend_from_slice(&buffer[..read]);
    }
    stream.write_all(answer.as_bytes()).await.unwrap();
    (stream, String::from_utf8(request).unwrap())
}

async fn listener() -> (TcpListener, SocketAddr) {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let address = listener.local_addr().unwrap();
    (listener, address)
}

const STREAM: &str = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n";

#[tokio::test]
async fn signs_in_calls_delivers_listens_and_logs_out_at_the_real_server() {
    let dir = tempfile::tempdir().unwrap();
    let running = start(&dir, 0).await;
    let connection = running.sign_in().await;
    assert_eq!(running.server.devices()[0].name, "Test-Mac");

    let client = Arc::new(Client::new(connection).unwrap());
    let args = json!({ "a": 1 });
    assert_eq!(client.call("echo", args.clone()).await.unwrap(), args);
    assert_eq!(client.call("echo", Value::Null).await.unwrap(), json!({}));
    assert_eq!(
        client.call("other", json!({})).await.unwrap_err(),
        ClientError::new("busy", "Es läuft schon etwas.")
    );
    assert!(client.contribute(b"neu".to_vec()).await.unwrap());
    assert!(!client.contribute(b"alt".to_vec()).await.unwrap());

    let (sender, mut events) = unbounded_channel();
    let listening = Arc::clone(&client);
    let run = tokio::spawn(async move { listening.run(sender).await });
    assert_eq!(next(&mut events).await, ClientEvent::Connection(true));
    let event = ServerEvent {
        name: "widget".into(),
        payload: json!({ "netCents": 5 }),
    };
    running.events.send(event).unwrap();
    assert_eq!(
        next(&mut events).await,
        ClientEvent::Server {
            name: "widget".into(),
            payload: json!({ "netCents": 5 })
        }
    );

    client.logout().await.unwrap();
    assert!(running.server.devices().is_empty());
    assert_eq!(next(&mut events).await, ClientEvent::Connection(false));
    assert_eq!(next(&mut events).await, ClientEvent::Unpaired);
    run.await.unwrap();
    assert_eq!(
        client.call("echo", json!({})).await.unwrap_err().code,
        "unpaired"
    );
    client.logout().await.unwrap();
}

#[tokio::test]
async fn a_new_account_is_connected_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let running = start(&dir, 0).await;
    let server = format!("http://{}", running.server.address());
    let entering = register(&server, "neu@example.org", "ein gutes Passwort", "Mac");
    let client = Client::new(entering.await.unwrap()).unwrap();
    let account = client.call("get_account", json!({})).await.unwrap();
    assert_eq!(account["email"], "neu@example.org");
    let taken = register(&server, EMAIL, "ein gutes Passwort", "Mac").await;
    assert_eq!(taken.unwrap_err().code, "account_exists");
}

#[tokio::test]
async fn comes_back_when_the_server_restarts() {
    let dir = tempfile::tempdir().unwrap();
    let running = start(&dir, 0).await;
    let port = running.server.address().port();
    let client = Arc::new(Client::new(running.sign_in().await).unwrap());
    let (sender, mut events) = unbounded_channel();
    let listening = Arc::clone(&client);
    tokio::spawn(async move { listening.run(sender).await });
    assert_eq!(next(&mut events).await, ClientEvent::Connection(true));

    running.server.stop().await;
    assert_eq!(next(&mut events).await, ClientEvent::Connection(false));
    assert_eq!(
        client.call("echo", json!({})).await.unwrap_err().code,
        "offline"
    );
    let running = start(&dir, port).await;
    client.reconnect();
    assert_eq!(next(&mut events).await, ClientEvent::Connection(true));
    client.reconnect();
    assert_eq!(next(&mut events).await, ClientEvent::Connection(true));
    drop(events);
    running.server.stop().await;
}

#[tokio::test]
async fn steam_login_opens_the_page_once_and_waits_for_the_account() {
    let dir = tempfile::tempdir().unwrap();
    let running = start(&dir, 0).await;
    let client = Client::new(running.sign_in().await).unwrap();
    let mut opened = None;
    let account = client
        .steam_login(|url| {
            opened = Some(url.to_owned());
            Ok(())
        })
        .await
        .unwrap();
    assert_eq!(
        opened.as_deref(),
        Some("https://steamcommunity.com/openid/login?a=b")
    );
    assert_eq!(account, json!({ "steamId": "1" }));
}

#[tokio::test]
async fn a_login_page_outside_steam_is_never_opened() {
    for url in [
        "http://steamcommunity.com/openid/login",
        "https://steamcommunity.com.example.org/",
        "https://example.org/",
        "file:///etc/hosts",
    ] {
        let (listener, address) = listener().await;
        let body = json!({ "id": "a", "url": url }).to_string();
        let answer = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        let serve = tokio::spawn(async move { accept(&listener, &answer).await });
        let result = client(address)
            .steam_login(|_| panic!("the page must stay closed"))
            .await;
        assert_eq!(result.unwrap_err().code, "unexpected_answer", "{url}");
        serve.await.unwrap();
    }
}

#[tokio::test]
async fn silence_counts_as_a_lost_connection_and_heartbeats_keep_it() {
    let (listener, address) = listener().await;
    let client = client(address);
    let (sender, mut events) = unbounded_channel();
    tokio::spawn(async move { client.run(sender).await });
    let (mut stream, request) = accept(&listener, STREAM).await;
    assert!(request.contains(&format!("cookie: skinwatch_session={TOKEN}\r\n")));
    assert_eq!(next(&mut events).await, ClientEvent::Connection(true));
    for _ in 0..4 {
        sleep(SILENCE_LIMIT / 2).await;
        stream.write_all(b":\n\n").await.unwrap();
    }
    assert!(events.is_empty());
    assert_eq!(next(&mut events).await, ClientEvent::Connection(false));
    let _again = accept(&listener, STREAM).await;
    assert_eq!(next(&mut events).await, ClientEvent::Connection(true));
}

#[tokio::test]
async fn only_skinwatch_itself_can_end_the_session() {
    let (listener, address) = listener().await;
    let client = client(address);
    let (sender, mut events) = unbounded_channel();
    tokio::spawn(async move { client.run(sender).await });
    let refusal = |status: &str, body: &str| {
        format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
    };
    let unpaired = r#"{"code":"unpaired","message":""}"#;
    accept(&listener, &refusal("401 Unauthorized", "<html>")).await;
    assert_eq!(next(&mut events).await, ClientEvent::Connection(false));
    accept(&listener, &refusal("403 Forbidden", unpaired)).await;
    accept(&listener, &refusal("502 Bad Gateway", unpaired)).await;
    accept(&listener, &refusal("401 Unauthorized", unpaired)).await;
    assert_eq!(next(&mut events).await, ClientEvent::Unpaired);
    assert_eq!(events.recv().await, None);
}

#[tokio::test]
async fn redirects_foreign_pages_and_huge_answers_are_refused() {
    for (answer, code) in [
        (
            "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/\r\nContent-Length: 0\r\n\r\n"
                .to_owned(),
            "unexpected_answer",
        ),
        (
            "HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\n<html>".to_owned(),
            "unexpected_answer",
        ),
        (
            format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
                MAX_ANSWER_BYTES + 1,
                " ".repeat(MAX_ANSWER_BYTES + 1)
            ),
            "too_large",
        ),
    ] {
        let (listener, address) = listener().await;
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let _ = stream.read(&mut [0; 4096]).await;
            let _ = stream.write_all(answer.as_bytes()).await;
            sleep(Duration::from_secs(5)).await;
        });
        let error = client(address)
            .call("get_state", json!({}))
            .await
            .unwrap_err();
        assert_eq!(error.code, code);
    }
}

#[tokio::test]
async fn commands_cannot_leave_their_path_and_push_stays_in_the_browser() {
    let client = client(SocketAddr::from((Ipv4Addr::LOCALHOST, 1)));
    for command in [
        "../login",
        "a/b",
        "a?b",
        "A",
        "%2e%2e",
        "push_key",
        "push_subscribe",
        "push_unsubscribe",
        "push_test",
    ] {
        assert_eq!(
            client.call(command, json!({})).await.unwrap_err().code,
            "unsupported",
            "{command}"
        );
    }
}

#[tokio::test]
async fn a_login_reads_the_token_and_never_counts_as_signed_out() {
    let (listener, address) = listener().await;
    let server = tokio::spawn(async move {
        let cookie = format!("Set-Cookie: skinwatch_session={TOKEN}; Path=/; HttpOnly");
        let good = format!(
            "HTTP/1.1 200 OK\r\n{cookie}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
        );
        let (_, request) = accept(&listener, &good).await;
        let odd = r#"{"code":"unpaired","message":"Dieses Gerät ist nicht angemeldet."}"#;
        let odd = format!(
            "HTTP/1.1 401 Unauthorized\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{odd}",
            odd.len()
        );
        accept(&listener, &odd).await;
        request
    });
    let link = format!("http://{address}");
    let connection = login(&link, EMAIL, "geheim", "Mac").await;
    let connection = connection.unwrap();
    assert_eq!(connection.token, TOKEN);
    assert_eq!(connection.server.as_str(), format!("{link}/"));
    let refused = login(&link, EMAIL, "geheim", "Mac").await;
    assert_eq!(refused.unwrap_err().code, "unexpected_answer");
    let request = server.await.unwrap();
    assert!(request.starts_with("POST /api/login HTTP/1.1"));
    assert!(request.contains(r#""password":"geheim""#));
}

#[tokio::test]
async fn a_recovery_sends_the_code_and_signs_in() {
    let server = MockServer::start().await;
    let given = json!({
        "email": EMAIL,
        "password": "ein neues Passwort",
        "code": "ABCD-EFGH",
        "deviceName": "Mac",
    });
    let cookie = format!("skinwatch_session={TOKEN}; Path=/; HttpOnly");
    let entered = ResponseTemplate::new(200)
        .insert_header("Set-Cookie", &*cookie)
        .set_body_json(json!({}));
    Mock::given(path("/api/recover"))
        .and(body_json(given))
        .respond_with(entered)
        .mount(&server)
        .await;
    let enter = |code: &'static str| {
        let server = server.uri();
        async move { recover(&server, EMAIL, "ein neues Passwort", code, "Mac").await }
    };
    assert_eq!(enter("ABCD-EFGH").await.unwrap().token, TOKEN);
    assert!(enter("falsch").await.is_err());
}

#[test]
fn only_the_public_pages_of_the_server_can_be_opened() {
    for (server, name, url) in [
        (
            "https://skins.example.org/",
            "impressum",
            "https://skins.example.org/impressum",
        ),
        (
            "skins.example.org",
            "datenschutz",
            "https://skins.example.org/datenschutz",
        ),
    ] {
        assert_eq!(page(server, name).unwrap().as_str(), url);
    }
    for name in ["", "api/logout", "../impressum", "Impressum"] {
        let refused = page("https://skins.example.org", name).unwrap_err();
        assert_eq!(refused.code, "invalid_input", "{name}");
    }
    let refused = page("http://skins.example.org", "impressum").unwrap_err();
    assert_eq!(refused.code, "insecure");
    assert_eq!(page("", "impressum").is_ok(), HOME.is_some());
}

#[test]
fn a_password_only_goes_to_an_encrypted_server() {
    for (address, server) in [
        (" skins.example.org ", "https://skins.example.org/"),
        (
            "https://skins.example.org:8443/",
            "https://skins.example.org:8443/",
        ),
        ("http://127.0.0.1:47800", "http://127.0.0.1:47800/"),
        ("http://localhost:47800", "http://localhost:47800/"),
    ] {
        assert_eq!(link::parse_server(address).unwrap().as_str(), server);
    }
    for (address, code) in [
        ("", "invalid_server"),
        ("https://", "invalid_server"),
        ("ftp://skins.example.org", "invalid_server"),
        ("https://skins.example.org/pfad", "invalid_server"),
        ("https://ich:geheim@skins.example.org", "invalid_server"),
        ("http://skins.example.org", "insecure"),
        ("http://192.168.178.20:47800", "insecure"),
    ] {
        assert_eq!(
            link::parse_server(address).unwrap_err().code,
            code,
            "{address}"
        );
    }
}

#[test]
fn a_stored_connection_is_checked_and_its_token_stays_hidden() {
    let connection = |server: &str, token: &str| Connection {
        server: Url::parse(server).unwrap(),
        token: token.into(),
    };
    let good = connection("https://example.org", TOKEN);
    assert!(!format!("{good:?}").contains(TOKEN));
    let stored = serde_json::to_string(&good).unwrap();
    assert_eq!(serde_json::from_str::<Connection>(&stored).unwrap(), good);
    assert!(Client::new(good).is_ok());
    for (bad, code) in [
        (connection("http://example.org", TOKEN), "insecure"),
        (connection("http://192.168.1.7:48730", TOKEN), "insecure"),
        (connection("https://example.org/a", TOKEN), "invalid_server"),
        (connection("https://example.org", ""), "unpaired"),
        (connection("https://example.org", "a; b=c"), "unpaired"),
    ] {
        assert_eq!(Client::new(bad).err().unwrap().code, code);
    }
}
