use std::collections::HashMap;
use std::time::Duration;

use chrono::{DateTime, NaiveDateTime, TimeDelta, Utc};
use skinwatch_core::http::{Http, HttpError};
use subtle::ConstantTimeEq;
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

pub const LOGIN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const VERIFY_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_NONCE_AGE: TimeDelta = TimeDelta::minutes(5);

pub type Params = Vec<(String, String)>;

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
    use wiremock::matchers::{body_string_contains, method};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const STEAM_ID: &str = "76561197960287930";
    const VALID: &str = "ns:http://specs.openid.net/auth/2.0\nis_valid:true\n";
    const INVALID: &str = include_str!("../fixtures/openid_check_authentication_invalid.txt");
    const RETURN_URL: &str = "https://skins.example.org/steam/return";
    const RETURN_TO: &str = "https://skins.example.org/steam/return?state=ab";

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

    #[test]
    fn a_public_return_address_is_its_own_realm_and_accepts_only_its_state() {
        let request = LoginRequest::new(RETURN_URL).unwrap();
        let url = Url::parse(request.url()).unwrap();
        assert_eq!(url.as_str().split('?').next(), Some(PROVIDER));
        let params: HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(params["openid.mode"], "checkid_setup");
        assert_eq!(params["openid.ns"], NAMESPACE);
        assert_eq!(params["openid.identity"], IDENTIFIER_SELECT);
        assert_eq!(params["openid.claimed_id"], IDENTIFIER_SELECT);
        assert_eq!(params["openid.realm"], "https://skins.example.org/");
        assert_eq!(
            params["openid.return_to"],
            format!("{RETURN_URL}?state={}", request.state)
        );
        assert_eq!(request.state.len(), 64);
        assert_ne!(request.state, LoginRequest::new(RETURN_URL).unwrap().state);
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

    async fn sign_in(request: &LoginRequest, steam: &MockServer) -> Result<String, SteamError> {
        let answer = assertion(&request.return_to);
        request
            .verify(&Http::default(), &steam.uri(), &answer)
            .await
    }

    #[tokio::test]
    async fn signs_in_and_forwards_all_fields_unchanged() {
        let server = steam(ResponseTemplate::new(200).set_body_string(VALID), 1).await;
        let request = LoginRequest::new(RETURN_URL).unwrap();
        let params = assertion(&request.return_to);
        let http = Http::default();
        let steam_id = request.verify(&http, &server.uri(), &params).await;
        assert_eq!(steam_id.unwrap(), STEAM_ID);

        let body = &server.received_requests().await.unwrap()[0].body;
        let received: Params = form_urlencoded::parse(body).into_owned().collect();
        let sent = params.into_iter();
        let mut expected: Params = sent.filter(|(key, _)| key != "state").collect();
        expected
            .iter_mut()
            .find(|(key, _)| key == "openid.mode")
            .unwrap()
            .1 = "check_authentication".into();
        assert_eq!(received, expected);
    }

    #[tokio::test]
    async fn accepts_only_a_confirmation_from_steam() {
        let request = LoginRequest::new(RETURN_URL).unwrap();
        let forged = steam(ResponseTemplate::new(200).set_body_string(INVALID), 1).await;
        let result = sign_in(&request, &forged).await;
        assert!(matches!(result, Err(SteamError::LoginRejected)));

        for status in [403, 429] {
            let limited = steam(ResponseTemplate::new(status), 1).await;
            let result = sign_in(&request, &limited).await;
            assert!(matches!(result, Err(SteamError::RateLimited)));
        }

        let broken = steam(ResponseTemplate::new(500).set_body_string(VALID), 1).await;
        let result = sign_in(&request, &broken).await;
        assert!(matches!(
            result,
            Err(SteamError::Http(HttpError::Status(500)))
        ));
    }

    #[tokio::test]
    async fn cancelled_forged_and_replayed_answers_never_reach_the_verification() {
        let server = steam(ResponseTemplate::new(200).set_body_string(VALID), 0).await;
        let http = Http::default();
        let request = LoginRequest::new(RETURN_URL).unwrap();
        let mut cancelled = assertion(&request.return_to);
        cancelled[2].1 = "cancel".into();
        let result = request.verify(&http, &server.uri(), &cancelled).await;
        assert!(matches!(result, Err(SteamError::LoginCancelled)));

        let mut forged = assertion(&request.return_to);
        forged[3].1 = "https://example.com/openid".into();
        let result = request.verify(&http, &server.uri(), &forged).await;
        assert!(matches!(result, Err(SteamError::LoginRejected)));

        let older = LoginRequest::new(RETURN_URL).unwrap();
        let replayed = assertion(&older.return_to);
        let result = request.verify(&http, &server.uri(), &replayed).await;
        assert!(matches!(result, Err(SteamError::LoginRejected)));
    }

    proptest! {
        #[test]
        fn random_answers_never_panic(bytes in proptest::collection::vec(any::<u8>(), 0..300), text in ".*", nonce in ".{0,40}") {
            let request = LoginRequest { state: "ab".into(), return_to: RETURN_TO.into(), url: String::new() };
            prop_assert!(request.answer(&text).is_none());
            if let Some(params) = request.answer(&format!("state=ab&{text}")) {
                prop_assert!(check(&params).is_err());
            }
            let _ = check(&with("openid.response_nonce", &nonce));
            is_confirmed(&bytes);
        }
    }
}
