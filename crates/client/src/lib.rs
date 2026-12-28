mod link;
mod sse;
#[cfg(test)]
mod tests;

use std::sync::{Mutex, PoisonError};
use std::time::Duration;

pub use link::Connection;
use reqwest::header::{
    ACCEPT, ACCEPT_ENCODING, CONTENT_ENCODING, CONTENT_TYPE, COOKIE, HeaderMap, HeaderValue,
    ORIGIN, SET_COOKIE,
};
use reqwest::redirect::Policy;
use reqwest::{RequestBuilder, Response, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::Notify;
use tokio::sync::mpsc::UnboundedSender;
use tokio::time::{Instant, sleep, timeout};

const USER_AGENT: &str = concat!("Skinwatch/", env!("CARGO_PKG_VERSION"));
const HOME: Option<&str> = option_env!("VITE_SKINWATCH_SERVER");
const COOKIE_NAME: &str = "skinwatch_session";
const STEAM_HOST: &str = "steamcommunity.com";
const MAX_ANSWER_BYTES: usize = 32 * 1024 * 1024;
const CONNECT_LIMIT: Duration = Duration::from_secs(10);
const ANSWER_LIMIT: Duration = Duration::from_secs(90);
const OPEN_LIMIT: Duration = Duration::from_secs(20);
const LOGIN_LIMIT: Duration = Duration::from_secs(15 * 60);
const LOGIN_RETRIES: u32 = 5;
const SILENCE_LIMIT: Duration = if cfg!(test) {
    Duration::from_millis(300)
} else {
    Duration::from_secs(50)
};
const FIRST_PAUSE: Duration = if cfg!(test) {
    Duration::from_millis(50)
} else {
    Duration::from_secs(1)
};
const LONGEST_PAUSE: Duration = Duration::from_secs(60);
const STABLE_AFTER: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, thiserror::Error)]
#[error("{message}")]
pub struct ClientError {
    pub code: String,
    pub message: String,
}

impl ClientError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }

    fn offline() -> Self {
        Self::new(
            "offline",
            "Keine Verbindung zum Server. Prüfe, ob du online bist.",
        )
    }

    fn unpaired() -> Self {
        Self::new(
            "unpaired",
            "Du bist auf diesem Gerät nicht mehr angemeldet.",
        )
    }

    fn unexpected() -> Self {
        Self::new(
            "unexpected_answer",
            "Der Server antwortet anders als erwartet. Läuft dort Skinwatch?",
        )
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ClientEvent {
    Server { name: String, payload: Value },
    Connection(bool),
    Unpaired,
}

pub async fn login(
    server: &str,
    email: &str,
    password: &str,
    device_name: &str,
) -> Result<Connection, ClientError> {
    let given = json!({ "email": email, "password": password, "deviceName": device_name });
    enter("/api/login", server, given).await
}

pub async fn register(
    server: &str,
    email: &str,
    password: &str,
    device_name: &str,
) -> Result<Connection, ClientError> {
    let given = json!({ "email": email, "password": password, "deviceName": device_name });
    enter("/api/register", server, given).await
}

pub async fn recover(
    server: &str,
    email: &str,
    password: &str,
    code: &str,
    device_name: &str,
) -> Result<Connection, ClientError> {
    let given = json!({
        "email": email,
        "password": password,
        "code": code,
        "deviceName": device_name,
    });
    enter("/api/recover", server, given).await
}

pub fn page(server: &str, name: &str) -> Result<Url, ClientError> {
    if !matches!(name, "impressum" | "datenschutz") {
        return Err(ClientError::new(
            "invalid_input",
            "Diese Seite gibt es nicht.",
        ));
    }
    let server = match server {
        "" => HOME.unwrap_or_default(),
        _ => server,
    };
    Ok(address(&link::parse_server(server)?, &format!("/{name}")))
}

async fn enter(path: &str, server: &str, given: Value) -> Result<Connection, ClientError> {
    let server = link::parse_server(server)?;
    let response = send(post(&http()?, &server, path).json(&given)).await?;
    let token = session_token(response.headers());
    answer(response).await.map_err(|error| match &*error.code {
        "unpaired" => ClientError::unexpected(),
        _ => error,
    })?;
    Ok(Connection {
        server,
        token: token.ok_or_else(ClientError::unexpected)?,
    })
}

fn http() -> Result<reqwest::Client, ClientError> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(CONNECT_LIMIT)
        .redirect(Policy::none())
        .no_proxy()
        .build()
        .map_err(|_| ClientError::new("tls", "Sichere Verbindungen sind gerade nicht möglich."))
}

fn post(http: &reqwest::Client, server: &Url, path: &str) -> RequestBuilder {
    http.post(address(server, path))
        .header(ORIGIN, server.origin().ascii_serialization())
        .timeout(ANSWER_LIMIT)
}

fn address(server: &Url, path: &str) -> Url {
    let mut url = server.clone();
    url.set_path(path);
    url
}

async fn send(request: RequestBuilder) -> Result<Response, ClientError> {
    request.send().await.map_err(|_| ClientError::offline())
}

fn session_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok()?.split(';').next())
        .filter_map(|cookie| cookie.trim().strip_prefix(COOKIE_NAME)?.strip_prefix('='))
        .find(|token| link::is_token(token))
        .map(str::to_owned)
}

async fn answer(mut response: Response) -> Result<Value, ClientError> {
    let status = response.status();
    if matches!(status.as_u16(), 502..=504) {
        return Err(ClientError::offline());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ClientError::offline())? {
        if body.len() + chunk.len() > MAX_ANSWER_BYTES {
            return Err(ClientError::new(
                "too_large",
                "Die Antwort des Servers ist zu groß.",
            ));
        }
        body.extend_from_slice(&chunk);
    }
    if status.is_success() {
        return serde_json::from_slice(&body).map_err(|_| ClientError::unexpected());
    }
    let error: ClientError =
        serde_json::from_slice(&body).map_err(|_| ClientError::unexpected())?;
    match (status, error.code.as_str()) {
        (StatusCode::UNAUTHORIZED, "unpaired") => Err(ClientError::unpaired()),
        (_, "unpaired") => Err(ClientError::unexpected()),
        _ => Err(error),
    }
}

pub struct Client {
    server: Url,
    cookie: HeaderValue,
    http: Mutex<reqwest::Client>,
    wake: Notify,
}

enum Lost {
    Offline,
    Unpaired,
    NobodyListens,
}

impl Client {
    pub fn new(connection: Connection) -> Result<Self, ClientError> {
        connection.check()?;
        let mut cookie = HeaderValue::from_str(&format!("{COOKIE_NAME}={}", connection.token))
            .map_err(|_| ClientError::unpaired())?;
        cookie.set_sensitive(true);
        Ok(Self {
            server: connection.server,
            cookie,
            http: Mutex::new(http()?),
            wake: Notify::new(),
        })
    }

    pub fn server(&self) -> &Url {
        &self.server
    }

    pub async fn call(&self, command: &str, args: Value) -> Result<Value, ClientError> {
        if !command
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
        {
            return Err(ClientError::new("unsupported", "Das gibt es hier nicht."));
        }
        if command.starts_with("push_") {
            return Err(ClientError::new("unsupported", "Das geht nur im Browser."));
        }
        let args = if args.is_null() { json!({}) } else { args };
        self.ask(command, |request| request.json(&args)).await
    }

    pub async fn contribute(&self, packed: Vec<u8>) -> Result<bool, ClientError> {
        let answer = self
            .ask("contribute", |request| {
                request
                    .header(CONTENT_TYPE, "application/json")
                    .header(CONTENT_ENCODING, "gzip")
                    .body(packed)
            })
            .await?;
        Ok(answer["taken"] == true)
    }

    async fn ask(
        &self,
        command: &str,
        fill: impl FnOnce(RequestBuilder) -> RequestBuilder,
    ) -> Result<Value, ClientError> {
        let request = post(&self.http(), &self.server, &format!("/api/{command}"))
            .header(COOKIE, self.cookie.clone());
        let result = answer(send(fill(request)).await?).await;
        if result.as_ref().is_err_and(|error| error.code == "unpaired") {
            self.wake.notify_one();
        }
        result
    }

    pub async fn steam_login(
        &self,
        open: impl FnOnce(&str) -> Result<(), ClientError> + Send,
    ) -> Result<Value, ClientError> {
        #[derive(Deserialize)]
        struct Login {
            id: String,
            url: Url,
        }
        let begun = self.call("steam_begin_login", json!({})).await?;
        let login: Login = serde_json::from_value(begun).map_err(|_| ClientError::unexpected())?;
        if login.url.scheme() != "https" || login.url.host_str() != Some(STEAM_HOST) {
            return Err(ClientError::unexpected());
        }
        open(login.url.as_str())?;
        let started = Instant::now();
        let mut failures = 0;
        while started.elapsed() < LOGIN_LIMIT {
            match self
                .call("steam_await_login", json!({ "id": login.id }))
                .await
            {
                Ok(Value::Null) => failures = 0,
                Ok(account) => return Ok(account),
                Err(error) if error.code == "offline" && failures < LOGIN_RETRIES => {
                    failures += 1;
                    sleep(FIRST_PAUSE * failures).await;
                }
                Err(error) => return Err(error),
            }
        }
        Err(ClientError::new(
            "login_timeout",
            "Die Anmeldung bei Steam hat zu lange gedauert. Versuche es noch einmal.",
        ))
    }

    pub async fn run(&self, events: UnboundedSender<ClientEvent>) {
        let mut pause = FIRST_PAUSE;
        let mut online = true;
        loop {
            let started = Instant::now();
            let lost = tokio::select! {
                () = self.wake.notified() => {
                    pause = FIRST_PAUSE;
                    continue;
                }
                lost = self.listen(&events, &mut online) => lost,
            };
            match lost {
                Lost::Offline => {}
                Lost::NobodyListens => return,
                Lost::Unpaired => {
                    let _ = events.send(ClientEvent::Unpaired);
                    return;
                }
            }
            if std::mem::take(&mut online) {
                self.renew_http();
                if events.send(ClientEvent::Connection(false)).is_err() {
                    return;
                }
            }
            if started.elapsed() >= STABLE_AFTER {
                pause = FIRST_PAUSE;
            }
            tokio::select! {
                () = self.wake.notified() => pause = FIRST_PAUSE,
                () = sleep(pause) => pause = LONGEST_PAUSE.min(pause * 2),
            }
        }
    }

    async fn listen(&self, events: &UnboundedSender<ClientEvent>, online: &mut bool) -> Lost {
        let request = self
            .http()
            .get(address(&self.server, "/api/events"))
            .header(COOKIE, self.cookie.clone())
            .header(ACCEPT, "text/event-stream")
            .header(ACCEPT_ENCODING, "identity");
        let Ok(Ok(mut response)) = timeout(OPEN_LIMIT, request.send()).await else {
            return Lost::Offline;
        };
        if response.status() != StatusCode::OK {
            return match timeout(OPEN_LIMIT, answer(response)).await {
                Ok(Err(error)) if error.code == "unpaired" => Lost::Unpaired,
                _ => Lost::Offline,
            };
        }
        *online = true;
        if events.send(ClientEvent::Connection(true)).is_err() {
            return Lost::NobodyListens;
        }
        let mut parser = sse::Parser::default();
        while let Ok(Ok(Some(chunk))) = timeout(SILENCE_LIMIT, response.chunk()).await {
            let Ok(received) = parser.push(&chunk) else {
                break;
            };
            for (name, payload) in received {
                if events.send(ClientEvent::Server { name, payload }).is_err() {
                    return Lost::NobodyListens;
                }
            }
        }
        Lost::Offline
    }

    pub fn reconnect(&self) {
        self.renew_http();
        self.wake.notify_one();
    }

    pub async fn logout(&self) -> Result<(), ClientError> {
        match self.call("logout", json!({})).await {
            Err(error) if error.code != "unpaired" => Err(error),
            _ => Ok(()),
        }
    }

    fn http(&self) -> reqwest::Client {
        self.http
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn renew_http(&self) {
        if let Ok(fresh) = http() {
            *self.http.lock().unwrap_or_else(PoisonError::into_inner) = fresh;
        }
    }
}
