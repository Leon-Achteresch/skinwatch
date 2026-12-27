use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::sync::Arc;
use std::time::Duration;

use chrono::{DateTime, NaiveDateTime, TimeDelta, Utc};
use skinwatch_core::http::{Http, HttpError};
use subtle::ConstantTimeEq;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinSet;
use tokio::time::timeout;
use url::{Url, form_urlencoded};

use crate::SteamError;
use crate::profile::is_steam_id;

const PROVIDER: &str = "https://steamcommunity.com/openid/login";
const NAMESPACE: &str = "http://specs.openid.net/auth/2.0";
const IDENTIFIER_SELECT: &str = "http://specs.openid.net/auth/2.0/identifier_select";
const CLAIMED_ID_PREFIX: &str = "https://steamcommunity.com/openid/id/";
const SIGNED_FIELDS: [&str; 7] = [
    "signed",
    "op_endpoint",
    "claimed_id",
    "identity",
    "return_to",
    "response_nonce",
    "assoc_handle",
];
const CALLBACK_PATH: &str = "/steam/callback";

pub const LOGIN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const VERIFY_TIMEOUT: Duration = Duration::from_secs(10);
const CONNECTION_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_NONCE_AGE: TimeDelta = TimeDelta::minutes(5);
const MAX_REQUEST_BYTES: u64 = 16 * 1024;
const MAX_CONNECTIONS: usize = 64;

const BAD_REQUEST: &str = "400 Bad Request";
const NOT_FOUND: &str = "404 Not Found";
const METHOD_NOT_ALLOWED: &str = "405 Method Not Allowed";
const TOO_LARGE: &str = "431 Request Header Fields Too Large";

pub type Params = Vec<(String, String)>;

pub struct LoginAttempt {
    listener: TcpListener,
    verify_url: String,
    callback: Callback,
}

#[derive(Clone)]
struct Callback {
    host: String,
    request: LoginRequest,
}

#[derive(Clone)]
pub struct LoginRequest {
    state: String,
    return_to: String,
    url: String,
}

pub fn random_id() -> Option<String> {
    let mut random = [0; 32];
    getrandom::fill(&mut random).ok()?;
    Some(hex::encode(random))
}

impl LoginRequest {
    pub fn new(return_url: &str) -> Option<Self> {
        let state = random_id()?;
        let realm = Url::parse(return_url).ok()?.join("/").ok()?;
        let return_to = format!("{return_url}?state={state}");
        let url = Url::parse_with_params(
            PROVIDER,
            [
                ("openid.ns", NAMESPACE),
                ("openid.mode", "checkid_setup"),
                ("openid.identity", IDENTIFIER_SELECT),
                ("openid.claimed_id", IDENTIFIER_SELECT),
                ("openid.return_to", &return_to),
                ("openid.realm", realm.as_str()),
            ],
        )
        .ok()?;
        Some(Self {
            state,
            return_to,
            url: url.into(),
        })
    }

    pub fn url(&self) -> &str {
        &self.url
    }

    pub fn answer(&self, query: &str) -> Option<Params> {
        let params: Params = form_urlencoded::parse(query.as_bytes())
            .into_owned()
            .collect();
        let states: Vec<&str> = params
            .iter()
            .filter(|(key, _)| key == "state")
            .map(|(_, value)| value.as_str())
            .collect();
        match states[..] {
            [state] if state.as_bytes().ct_eq(self.state.as_bytes()).into() => Some(params),
            _ => None,
        }
    }

    pub async fn verify(
        &self,
        http: &Http,
        verify_url: &str,
        answer: &Params,
    ) -> Result<String, SteamError> {
        verify(http, verify_url, answer, &self.return_to).await
    }
}

impl LoginAttempt {
    pub async fn start() -> Result<Self, SteamError> {
        Self::with_verifier(PROVIDER)
            .await
            .ok_or(SteamError::Listener)
    }

    async fn with_verifier(verify_url: &str) -> Option<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.ok()?;
        let host = listener.local_addr().ok()?.to_string();
        let request = LoginRequest::new(&format!("http://{host}{CALLBACK_PATH}"))?;
        Some(Self {
            listener,
            verify_url: verify_url.to_owned(),
            callback: Callback { host, request },
        })
    }

    pub fn login_url(&self) -> &str {
        self.callback.request.url()
    }

    pub async fn finish(self, http: &Http) -> Result<String, SteamError> {
        timeout(LOGIN_TIMEOUT, self.receive(http))
            .await
            .unwrap_or(Err(SteamError::LoginTimeout))
    }

    async fn receive(self, http: &Http) -> Result<String, SteamError> {
        let Self {
            listener,
            verify_url,
            callback,
        } = self;
        let callback = Arc::new(callback);
        let mut connections = JoinSet::new();
        let (mut stream, params) = loop {
            tokio::select! {
                accepted = listener.accept(), if connections.len() < MAX_CONNECTIONS => match accepted {
                    Ok((stream, _)) => {
                        connections.spawn(timeout(CONNECTION_TIMEOUT, serve(stream, callback.clone())));
                    }
                    Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
                },
                Some(served) = connections.join_next() => {
                    if let Ok(Ok(Some(valid))) = served {
                        break valid;
                    }
                }
            }
        };
        drop((listener, connections));
        let result = callback.request.verify(http, &verify_url, &params).await;
        let page = match &result {
            Ok(_) => page(
                "Fertig",
                "Du bist angemeldet. Du kannst dieses Fenster schließen.",
            ),
            Err(SteamError::LoginCancelled) => page(
                "Anmeldung abgebrochen",
                "Du kannst dieses Fenster schließen und es in der App neu versuchen.",
            ),
            Err(_) => page(
                "Anmeldung nicht bestätigt",
                "Du kannst dieses Fenster schließen und es in der App neu versuchen.",
            ),
        };
        let _ = timeout(CONNECTION_TIMEOUT, respond(&mut stream, "200 OK", &page)).await;
        result
    }
}

async fn serve(mut stream: TcpStream, callback: Arc<Callback>) -> Option<(TcpStream, Params)> {
    match read_head(&mut stream)
        .await
        .and_then(|head| callback.accept(&head))
    {
        Ok(params) => Some((stream, params)),
        Err(status) => {
            let _ = respond(&mut stream, status, "").await;
            None
        }
    }
}

async fn read_head(stream: &mut TcpStream) -> Result<String, &'static str> {
    let mut reader = BufReader::new(stream.take(MAX_REQUEST_BYTES));
    let mut head = String::new();
    while !head.ends_with("\r\n\r\n") {
        if !matches!(reader.read_line(&mut head).await, Ok(1..)) {
            return Err(if reader.get_ref().limit() == 0 {
                TOO_LARGE
            } else {
                BAD_REQUEST
            });
        }
    }
    Ok(head)
}

async fn respond(stream: &mut TcpStream, status: &str, body: &str) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         Referrer-Policy: no-referrer\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(body.as_bytes()).await?;
    stream.shutdown().await
}

fn page(title: &str, text: &str) -> String {
    format!(
        "<!doctype html><html lang=\"de\"><head><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width\"><title>{title} · Skinwatch</title><style>\
         :root{{color-scheme:dark}}\
         body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#101012;color:#f5f5f5;\
         font:15px/1.5 Inter,ui-sans-serif,system-ui,sans-serif}}\
         main{{margin:24px;max-width:360px;padding:28px 32px;border:1px solid #2a2a2a;\
         border-radius:14px;background:#1a1a1c}}\
         h1{{margin:0 0 8px;font-size:20px;font-weight:600}}p{{margin:0;color:#b4b4b8}}\
         </style></head><body><main><h1>{title}</h1><p>{text}</p></main></body></html>"
    )
}

impl Callback {
    fn accept(&self, head: &str) -> Result<Params, &'static str> {
        let mut lines = head.split("\r\n");
        let request: Vec<&str> = lines.next().unwrap_or_default().split(' ').collect();
        let [method, target, "HTTP/1.1" | "HTTP/1.0"] = request[..] else {
            return Err(BAD_REQUEST);
        };
        let hosts: Vec<&str> = lines
            .filter_map(|line| line.split_once(':'))
            .filter(|(name, _)| name.eq_ignore_ascii_case("host"))
            .map(|(_, value)| value.trim())
            .collect();
        if hosts != [self.host.as_str()] {
            return Err(BAD_REQUEST);
        }
        if method != "GET" {
            return Err(METHOD_NOT_ALLOWED);
        }
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
        if path != CALLBACK_PATH {
            return Err(NOT_FOUND);
        }
        self.request.answer(query).ok_or(BAD_REQUEST)
    }
}

fn openid_fields(params: &Params) -> impl Iterator<Item = &(String, String)> {
    params.iter().filter(|(key, _)| key.starts_with("openid."))
}

fn check_assertion(
    params: &Params,
    expected_return_to: &str,
    now: DateTime<Utc>,
) -> Result<String, SteamError> {
    let mut fields = HashMap::new();
    for (key, value) in openid_fields(params) {
        if fields.insert(key.as_str(), value.as_str()).is_some() {
            return Err(SteamError::LoginRejected);
        }
    }
    let field = |name: &str| fields.get(name).copied().unwrap_or_default();
    match field("openid.mode") {
        "id_res" => {}
        "cancel" => return Err(SteamError::LoginCancelled),
        _ => return Err(SteamError::LoginRejected),
    }
    let claimed_id = field("openid.claimed_id");
    let signed: Vec<&str> = field("openid.signed").split(',').collect();
    let recent = field("openid.response_nonce")
        .get(..20)
        .and_then(|time| NaiveDateTime::parse_from_str(time, "%Y-%m-%dT%H:%M:%SZ").ok())
        .is_some_and(|time| (now - time.and_utc()).abs() <= MAX_NONCE_AGE);
    let genuine = field("openid.ns") == NAMESPACE
        && field("openid.op_endpoint") == PROVIDER
        && field("openid.return_to") == expected_return_to
        && field("openid.identity") == claimed_id
        && SIGNED_FIELDS.iter().all(|name| signed.contains(name))
        && recent;
    claimed_id
        .strip_prefix(CLAIMED_ID_PREFIX)
        .filter(|steam_id| genuine && is_steam_id(steam_id))
        .map(str::to_owned)
        .ok_or(SteamError::LoginRejected)
}

async fn verify(
    http: &Http,
    verify_url: &str,
    params: &Params,
    expected_return_to: &str,
) -> Result<String, SteamError> {
    let steam_id = check_assertion(params, expected_return_to, Utc::now())?;
    let form: Params = openid_fields(params)
        .map(|(key, value)| {
            let value = if key == "openid.mode" {
                "check_authentication"
            } else {
                value
            };
            (key.clone(), value.to_owned())
        })
        .collect();
    let response = timeout(VERIFY_TIMEOUT, http.post_form(verify_url, &form))
        .await
        .unwrap_or(Err(HttpError::Timeout))
        .map_err(|error| match error {
            HttpError::Denied(403) => SteamError::RateLimited,
            other => other.into(),
        })?;
    if is_confirmed(&response.body) {
        Ok(steam_id)
    } else {
        Err(SteamError::LoginRejected)
    }
}

fn is_confirmed(body: &[u8]) -> bool {
    let lines: Vec<&[u8]> = body.split(|byte| *byte == b'\n').collect();
    let namespace = format!("ns:{NAMESPACE}");
    lines.contains(&namespace.as_bytes())
        && lines
            .iter()
            .filter(|line| line.starts_with(b"is_valid:"))
            .eq([b"is_valid:true"])
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;
    use tokio::task::JoinHandle;
    use wiremock::matchers::{body_string_contains, method};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const STEAM_ID: &str = "76561197960287930";
    const VALID: &str = "ns:http://specs.openid.net/auth/2.0\nis_valid:true\n";
    const INVALID: &str = include_str!("../fixtures/openid_check_authentication_invalid.txt");
    const RETURN_TO: &str = "http://127.0.0.1:5000/steam/callback?state=ab";

    fn assertion(return_to: &str) -> Params {
        let claimed_id = format!("{CLAIMED_ID_PREFIX}{STEAM_ID}");
        [
            ("state", return_to.rsplit_once('=').unwrap().1),
            ("openid.ns", NAMESPACE),
            ("openid.mode", "id_res"),
            ("openid.op_endpoint", PROVIDER),
            ("openid.claimed_id", &claimed_id),
            ("openid.identity", &claimed_id),
            ("openid.return_to", return_to),
            (
                "openid.response_nonce",
                &Utc::now().format("%Y-%m-%dT%H:%M:%SZab+/=").to_string(),
            ),
            ("openid.assoc_handle", "1234567890"),
            ("openid.signed", &SIGNED_FIELDS.join(",")),
            ("openid.sig", "c2ln+/="),
        ]
        .map(|(key, value)| (key.to_owned(), value.to_owned()))
        .to_vec()
    }

    fn with(name: &str, value: &str) -> Params {
        let mut params = assertion(RETURN_TO);
        params.iter_mut().find(|(key, _)| key == name).unwrap().1 = value.to_owned();
        params
    }

    fn check(params: &Params) -> Result<String, SteamError> {
        check_assertion(params, RETURN_TO, Utc::now())
    }

    fn assert_rejected(params: &Params) {
        assert!(
            matches!(check(params), Err(SteamError::LoginRejected)),
            "{params:?}"
        );
    }

    #[test]
    fn accepts_a_complete_assertion() {
        assert_eq!(check(&assertion(RETURN_TO)).unwrap(), STEAM_ID);
    }

    #[test]
    fn rejects_a_repeated_openid_key() {
        let mut params = assertion(RETURN_TO);
        params.push(("openid.sig".into(), "c2ln+/=".into()));
        assert_rejected(&params);
    }

    #[test]
    fn separates_cancel_from_unknown_modes() {
        assert!(matches!(
            check(&with("openid.mode", "cancel")),
            Err(SteamError::LoginCancelled)
        ));
        for mode in [
            "",
            "error",
            "setup_needed",
            "check_authentication",
            "ID_RES",
        ] {
            assert_rejected(&with("openid.mode", mode));
        }
    }

    #[test]
    fn rejects_a_foreign_namespace() {
        assert_rejected(&with("openid.ns", "http://openid.net/signon/1.1"));
    }

    #[test]
    fn rejects_a_foreign_provider() {
        assert_rejected(&with(
            "openid.op_endpoint",
            "https://example.com/openid/login",
        ));
        assert_rejected(&with(
            "openid.op_endpoint",
            "https://steamcommunity.com/openid/login/",
        ));
    }

    #[test]
    fn rejects_an_assertion_for_another_address() {
        assert_rejected(&with("openid.return_to", "https://example.com/"));
        assert_rejected(&with("openid.return_to", &format!("{RETURN_TO}&x=1")));
    }

    #[test]
    fn rejects_claimed_ids_that_are_no_steam_profile() {
        for id in [
            "https://steamcommunity.com/openid/id/123",
            "https://steamcommunity.com/openid/id/765611979602879301",
            "https://steamcommunity.com/openid/id/76561197960287930\n",
            "https://steamcommunity.com/openid/id/76561197960287930/",
            "http://steamcommunity.com/openid/id/76561197960287930",
            "https://steamcommunity.com.example.com/openid/id/76561197960287930",
            "https://example.com/#https://steamcommunity.com/openid/id/76561197960287930",
            "",
        ] {
            let mut params = with("openid.claimed_id", id);
            params
                .iter_mut()
                .find(|(key, _)| key == "openid.identity")
                .unwrap()
                .1 = id.to_owned();
            assert_rejected(&params);
        }
    }

    #[test]
    fn rejects_an_identity_that_differs_from_the_claimed_id() {
        assert_rejected(&with(
            "openid.identity",
            "https://steamcommunity.com/openid/id/76561197960287931",
        ));
    }

    #[test]
    fn rejects_when_a_signed_field_is_missing() {
        for missing in SIGNED_FIELDS {
            let signed: Vec<&str> = SIGNED_FIELDS
                .into_iter()
                .filter(|name| *name != missing)
                .collect();
            assert_rejected(&with("openid.signed", &signed.join(",")));
        }
    }

    #[test]
    fn rejects_old_future_and_unreadable_nonces() {
        for minutes in [-6, 6] {
            let time = Utc::now() + TimeDelta::minutes(minutes);
            assert_rejected(&with(
                "openid.response_nonce",
                &time.format("%Y-%m-%dT%H:%M:%SZx").to_string(),
            ));
        }
        for nonce in [
            "",
            "2026-12-27",
            "ääääääääääääääääääää",
            "9999-99-99T99:99:99Z",
        ] {
            assert_rejected(&with("openid.response_nonce", nonce));
        }
    }

    #[test]
    fn rejects_when_any_field_is_missing() {
        for name in [
            "ns",
            "mode",
            "op_endpoint",
            "claimed_id",
            "identity",
            "return_to",
            "response_nonce",
            "signed",
        ] {
            let mut params = assertion(RETURN_TO);
            params.retain(|(key, _)| key != &format!("openid.{name}"));
            assert_rejected(&params);
        }
    }

    #[test]
    fn needs_the_exact_confirmation() {
        assert!(is_confirmed(VALID.as_bytes()));
        for body in [
            INVALID,
            "",
            "is_valid:true\n",
            "ns:http://specs.openid.net/auth/2.0\nis_valid:true \n",
            "ns:http://specs.openid.net/auth/2.0\nis_valid:TRUE\n",
            "ns:http://specs.openid.net/auth/2.0\nnot_is_valid:true\n",
            "ns:http://specs.openid.net/auth/2.0\nis_valid:false\nis_valid:true\n",
            "ns:http://example.com\nis_valid:true\n",
        ] {
            assert!(!is_confirmed(body.as_bytes()), "{body}");
        }
    }

    async fn steam(response: ResponseTemplate, calls: u64) -> MockServer {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(body_string_contains("openid.mode=check_authentication"))
            .respond_with(response)
            .expect(calls)
            .mount(&server)
            .await;
        server
    }

    struct Browser {
        host: String,
        return_to: String,
        login: JoinHandle<Result<String, SteamError>>,
    }

    impl Browser {
        async fn open(verify_url: &str) -> Self {
            let attempt = LoginAttempt::with_verifier(verify_url).await.unwrap();
            let Callback { host, request } = attempt.callback.clone();
            let return_to = request.return_to;
            let login = tokio::spawn(async move { attempt.finish(&Http::default()).await });
            Self {
                host,
                return_to,
                login,
            }
        }

        async fn send(&self, request: &str) -> String {
            let mut stream = TcpStream::connect(&self.host).await.unwrap();
            stream.write_all(request.as_bytes()).await.unwrap();
            let mut answer = String::new();
            stream.read_to_string(&mut answer).await.unwrap();
            answer
        }

        async fn get(&self, target: &str) -> String {
            self.send(&format!(
                "GET {target} HTTP/1.1\r\nHost: {}\r\n\r\n",
                self.host
            ))
            .await
        }

        async fn call_back(&self, params: &Params) -> String {
            let query = form_urlencoded::Serializer::new(String::new())
                .extend_pairs(params)
                .finish();
            self.get(&format!("{CALLBACK_PATH}?{query}")).await
        }

        async fn sign_in(self) -> Result<String, SteamError> {
            let answer = self.call_back(&assertion(&self.return_to)).await;
            assert!(answer.starts_with("HTTP/1.1 200 OK\r\n"));
            self.login.await.unwrap()
        }
    }

    #[tokio::test]
    async fn sends_the_user_to_steam_with_a_matching_realm() {
        let attempt = LoginAttempt::start().await.unwrap();
        let url = Url::parse(attempt.login_url()).unwrap();
        assert_eq!(url.as_str().split('?').next(), Some(PROVIDER));
        let params: HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(params["openid.mode"], "checkid_setup");
        assert_eq!(params["openid.ns"], NAMESPACE);
        assert_eq!(params["openid.identity"], IDENTIFIER_SELECT);
        assert_eq!(params["openid.claimed_id"], IDENTIFIER_SELECT);
        assert!(params["openid.realm"].starts_with("http://127.0.0.1:"));
        assert_eq!(
            params["openid.return_to"],
            attempt.callback.request.return_to
        );
        assert!(params["openid.return_to"].starts_with(&*params["openid.realm"]));
        assert_eq!(attempt.callback.request.state.len(), 64);
        assert_eq!(attempt.verify_url, PROVIDER);
        let other = LoginAttempt::start().await.unwrap();
        assert_ne!(attempt.callback.request.state, other.callback.request.state);
    }

    #[test]
    fn a_public_return_address_is_its_own_realm_and_accepts_only_its_state() {
        let request = LoginRequest::new("https://skins.example.org/steam/return").unwrap();
        let url = Url::parse(request.url()).unwrap();
        let params: HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(params["openid.realm"], "https://skins.example.org/");
        assert_eq!(
            params["openid.return_to"],
            format!(
                "https://skins.example.org/steam/return?state={}",
                request.state
            )
        );
        let good = format!("state={}", request.state);
        assert!(request.answer(&good).is_some());
        for bad in [
            "",
            "state=",
            "state=00",
            &format!("{good}&state=00"),
            &good[..60],
        ] {
            assert!(request.answer(bad).is_none(), "{bad}");
        }
        assert!(LoginRequest::new("kein link").is_none());
    }

    #[tokio::test]
    async fn signs_in_and_forwards_all_fields_unchanged() {
        let server = steam(ResponseTemplate::new(200).set_body_string(VALID), 1).await;
        let browser = Browser::open(&server.uri()).await;
        let sent = assertion(&browser.return_to);
        let answer = browser.call_back(&sent).await;
        assert_eq!(browser.login.await.unwrap().unwrap(), STEAM_ID);

        for expected in [
            "HTTP/1.1 200 OK\r\n",
            "Cache-Control: no-store\r\n",
            "Referrer-Policy: no-referrer\r\n",
            "Content-Security-Policy: default-src 'none'",
            "Du kannst dieses Fenster schließen",
        ] {
            assert!(answer.contains(expected), "{expected}");
        }
        assert!(!answer.contains(STEAM_ID));

        let body = &server.received_requests().await.unwrap()[0].body;
        let received: Params = form_urlencoded::parse(body).into_owned().collect();
        let mut expected: Params = sent.into_iter().filter(|(key, _)| key != "state").collect();
        expected
            .iter_mut()
            .find(|(key, _)| key == "openid.mode")
            .unwrap()
            .1 = "check_authentication".into();
        assert_eq!(received, expected);
    }

    #[tokio::test]
    async fn accepts_only_a_confirmation_from_steam() {
        let forged = steam(ResponseTemplate::new(200).set_body_string(INVALID), 1).await;
        let result = Browser::open(&forged.uri()).await.sign_in().await;
        assert!(matches!(result, Err(SteamError::LoginRejected)));

        for status in [403, 429] {
            let limited = steam(ResponseTemplate::new(status), 1).await;
            let result = Browser::open(&limited.uri()).await.sign_in().await;
            assert!(matches!(result, Err(SteamError::RateLimited)));
        }

        let broken = steam(ResponseTemplate::new(500).set_body_string(VALID), 1).await;
        let result = Browser::open(&broken.uri()).await.sign_in().await;
        assert!(matches!(
            result,
            Err(SteamError::Http(HttpError::Status(500)))
        ));
    }

    #[tokio::test]
    async fn cancel_and_forged_callbacks_never_reach_the_verification() {
        let server = steam(ResponseTemplate::new(200).set_body_string(VALID), 0).await;
        let browser = Browser::open(&server.uri()).await;
        let mut params = assertion(&browser.return_to);
        params[2].1 = "cancel".into();
        assert!(browser.call_back(&params).await.contains("abgebrochen"));
        assert!(matches!(
            browser.login.await.unwrap(),
            Err(SteamError::LoginCancelled)
        ));

        let browser = Browser::open(&server.uri()).await;
        let mut params = assertion(&browser.return_to);
        params[3].1 = "https://example.com/openid".into();
        assert!(browser.call_back(&params).await.contains("nicht bestätigt"));
        assert!(matches!(
            browser.login.await.unwrap(),
            Err(SteamError::LoginRejected)
        ));
    }

    #[tokio::test]
    async fn an_assertion_cannot_be_replayed_in_a_new_attempt() {
        let server = steam(ResponseTemplate::new(200).set_body_string(VALID), 1).await;
        let first = Browser::open(&server.uri()).await;
        let used = assertion(&first.return_to);
        first.call_back(&used).await;
        assert!(first.login.await.unwrap().is_ok());

        let second = Browser::open(&server.uri()).await;
        assert!(second.call_back(&used).await.starts_with("HTTP/1.1 400"));
        let mut params = used;
        params[0].1 = second.return_to.rsplit_once('=').unwrap().1.to_owned();
        second.call_back(&params).await;
        assert!(matches!(
            second.login.await.unwrap(),
            Err(SteamError::LoginRejected)
        ));
    }

    #[tokio::test]
    async fn junk_requests_get_an_error_and_do_not_end_the_attempt() {
        let server = steam(ResponseTemplate::new(200).set_body_string(VALID), 1).await;
        let browser = Browser::open(&server.uri()).await;
        let host = browser.host.clone();
        let good = format!(
            "{CALLBACK_PATH}?{}",
            browser.return_to.split_once('?').unwrap().1
        );

        assert!(
            browser
                .get("/favicon.ico")
                .await
                .starts_with("HTTP/1.1 404")
        );
        assert!(browser.get("/").await.starts_with("HTTP/1.1 404"));
        assert!(
            browser
                .get(&good.replace("callback", "callback/"))
                .await
                .starts_with("HTTP/1.1 404")
        );
        assert!(
            browser
                .get(&format!("{CALLBACK_PATH}?state=00"))
                .await
                .starts_with("HTTP/1.1 400")
        );
        assert!(browser.get(CALLBACK_PATH).await.starts_with("HTTP/1.1 400"));
        assert!(
            browser
                .get(&format!("{good}&state=00"))
                .await
                .starts_with("HTTP/1.1 400")
        );
        for (request, status) in [
            (
                format!("POST {good} HTTP/1.1\r\nHost: {host}\r\n\r\n"),
                "405",
            ),
            (
                format!("GET {good} HTTP/1.1\r\nHost: example.com\r\n\r\n"),
                "400",
            ),
            (
                format!(
                    "GET {good} HTTP/1.1\r\nHost: {}\r\n\r\n",
                    host.replace("127.0.0.1", "localhost")
                ),
                "400",
            ),
            (
                format!("GET {good} HTTP/1.1\r\nHost: {host}\r\nHost: example.com\r\n\r\n"),
                "400",
            ),
            (format!("GET {good} HTTP/1.1\r\n\r\n"), "400"),
            (format!("GET {good}\r\nHost: {host}\r\n\r\n"), "400"),
            ("\r\n\r\n".into(), "400"),
        ] {
            assert!(
                browser
                    .send(&request)
                    .await
                    .starts_with(&format!("HTTP/1.1 {status}")),
                "{request}"
            );
        }
        assert_eq!(browser.sign_in().await.unwrap(), STEAM_ID);
    }

    #[tokio::test]
    async fn oversized_and_binary_requests_do_not_end_the_attempt() {
        let server = steam(ResponseTemplate::new(200).set_body_string(VALID), 1).await;
        let browser = Browser::open(&server.uri()).await;
        for junk in [
            vec![b'a'; 200_000],
            vec![0xff; 100],
            b"GET / HTTP/1.1\r\n".repeat(5_000),
        ] {
            let mut stream = TcpStream::connect(&browser.host).await.unwrap();
            let _ = stream.write_all(&junk).await;
        }
        assert_eq!(browser.sign_in().await.unwrap(), STEAM_ID);
    }

    #[tokio::test]
    async fn a_hanging_connection_does_not_block_the_callback() {
        let server = steam(ResponseTemplate::new(200).set_body_string(VALID), 1).await;
        let browser = Browser::open(&server.uri()).await;
        let mut silent = Vec::new();
        for _ in 0..10 {
            let mut stream = TcpStream::connect(&browser.host).await.unwrap();
            stream
                .write_all(b"GET /steam/callback?state=")
                .await
                .unwrap();
            silent.push(stream);
        }
        let signed_in = timeout(Duration::from_secs(3), browser.sign_in())
            .await
            .unwrap();
        assert_eq!(signed_in.unwrap(), STEAM_ID);
    }

    #[tokio::test]
    async fn two_simultaneous_callbacks_are_verified_once() {
        let slow = ResponseTemplate::new(200)
            .set_body_string(VALID)
            .set_delay(Duration::from_millis(200));
        let server = steam(slow, 1).await;
        let browser = Browser::open(&server.uri()).await;
        let query = form_urlencoded::Serializer::new(String::new())
            .extend_pairs(assertion(&browser.return_to))
            .finish();
        let request = format!(
            "GET {CALLBACK_PATH}?{query} HTTP/1.1\r\nHost: {}\r\n\r\n",
            browser.host
        );
        let mut first = TcpStream::connect(&browser.host).await.unwrap();
        let mut second = TcpStream::connect(&browser.host).await.unwrap();
        let (sent_first, sent_second) = tokio::join!(
            first.write_all(request.as_bytes()),
            second.write_all(request.as_bytes())
        );
        sent_first.unwrap();
        sent_second.unwrap();
        assert_eq!(browser.login.await.unwrap().unwrap(), STEAM_ID);
    }

    #[tokio::test]
    async fn dropping_the_attempt_closes_the_port() {
        let browser = Browser::open(PROVIDER).await;
        let waiting = TcpStream::connect(&browser.host).await.unwrap();
        browser.login.abort();
        assert!(browser.login.await.unwrap_err().is_cancelled());
        assert!(TcpStream::connect(&browser.host).await.is_err());
        drop(waiting);
    }

    #[tokio::test(start_paused = true)]
    async fn gives_up_after_five_minutes() {
        let attempt = LoginAttempt::start().await.unwrap();
        let http = Http::default();
        let started = tokio::time::Instant::now();
        assert!(matches!(
            attempt.finish(&http).await,
            Err(SteamError::LoginTimeout)
        ));
        assert_eq!(started.elapsed().as_secs(), 300);
    }

    proptest! {
        #[test]
        fn random_requests_never_panic(bytes in proptest::collection::vec(any::<u8>(), 0..300), text in ".*", nonce in ".{0,40}") {
            let request = LoginRequest { state: "ab".into(), return_to: RETURN_TO.into(), url: String::new() };
            let callback = Callback { host: "127.0.0.1:1".into(), request };
            prop_assert!(callback.accept(&String::from_utf8_lossy(&bytes)).is_err());
            prop_assert!(callback.accept(&text).is_err());
            let request = format!("GET {CALLBACK_PATH}?state=ab&{text} HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n");
            if let Ok(params) = callback.accept(&request) {
                prop_assert!(check(&params).is_err());
            }
            let _ = check(&with("openid.response_nonce", &nonce));
            is_confirmed(&bytes);
        }
    }
}
