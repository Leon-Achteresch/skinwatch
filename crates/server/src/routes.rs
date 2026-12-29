use std::convert::Infallible;
use std::net::IpAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::body::{Body, Bytes, HttpBody, to_bytes};
use axum::extract::{FromRequestParts, Path, RawQuery, Request, State};
use axum::http::header::{
    CACHE_CONTROL, CONNECTION, CONTENT_SECURITY_POLICY, CONTENT_TYPE, COOKIE, HOST, ORIGIN,
    REFERRER_POLICY, SET_COOKIE, STRICT_TRANSPORT_SECURITY, X_CONTENT_TYPE_OPTIONS,
};
use axum::http::request::Parts;
use axum::http::uri::Authority;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, Uri};
use axum::middleware::{Next, from_fn_with_state};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use futures::{Stream, StreamExt};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use skinwatch_core::{now_ms, unpacked_size};
use skinwatch_engine::EngineError;
use tokio::sync::OwnedSemaphorePermit;
use url::{Host, Url};

use crate::devices::{Account, Device, MOST_AI, SESSION_DAYS};
use crate::login::Refusal;
use crate::push::{self, Target};
use crate::{Peer, Shared, mcp, self_service, viewer};

const COOKIE_NAME: &str = "skinwatch_session";
const MOST_COOKIES: usize = 4;
const FORWARDED_FOR: &str = "x-forwarded-for";
const LARGE_COMMANDS: [&str; 4] = [
    "import_inventory",
    "import_account",
    "save_look_picture",
    "save_match",
];
const LARGE_BODY: usize = 6 * 1024 * 1024;
const LARGE_UNPACKED: usize = 150_000_000;
pub const SMALL_BODY: usize = 64 * 1024;
pub const SMALL_UNPACKED: usize = 500_000;
const SHORT_BODY: usize = 4 * 1024;
const SHORT_TIMEOUT: Duration = Duration::from_secs(10);
const CREATE_KEY: &str = "create_ai_key";
const FINISH_LOGIN: &str = "steam_finish_login";
const STEAM_RETURN: &str = "/steam/return";
pub const BODY_TIMEOUT: Duration = Duration::from_secs(60);
const HEARTBEAT: Duration = Duration::from_secs(20);
pub const CONTENT_POLICY: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; \
    connect-src 'self'; manifest-src 'self'; worker-src 'self'; img-src 'self' data: https://community.akamai.steamstatic.com \
    https://community.cloudflare.steamstatic.com https://community.fastly.steamstatic.com \
    https://avatars.akamai.steamstatic.com https://avatars.fastly.steamstatic.com \
    https://avatars.cloudflare.steamstatic.com https://cdn.steamstatic.com https://raw.githubusercontent.com \
    https://s.csfloat.com; \
    frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub const RETURN_STYLE: &str = ":root{color-scheme:dark}\
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#101012;color:#f5f5f5;\
    font:15px/1.5 Inter,ui-sans-serif,system-ui,sans-serif}\
    main{margin:24px;max-width:360px;padding:28px 32px;border:1px solid #2a2a2a;border-radius:14px;background:#1a1a1c}\
    h1{margin:0 0 8px;font-size:20px;font-weight:600}p{margin:0 0 20px;color:#b4b4b8}\
    a{display:inline-block;padding:9px 16px;border-radius:9px;background:#f5f5f5;color:#101012;\
    font-weight:600;text-decoration:none}";
pub const RETURN_POLICY: &str = "default-src 'none'; style-src 'sha256-rCrMjCDwqcgG0PBXaQUyjpIUFdUdhiwSDcpelebAvJU='; \
    base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub fn router(shared: Arc<Shared>) -> Router {
    Router::new()
        .route("/api/session", get(session))
        .route("/api/login", post(login))
        .route("/api/register", post(register))
        .route("/api/recover", post(recover))
        .route("/api/legal", get(legal))
        .route("/api/events", get(events))
        .route("/api/logout", post(logout))
        .route("/api/contribute", post(contribute))
        .route("/api/{command}", post(command))
        .route(STEAM_RETURN, get(steam_return))
        .route(mcp::PATH, post(mcp::answer))
        .route("/3d/{token}/sticker/{name}", get(viewer::sticker))
        .route("/3d/{token}/{*path}", get(viewer::file))
        .route("/manifest.webmanifest", get(manifest))
        .fallback_service(get(asset).with_state(Arc::clone(&shared)))
        .layer(from_fn_with_state(Arc::clone(&shared), guard))
        .with_state(shared)
}

pub struct Failure {
    status: StatusCode,
    code: &'static str,
    pub message: String,
}

impl Failure {
    pub fn new(status: StatusCode, code: &'static str, message: &str) -> Self {
        Self {
            status,
            code,
            message: message.into(),
        }
    }

    pub fn internal() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            "Unerwarteter Fehler in Skinwatch.",
        )
    }

    pub fn signed_out() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "unpaired",
            "Dieses Gerät ist nicht angemeldet.",
        )
    }

    pub fn not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "not_found",
            "Das gibt es hier nicht.",
        )
    }
}

impl From<Refusal> for Failure {
    fn from(refusal: Refusal) -> Self {
        match refusal {
            Refusal::Wrong => Self::new(
                StatusCode::FORBIDDEN,
                "invalid_login",
                "E-Mail oder Passwort stimmt nicht.",
            ),
            Refusal::WrongCode | Refusal::Gone => Self::new(
                StatusCode::FORBIDDEN,
                "invalid_code",
                "E-Mail oder Code stimmt nicht.",
            ),
            Refusal::TooMany => Self::new(
                StatusCode::TOO_MANY_REQUESTS,
                "too_many_tries",
                "Zu viele Versuche. Warte 15 Minuten.",
            ),
            Refusal::Unavailable | Refusal::Offline => Self::new(
                StatusCode::FAILED_DEPENDENCY,
                "login_unavailable",
                "Die Anmeldung antwortet gerade nicht. Versuch es gleich noch einmal.",
            ),
            Refusal::InvalidEmail => Self::new(
                StatusCode::BAD_REQUEST,
                "invalid_email",
                "Diese E-Mail-Adresse geht nicht. Prüf, ob du dich vertippt hast.",
            ),
            Refusal::WeakPassword => Self::new(
                StatusCode::BAD_REQUEST,
                "weak_password",
                "Nimm ein Passwort mit mindestens 8 Zeichen, das nicht leicht zu erraten ist.",
            ),
            Refusal::Taken => Self::new(
                StatusCode::CONFLICT,
                "account_exists",
                "Mit dieser E-Mail gibt es schon ein Konto. Melde dich an.",
            ),
            Refusal::Closed => Self::new(
                StatusCode::FORBIDDEN,
                "registration_closed",
                "Gerade sind keine neuen Konten möglich. Versuch es später noch einmal.",
            ),
            Refusal::Unsupported => Self::new(
                StatusCode::FORBIDDEN,
                "unsupported",
                "Das ist auf diesem Server nicht eingerichtet. Frag den Betreiber.",
            ),
        }
    }
}

impl From<EngineError> for Failure {
    fn from(error: EngineError) -> Self {
        let status = match error.code {
            "invalid_input" => StatusCode::BAD_REQUEST,
            "unsupported" | "owner_only" | "registration_closed" => StatusCode::FORBIDDEN,
            "not_found" => StatusCode::NOT_FOUND,
            "busy" => StatusCode::CONFLICT,
            "internal" => StatusCode::INTERNAL_SERVER_ERROR,
            _ => StatusCode::UNPROCESSABLE_ENTITY,
        };
        Self {
            status,
            code: error.code,
            message: error.message,
        }
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(json!({ "code": self.code, "message": self.message })),
        )
            .into_response()
    }
}

async fn guard(
    State(shared): State<Arc<Shared>>,
    Extension(peer): Extension<Peer>,
    request: Request,
    next: Next,
) -> Response {
    peer.forget();
    let size = request.body().size_hint().upper();
    let is_short = size.is_some_and(|size| size <= SHORT_BODY as u64);
    let mut response = match admit(&shared, &peer, request, is_short).await {
        Ok(request) => next.run(request).await,
        Err(failure) => failure.into_response(),
    };
    let leaves_rest = !is_short && response.status().is_client_error();
    let headers = response.headers_mut();
    if leaves_rest {
        headers.insert(CONNECTION, HeaderValue::from_static("close"));
    }
    headers
        .entry(CONTENT_SECURITY_POLICY)
        .or_insert(HeaderValue::from_static(CONTENT_POLICY));
    if shared.is_encrypted() {
        headers.insert(
            STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000"),
        );
    }
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    headers
        .entry(CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    response
}

async fn admit(
    shared: &Shared,
    peer: &Peer,
    request: Request,
    is_short: bool,
) -> Result<Request, Failure> {
    let (parts, mut body) = request.into_parts();
    if is_short {
        body = read(body, SHORT_BODY, SHORT_TIMEOUT).await?.into();
    }
    check_source(shared, peer, &parts)?;
    Ok(Request::from_parts(parts, body))
}

fn check_source(shared: &Shared, peer: &Peer, parts: &Parts) -> Result<(), Failure> {
    let headers = &parts.headers;
    let only_encrypted = shared.is_encrypted() && !peer.ip.is_loopback();
    let host = single(headers, HOST)
        .filter(|host| is_public_host(shared, host) || !only_encrypted && is_local_host(host))
        .ok_or_else(|| {
            Failure::new(
                StatusCode::FORBIDDEN,
                "wrong_host",
                "Skinwatch ist unter dieser Adresse nicht erreichbar.",
            )
        })?;
    let by_program = parts.uri.path() == mcp::PATH && !headers.contains_key(ORIGIN);
    if by_program || matches!(parts.method, Method::GET | Method::HEAD) {
        return Ok(());
    }
    let public = shared
        .public_url
        .as_ref()
        .map(|url| url.origin().ascii_serialization());
    let unencrypted = !shared.is_encrypted() || !is_public_host(shared, host);
    let known = single(headers, ORIGIN).is_some_and(|origin| {
        Some(origin) == public.as_deref() || unencrypted && origin == format!("http://{host}")
    });
    if known {
        Ok(())
    } else {
        Err(Failure::new(
            StatusCode::FORBIDDEN,
            "wrong_origin",
            "Die Anfrage kam nicht von Skinwatch.",
        ))
    }
}

pub fn single(headers: &HeaderMap, name: axum::http::HeaderName) -> Option<&str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

fn is_public_host(shared: &Shared, host: &str) -> bool {
    let public = shared.public_url.as_ref().and_then(|url| url.host_str());
    host.parse::<Authority>().is_ok_and(|authority| {
        public.is_some_and(|public| authority.host().eq_ignore_ascii_case(public))
    })
}

fn is_local_host(host: &str) -> bool {
    host.parse::<Authority>().is_ok_and(|authority| {
        let name = authority.host();
        name.eq_ignore_ascii_case("localhost")
            || name
                .trim_matches(['[', ']'])
                .parse()
                .is_ok_and(|ip: IpAddr| ip.is_loopback())
    })
}

fn may_receive_keys(shared: &Shared, peer: &Peer, headers: &HeaderMap) -> bool {
    let page = single(headers, ORIGIN).and_then(|origin| Url::parse(origin).ok());
    let on_this_computer = page.is_some_and(|page| match page.host() {
        Some(Host::Domain(name)) => name == "localhost",
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    });
    shared.is_encrypted() || peer.ip.is_loopback() && on_this_computer
}

fn tokens(headers: &HeaderMap) -> impl Iterator<Item = &str> {
    headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().strip_prefix(COOKIE_NAME)?.strip_prefix('='))
        .take(MOST_COOKIES)
}

struct Session {
    token: String,
    device: Device,
    peer: Peer,
}

impl FromRequestParts<Arc<Shared>> for Session {
    type Rejection = Failure;

    async fn from_request_parts(
        parts: &mut Parts,
        shared: &Arc<Shared>,
    ) -> Result<Self, Self::Rejection> {
        let peer = parts
            .extensions
            .get::<Peer>()
            .ok_or_else(Failure::internal)?
            .clone();
        let mut devices = shared.devices();
        let (token, device) = tokens(&parts.headers)
            .find_map(|token| Some((token, devices.authenticate(token, now_ms())?)))
            .ok_or_else(Failure::signed_out)?;
        peer.welcome(&device);
        Ok(Self {
            token: token.into(),
            device,
            peer,
        })
    }
}

fn cookie(shared: &Shared, token: &str, max_age_seconds: i64) -> String {
    let suffix = if shared.is_encrypted() {
        "; Secure"
    } else {
        ""
    };
    format!(
        "{COOKIE_NAME}={token}; Path=/; Max-Age={max_age_seconds}; HttpOnly; SameSite=Strict{suffix}"
    )
}

fn with_session(shared: &Shared, token: &str, device: Device) -> Response {
    (
        [(
            SET_COOKIE,
            cookie(shared, token, SESSION_DAYS * 24 * 60 * 60),
        )],
        Json(device),
    )
        .into_response()
}

pub async fn read(body: Body, limit: usize, timeout: Duration) -> Result<Bytes, Failure> {
    match tokio::time::timeout(timeout, to_bytes(body, limit)).await {
        Ok(Ok(bytes)) => Ok(bytes),
        Ok(Err(_)) => Err(too_large()),
        Err(_) => Err(Failure::new(
            StatusCode::REQUEST_TIMEOUT,
            "timeout",
            "Die Übertragung hat zu lange gedauert.",
        )),
    }
}

fn too_large() -> Failure {
    Failure::new(
        StatusCode::PAYLOAD_TOO_LARGE,
        "too_large",
        "Die Daten sind zu groß.",
    )
}

pub fn unreadable() -> Failure {
    Failure::new(
        StatusCode::BAD_REQUEST,
        "invalid_input",
        "Die Anfrage ist nicht lesbar.",
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginRequest {
    email: String,
    password: String,
    device_name: String,
}

async fn read_login<T: DeserializeOwned>(
    shared: &Shared,
    peer: &Peer,
    headers: &HeaderMap,
    body: Body,
) -> Result<(IpAddr, T), Failure> {
    let bytes = read(body, SHORT_BODY, SHORT_TIMEOUT).await?;
    let request = serde_json::from_slice(&bytes).map_err(|_| unreadable())?;
    if !may_receive_keys(shared, peer, headers) {
        return Err(Failure::new(
            StatusCode::FORBIDDEN,
            "insecure",
            "Anmelden geht nur über eine https-Adresse.",
        ));
    }
    Ok((client_address(shared, peer, headers), request))
}

pub async fn sign_in(
    shared: &Shared,
    account: Option<Account>,
    device_name: &str,
    checked_at: Instant,
) -> Result<Response, Failure> {
    let guest = account.as_ref().map(|account| account.id.clone());
    if guest.is_some() {
        shared.backend.listen(guest.clone()).await?;
    }
    let (token, device) = {
        let mut devices = shared.devices();
        if devices.has_changed(guest.as_deref(), checked_at) {
            return Err(Refusal::Offline.into());
        }
        devices
            .add(device_name, account, now_ms())
            .map_err(|_| Failure::internal())?
    };
    shared.stopping.send_modify(|_| {});
    Ok(with_session(shared, &token, device))
}

async fn login(
    State(shared): State<Arc<Shared>>,
    Extension(peer): Extension<Peer>,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, Failure> {
    let (from, request): (_, LoginRequest) = read_login(&shared, &peer, &headers, body).await?;
    let checked_at = Instant::now();
    let account = shared
        .login
        .check(from, &request.email, &request.password, now_ms())
        .await?;
    sign_in(&shared, account, &request.device_name, checked_at).await
}

async fn recover(
    State(shared): State<Arc<Shared>>,
    Extension(peer): Extension<Peer>,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, Failure> {
    let (from, reset) = read_login(&shared, &peer, &headers, body).await?;
    finish(self_service::recover(shared, from, reset)).await
}

async fn legal(State(shared): State<Arc<Shared>>) -> Json<Value> {
    Json(json!(shared.legal().get()))
}

async fn register(
    State(shared): State<Arc<Shared>>,
    Extension(peer): Extension<Peer>,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, Failure> {
    let (from, request): (_, LoginRequest) = read_login(&shared, &peer, &headers, body).await?;
    if !shared.backend.has_room() {
        return Err(Refusal::Closed.into());
    }
    let account = shared
        .login
        .register(from, &request.email, &request.password, now_ms())
        .await?;
    sign_in(&shared, Some(account), &request.device_name, Instant::now()).await
}

fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_loopback() || ip.is_private(),
        IpAddr::V6(ip) => ip.is_loopback() || ip.is_unique_local(),
    }
}

fn client_address(shared: &Shared, peer: &Peer, headers: &HeaderMap) -> IpAddr {
    let forwarded = headers.get_all(FORWARDED_FOR).iter().next_back();
    forwarded
        .filter(|_| shared.public_url.is_some() && is_private(peer.ip))
        .and_then(|value| value.to_str().ok()?.rsplit(',').next()?.trim().parse().ok())
        .unwrap_or(peer.ip)
}

async fn session(State(shared): State<Arc<Shared>>, session: Session) -> Response {
    with_session(&shared, &session.token, session.device)
}

async fn logout(State(shared): State<Arc<Shared>>, session: Session) -> Result<Response, Failure> {
    shared
        .revoke(&session.device, &session.device.id)
        .map_err(|_| Failure::internal())?;
    Ok(without_session(&shared, Value::Null))
}

fn without_session(shared: &Shared, answer: Value) -> Response {
    ([(SET_COOKIE, cookie(shared, "", 0))], Json(answer)).into_response()
}

async fn contribute(
    State(shared): State<Arc<Shared>>,
    session: Session,
    body: Body,
) -> Result<Json<Value>, Failure> {
    if session.device.account.is_some() {
        return Err(EngineError::new(
            "owner_only",
            "Preise nimmt Skinwatch nur von Geräten des Betreibers an.",
        )
        .into());
    }
    let packed = read(body, LARGE_BODY, BODY_TIMEOUT).await?;
    let work = shared.backend.contribute(session.device.id, packed.into());
    Ok(Json(json!({ "taken": finish(work).await? })))
}

pub fn keep_until_sent(response: Response, turn: Arc<OwnedSemaphorePermit>) -> Response {
    response.map(|body| {
        Body::from_stream(body.into_data_stream().inspect(move |_| {
            let _ = &turn;
        }))
    })
}

async fn command(
    State(shared): State<Arc<Shared>>,
    session: Session,
    Path(command): Path<String>,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, Failure> {
    let turn = shared.turn(&session.device).await.map(Arc::new);
    let leaves = command == self_service::DELETE;
    let answer = run(&shared, session, command, &headers, body, turn.clone()).await?;
    let response = match leaves {
        true => without_session(&shared, answer),
        false => Json(answer).into_response(),
    };
    Ok(match turn {
        Some(turn) => keep_until_sent(response, turn),
        None => response,
    })
}

async fn run(
    shared: &Arc<Shared>,
    session: Session,
    command: String,
    headers: &HeaderMap,
    body: Body,
    turn: Option<Arc<OwnedSemaphorePermit>>,
) -> Result<Value, Failure> {
    if command == "set_market_key" && !may_receive_keys(shared, &session.peer, headers) {
        return Err(EngineError::new(
            "unsupported",
            "API-Schlüssel gibst du nur am Computer oder über eine https-Adresse ein.",
        )
        .into());
    }
    if command == CREATE_KEY && !may_receive_keys(shared, &session.peer, headers) {
        return Err(Failure::new(
            StatusCode::FORBIDDEN,
            "insecure",
            "Einen KI-Schlüssel gibt es nur am Computer oder über eine https-Adresse.",
        ));
    }
    let needs_password = self_service::COMMANDS.contains(&&*command);
    if needs_password && !may_receive_keys(shared, &session.peer, headers) {
        return Err(Failure::new(
            StatusCode::FORBIDDEN,
            "insecure",
            "Dein Passwort gibst du nur am Computer oder über eine https-Adresse ein.",
        ));
    }
    let is_large = LARGE_COMMANDS.contains(&&*command);
    let upload = match is_large {
        true => shared.upload(&session.device).await,
        false => None,
    };
    let (size, unpacked) = match is_large {
        true => (LARGE_BODY, LARGE_UNPACKED),
        false => (SMALL_BODY, SMALL_UNPACKED),
    };
    let bytes = read(body, size, BODY_TIMEOUT).await?;
    if unpacked_size(&bytes) > unpacked {
        return Err(too_large());
    }
    let unpacking = match upload {
        Some(_) => shared.unpack().await,
        None => None,
    };
    if shared.devices().get(&session.device.id).is_none() {
        return Err(Failure::signed_out());
    }
    let mut args = if bytes.is_empty() {
        Value::Object(serde_json::Map::new())
    } else {
        serde_json::from_slice(&bytes)
            .ok()
            .filter(Value::is_object)
            .ok_or_else(unreadable)?
    };
    match command.as_str() {
        "get_account" => return Ok(account(shared, &session.device)),
        "remove_device" => {
            let id = args["id"].as_str().ok_or_else(unreadable)?;
            shared
                .revoke(&session.device, id)
                .map_err(|_| Failure::internal())?;
            return Ok(account(shared, &session.device));
        }
        CREATE_KEY => {
            let name = args["name"].as_str().ok_or_else(unreadable)?;
            let own = session.device.account.clone();
            let created = shared.devices().add_ai(name, own, now_ms());
            let created = created.map_err(|_| Failure::internal())?;
            let (token, _) = created.ok_or_else(|| {
                EngineError::new(
                    "invalid_input",
                    format!("Mehr als {MOST_AI} KI-Zugänge gehen nicht. Entfern zuerst einen."),
                )
            })?;
            return Ok(json!({ "token": token, "account": account(shared, &session.device) }));
        }
        "sign_out_others" => {
            shared
                .sign_out(session.device.guest(), Some(&session.device.id))
                .map_err(|_| Failure::internal())?;
            return Ok(account(shared, &session.device));
        }
        "get_legal" => return Ok(json!(shared.legal().get())),
        "save_legal" => {
            if session.device.account.is_some() {
                return Err(EngineError::new(
                    "owner_only",
                    "Das kann nur der Betreiber von Skinwatch.",
                )
                .into());
            }
            let legal = serde_json::from_value(args["legal"].take());
            let legal = legal.map_err(|_| unreadable())?;
            return Ok(json!(shared.legal().save(legal)?));
        }
        "push_key" => return Ok(json!({ "key": shared.push.public_key() })),
        "push_subscribe" | "push_unsubscribe" => {
            let target = match &*command {
                "push_subscribe" => Some(Target::read(args["target"].take())?),
                _ => None,
            };
            shared
                .devices()
                .set_target(&session.device.id, target)
                .map_err(|_| Failure::internal())?;
            return Ok(account(shared, &session.device));
        }
        "push_test" => {
            push::test(shared, &session.device.id).await?;
            return Ok(Value::Null);
        }
        FINISH_LOGIN => return Err(Failure::not_found()),
        "viewer_link" => {
            let url = viewer::link(shared, &session.device.id).ok_or_else(|| {
                Failure::new(
                    StatusCode::NOT_FOUND,
                    "viewer_unavailable",
                    "Die 3D-Ansicht ist auf diesem Server nicht eingerichtet.",
                )
            })?;
            return Ok(json!({ "url": url }));
        }
        "steam_begin_login" => {
            args = json!({ "returnUrl": format!("{}{STEAM_RETURN}", shared.url()) });
        }
        _ => {}
    }
    if needs_password {
        let from = client_address(shared, &session.peer, headers);
        let work = self_service::run(Arc::clone(shared), session.device, from, command, args);
        return finish(async move {
            let answer = work.await;
            drop(turn);
            answer
        })
        .await;
    }
    let is_export = command == "export_account";
    let guest = session.device.guest().map(str::to_owned);
    let work = shared.backend.dispatch(guest, command, args);
    let answer = finish(async move {
        let answer = work.await;
        drop((turn, upload, unpacking));
        answer
    })
    .await?;
    Ok(match is_export {
        true => self_service::export(shared, &session.device, answer),
        false => answer,
    })
}

pub async fn finish<T: Send + 'static, E: Send + 'static>(
    work: impl Future<Output = Result<T, E>> + Send + 'static,
) -> Result<T, Failure>
where
    Failure: From<E>,
{
    Ok(tokio::spawn(work)
        .await
        .map_err(|_| Failure::internal())??)
}

pub fn account(shared: &Shared, current: &Device) -> Value {
    let devices = shared.devices().list(now_ms());
    let devices: Vec<Value> = devices
        .into_iter()
        .filter(|device| device.guest() == current.guest())
        .map(|device| {
            let is_current = device.id == current.id;
            let takes_messages = shared.devices().target(&device.id).is_some();
            let mut shown = json!(Device {
                account: None,
                ..device
            });
            shown["push"] = json!(takes_messages);
            shown["current"] = json!(is_current);
            shown
        })
        .collect();
    let recovery_at = shared
        .recovery()
        .created_at(|known| match &current.account {
            Some(own) => known.id == own.id,
            None => shared.login.is_owner(&known.email),
        });
    json!({
        "email": shared.email(current),
        "url": shared.url(),
        "devices": devices,
        "selfService": shared.login.manages_accounts(),
        "recoveryAt": recovery_at,
    })
}

async fn steam_return(
    State(shared): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> impl IntoResponse {
    let work = shared.backend.finish_steam_login(query.unwrap_or_default());
    let finished = finish(work).await;
    let (status, title, text) = match finished {
        Ok(()) => (
            StatusCode::OK,
            "Fertig",
            "Du bist bei Steam angemeldet. Geh jetzt zurück zu Skinwatch. Diesen Tab kannst du schließen.",
        ),
        Err(failure) if failure.code == "login_cancelled" => (
            StatusCode::OK,
            "Anmeldung abgebrochen",
            "Du kannst es in Skinwatch neu versuchen.",
        ),
        Err(_) => (
            StatusCode::BAD_REQUEST,
            "Anmeldung nicht bestätigt",
            "Der Link gilt nicht mehr oder Steam hat ihn nicht bestätigt. Starte die Anmeldung in Skinwatch neu.",
        ),
    };
    let page = format!(
        "<!doctype html><html lang=\"de\"><head><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width\"><title>{title} · Skinwatch</title>\
         <style>{RETURN_STYLE}</style></head><body><main><h1>{title}</h1><p>{text}</p>\
         <a href=\"skinwatch://open\">Skinwatch-App öffnen</a></main></body></html>"
    );
    let headers = [
        (CONTENT_TYPE, "text/html; charset=utf-8"),
        (CONTENT_SECURITY_POLICY, RETURN_POLICY),
    ];
    (status, headers, page)
}

async fn events(
    State(shared): State<Arc<Shared>>,
    Session { device, peer, .. }: Session,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, Failure> {
    let guest = device.guest().map(str::to_owned);
    let received = shared.backend.listen(guest).await?;
    let closed = shared.open_stream(&device, peer);
    let mut changes = shared.stopping.subscribe();
    changes.mark_changed();
    let stream = futures::stream::unfold(
        (received, changes, closed, shared, device.id),
        async |mut state| {
            let (received, changes, closed, shared, id) = &mut state;
            loop {
                tokio::select! {
                    biased;
                    _ = changes.changed() => {
                        if *changes.borrow() || shared.devices().get(id).is_none() {
                            return None;
                        }
                    }
                    _ = &mut *closed => return None,
                    event = received.recv() => {
                        let event = event.ok()?;
                        let event = Event::default().event(event.name).json_data(event.payload).ok()?;
                        return Some((Ok(event), state));
                    }
                }
            }
        },
    );
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(HEARTBEAT)))
}

async fn manifest() -> Response {
    let icon = |size: u32| json!({ "src": format!("/icon-{size}.png"), "sizes": format!("{size}x{size}"), "type": "image/png" });
    let maskable = json!({ "src": "/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" });
    let shortcut = |name: &str, view: &str| json!({ "name": name, "url": format!("/#{view}") });
    let manifest = json!({
        "id": "/",
        "name": "Skinwatch",
        "short_name": "Skinwatch",
        "description": "Vergleicht Preise für CS2-Skins und sagt dir, wo du am besten kaufst und verkaufst.",
        "lang": "de",
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "background_color": "#101012",
        "theme_color": "#101012",
        "categories": ["finance", "games", "shopping"],
        "icons": [icon(192), icon(512), maskable],
        "shortcuts": [
            shortcut("Tauschplan", "plan"),
            shortcut("Trade-Ups", "tradeups"),
            shortcut("Inventar", "inventory"),
            shortcut("Alarme", "alerts"),
        ],
    });
    let headers = [
        (CONTENT_TYPE, "application/manifest+json"),
        (CACHE_CONTROL, "no-cache"),
    ];
    (headers, manifest.to_string()).into_response()
}

async fn asset(State(shared): State<Arc<Shared>>, uri: Uri) -> Result<Response, Failure> {
    let path = uri.path().trim_start_matches('/');
    if path.starts_with("api/")
        || path.contains(['%', '\\'])
        || path.split('/').any(|part| part.starts_with('.'))
    {
        return Err(Failure::not_found());
    }
    let has_extension = path
        .rsplit('/')
        .next()
        .is_some_and(|file| file.contains('.'));
    let path = if has_extension { path } else { "index.html" };
    let asset = (shared.assets)(path).ok_or_else(Failure::not_found)?;
    let cache = match path.split('/').next() {
        Some("assets") => "public, max-age=31536000, immutable",
        Some("landing") => "public, max-age=86400",
        _ => "no-cache",
    };
    let mime = HeaderValue::from_str(&asset.mime).map_err(|_| Failure::internal())?;
    let headers = [
        (CONTENT_TYPE, mime),
        (CACHE_CONTROL, HeaderValue::from_static(cache)),
    ];
    Ok((headers, asset.bytes).into_response())
}
