use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use futures::future::{BoxFuture, FutureExt};
use serde_json::{Value, json};
use skinwatch_engine::EngineError;
use skinwatch_server::{Backend, Server, ServerConfig, ServerEvent};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

use super::*;

const TOKEN: &str = "0123456789abcdef";

#[derive(Default)]
struct Commands {
    waits: AtomicUsize,
}

struct Shared(Arc<Commands>);

impl Backend for Shared {
    fn dispatch(
        &self,
        command: String,
        args: Value,
    ) -> BoxFuture<'static, Result<Value, EngineError>> {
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
}

struct Running {
    server: Server,
    events: broadcast::Sender<ServerEvent>,
}

async fn start(dir: &tempfile::TempDir, port: u16) -> Running {
    let events = broadcast::Sender::new(16);
    let config = ServerConfig {
        bind: SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
        data_dir: dir.path().into(),
        public_url: None,
        assets: Arc::new(|_| None),
        login: None,
    };
    let server = Server::start(config, Shared(Arc::default()), events.clone())
        .await
        .unwrap();
    Running { server, events }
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
async fn pairs_calls_listens_and_logs_out_at_the_real_server() {
    let dir = tempfile::tempdir().unwrap();
    let running = start(&dir, 0).await;
    let link = running.server.create_pairing().unwrap().url;
    let connection = pair(&link, "Test-Mac").await.unwrap();
    assert_eq!(running.server.devices()[0].name, "Test-Mac");
    assert_eq!(
        pair(&link, "Test-Mac").await.unwrap_err().code,
        "invalid_code"
    );

    let client = Arc::new(Client::new(connection).unwrap());
    let args = json!({ "a": 1 });
    assert_eq!(client.call("echo", args.clone()).await.unwrap(), args);
    assert_eq!(client.call("echo", Value::Null).await.unwrap(), json!({}));
    assert_eq!(
        client.call("other", json!({})).await.unwrap_err(),
        ClientError::new("busy", "Es läuft schon etwas.")
    );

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
async fn comes_back_when_the_server_restarts() {
    let dir = tempfile::tempdir().unwrap();
    let running = start(&dir, 0).await;
    let port = running.server.address().port();
    let link = running.server.create_pairing().unwrap().url;
    let client = Arc::new(Client::new(pair(&link, "Test").await.unwrap()).unwrap());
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
    let link = running.server.create_pairing().unwrap().url;
    let client = Client::new(pair(&link, "Test").await.unwrap()).unwrap();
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
async fn only_skinwatch_itself_can_end_the_pairing() {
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
async fn commands_cannot_leave_their_path() {
    let client = client(SocketAddr::from((Ipv4Addr::LOCALHOST, 1)));
    for command in ["../pair", "a/b", "a?b", "A", "%2e%2e"] {
        assert_eq!(
            client.call(command, json!({})).await.unwrap_err().code,
            "unsupported",
            "{command}"
        );
    }
}

#[tokio::test]
async fn a_login_gives_the_same_connection_as_a_pairing_link() {
    let (listener, address) = listener().await;
    let server = tokio::spawn(async move {
        let cookie = format!("Set-Cookie: skinwatch_session={TOKEN}; Path=/; HttpOnly");
        let good = format!(
            "HTTP/1.1 200 OK\r\n{cookie}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
        );
        let (_, request) = accept(&listener, &good).await;
        let old = r#"{"code":"unpaired","message":"Dieses Gerät ist nicht gekoppelt."}"#;
        let old = format!(
            "HTTP/1.1 401 Unauthorized\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{old}",
            old.len()
        );
        accept(&listener, &old).await;
        request
    });
    let link = format!("http://{address}");
    let connection = login(&link, "ich@example.org", "geheim", "Mac").await;
    let connection = connection.unwrap();
    assert_eq!(connection.token, TOKEN);
    assert_eq!(connection.server.as_str(), format!("{link}/"));
    let refused = login(&link, "ich@example.org", "geheim", "Mac").await;
    assert_eq!(refused.unwrap_err().code, "unexpected_answer");
    let request = server.await.unwrap();
    assert!(request.starts_with("POST /api/login HTTP/1.1"));
    assert!(request.contains(r#""password":"geheim""#));
}

#[tokio::test]
async fn a_server_without_login_says_so() {
    let dir = tempfile::tempdir().unwrap();
    let running = start(&dir, 0).await;
    let server = format!("http://{}", running.server.address());
    let refused = login(&server, "ich@example.org", "geheim", "Mac").await;
    let refused = refused.unwrap_err();
    assert_eq!(refused.code, "login_not_set_up");
    assert!(refused.message.contains("Code"));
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
fn links_are_read_in_both_forms() {
    let expected = |server: &str| (Url::parse(server).unwrap(), "ABCD-EFGH".to_owned());
    for (link, server) in [
        (
            " https://skins.example.org/#pair=ABCD-EFGH\n",
            "https://skins.example.org/",
        ),
        (
            "skinwatch://pair?link=https%3A%2F%2Fskins.example.org%2F%23pair%3DABCD-EFGH",
            "https://skins.example.org/",
        ),
        (
            "http://192.168.1.7:47800/#pair=ABCD-EFGH",
            "http://192.168.1.7:47800/",
        ),
        (
            "http://localhost:47800/#pair=ABCD-EFGH",
            "http://localhost:47800/",
        ),
        ("http://[::1]:80/#pair=ABCD-EFGH", "http://[::1]/"),
    ] {
        assert_eq!(link::parse(link).unwrap(), expected(server), "{link}");
    }
}

#[test]
fn unencrypted_public_addresses_and_other_links_are_refused() {
    for link in [
        "http://skins.example.org/#pair=ABCD",
        "http://8.8.8.8/#pair=ABCD",
        "http://100.64.0.1/#pair=ABCD",
        "http://localhost.example.org/#pair=ABCD",
        "http://[2001:db8::1]/#pair=ABCD",
        "skinwatch://pair?link=http%3A%2F%2Fexample.org%2F%23pair%3DABCD",
    ] {
        assert_eq!(link::parse(link).unwrap_err().code, "insecure", "{link}");
    }
    let long = format!("https://example.org/#pair={}", "A".repeat(65));
    for link in [
        "",
        "ABCD-EFGH",
        "https://example.org/",
        "https://example.org/#pair=",
        "https://example.org/#pair=a%20b",
        "https://example.org/path#pair=ABCD",
        "https://example.org/?a=b#pair=ABCD",
        "https://user@example.org/#pair=ABCD",
        "ftp://example.org/#pair=ABCD",
        "skinwatch://pair",
        "skinwatch://item?link=https%3A%2F%2Fexample.org%2F%23pair%3DABCD",
        "skinwatch://pair?link=skinwatch%3A%2F%2Fpair%3Flink%3Da",
        long.as_str(),
    ] {
        assert_eq!(
            link::parse(link).unwrap_err().code,
            "invalid_link",
            "{link}"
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
        (connection("https://example.org/a", TOKEN), "invalid_link"),
        (connection("https://example.org", ""), "unpaired"),
        (connection("https://example.org", "a; b=c"), "unpaired"),
    ] {
        assert_eq!(Client::new(bad).err().unwrap().code, code);
    }
}
