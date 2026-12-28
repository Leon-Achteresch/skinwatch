use std::fmt;
use std::net::IpAddr;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};
use skinwatch_core::http::{Http, HttpError, Method};
use skinwatch_core::types::UnixMs;
use tokio::time::{Instant, sleep_until};
use url::Url;
use url::form_urlencoded::Serializer;

use crate::devices::Account;

const SIGN_IN: &str = "/auth/v1/token?grant_type=password";
const SIGN_UP: &str = "/auth/v1/signup";
const OWN_USER: &str = "/auth/v1/user";
const USERS: &str = "/auth/v1/admin/users";
const NOT_FOUND: &str = "user_not_found";
const ANSWER_LIMIT: Duration = Duration::from_secs(10);
const MAX_ANSWER_BYTES: usize = 256 * 1024;
const REFUSAL_TAKES: Duration = Duration::from_millis(if cfg!(test) { 20 } else { 1_000 });
const TRY_WINDOW: UnixMs = 15 * 60 * 1000;
const DAY: UnixMs = 24 * 60 * 60 * 1000;
const LONGEST_EMAIL: usize = 254;
const SHORTEST_PASSWORD: usize = 8;
const LONGEST_PASSWORD_BYTES: usize = 72;
pub const TRIES_PER_ADDRESS: usize = 5;
pub const TRIES_PER_ACCOUNT: usize = 5;
pub const TRIES_FOR_ALL: usize = 300;
pub const NEW_PER_ADDRESS: usize = 3;
pub const NEW_FOR_ALL: usize = 50;

#[derive(Clone, PartialEq, Eq)]
pub struct LoginConfig {
    pub supabase_url: Url,
    pub supabase_key: String,
    pub admin_key: Option<String>,
    pub owner: String,
}

impl fmt::Debug for LoginConfig {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("LoginConfig")
            .finish_non_exhaustive()
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    Wrong,
    WrongCode,
    TooMany,
    Unavailable,
    Offline,
    InvalidEmail,
    WeakPassword,
    Taken,
    Closed,
    Gone,
    Unsupported,
}

pub struct Proof {
    pub account: Account,
    token: String,
}

#[derive(Deserialize)]
struct Answer {
    #[serde(default)]
    access_token: String,
    user: User,
}

#[derive(Deserialize)]
struct Users {
    users: Vec<User>,
}

#[derive(Deserialize)]
struct User {
    #[serde(default)]
    id: String,
    email: String,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Problem {
    error_code: String,
}

pub struct Limit<T> {
    window: UnixMs,
    for_each: usize,
    for_all: usize,
    used: Mutex<Vec<(UnixMs, T)>>,
}

impl<T: PartialEq> Limit<T> {
    pub fn new(window: UnixMs, for_each: usize, for_all: usize) -> Self {
        Self {
            window,
            for_each,
            for_all,
            used: Mutex::default(),
        }
    }

    fn used(&self) -> MutexGuard<'_, Vec<(UnixMs, T)>> {
        self.used.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn take(&self, from: T, now: UnixMs) -> bool {
        let mut used = self.used();
        used.retain(|(at, _)| (1 - self.window..self.window).contains(&(now - at)));
        let own = used.iter().filter(|(_, known)| *known == from).count();
        let allowed = own < self.for_each && used.len() < self.for_all;
        if allowed {
            used.push((now, from));
        }
        allowed
    }

    fn give_back(&self, from: T, now: UnixMs) {
        let mut used = self.used();
        let mut taken = used.iter();
        if let Some(index) = taken.position(|(at, known)| (*at, known) == (now, &from)) {
            used.remove(index);
        }
    }

    fn forget(&self, from: T) {
        self.used().retain(|(_, known)| *known != from);
    }
}

pub struct Login {
    base: String,
    key: String,
    admin_key: Option<String>,
    owner: String,
    http: Http,
    tries: Limit<IpAddr>,
    proofs: Limit<Option<String>>,
    created: Limit<IpAddr>,
}

impl Login {
    pub fn new(config: LoginConfig) -> Self {
        Self {
            base: config.supabase_url.as_str().trim_end_matches('/').into(),
            key: config.supabase_key,
            admin_key: config.admin_key,
            owner: config.owner,
            http: Http::new(ANSWER_LIMIT, MAX_ANSWER_BYTES),
            tries: Limit::new(TRY_WINDOW, TRIES_PER_ADDRESS, TRIES_FOR_ALL),
            proofs: Limit::new(TRY_WINDOW, TRIES_PER_ACCOUNT, TRIES_FOR_ALL),
            created: Limit::new(DAY, NEW_PER_ADDRESS, NEW_FOR_ALL),
        }
    }

    pub fn owner(&self) -> &str {
        &self.owner
    }

    pub fn is_owner(&self, email: &str) -> bool {
        email.eq_ignore_ascii_case(&self.owner)
    }

    pub fn manages_accounts(&self) -> bool {
        self.admin_key.is_some()
    }

    pub async fn check(
        &self,
        from: IpAddr,
        email: &str,
        password: &str,
        now: UnixMs,
    ) -> Result<Option<Account>, Refusal> {
        let answer = self.verify(from, email, password, now).await?;
        self.account(answer.user)
    }

    async fn verify(
        &self,
        from: IpAddr,
        email: &str,
        password: &str,
        now: UnixMs,
    ) -> Result<Answer, Refusal> {
        let from = network(from);
        if !self.tries.take(from, now) {
            return Err(Refusal::TooMany);
        }
        let refused_at = Instant::now() + REFUSAL_TAKES;
        let result = if email.contains(char::is_control) {
            Err(Refusal::Wrong)
        } else {
            let answer = self.ask(SIGN_IN, email.trim(), password).await;
            answer.and_then(|answer| answer.map_err(|_| Refusal::Wrong))
        };
        match &result {
            Ok(answer) if self.is_owner(&answer.user.email) => self.tries.forget(from),
            Ok(_) | Err(Refusal::Offline) => self.tries.give_back(from, now),
            Err(Refusal::Wrong) => sleep_until(refused_at).await,
            Err(_) => {}
        }
        result
    }

    pub async fn prove(
        &self,
        from: IpAddr,
        known: Option<&Account>,
        password: &str,
        now: UnixMs,
    ) -> Result<Proof, Refusal> {
        let id = known.map(|account| account.id.clone());
        if !self.proofs.take(id.clone(), now) {
            return Err(Refusal::TooMany);
        }
        let email = known.map_or(&self.owner, |account| &account.email);
        let answer = self.verify(from, email, password, now).await;
        if !matches!(answer, Err(Refusal::Wrong | Refusal::Unavailable)) {
            self.proofs.give_back(id.clone(), now);
        }
        let Answer { access_token, user } = answer?;
        let is_same = match id {
            Some(id) => user.id == id,
            None => self.is_owner(&user.email) && is_uuid(&user.id),
        };
        if !is_same {
            return Err(Refusal::Wrong);
        }
        Ok(Proof {
            account: Account {
                id: user.id,
                email: user.email,
            },
            token: access_token,
        })
    }

    pub async fn guess<T>(
        &self,
        from: IpAddr,
        now: UnixMs,
        found: impl FnOnce() -> Option<T>,
    ) -> Result<T, Refusal> {
        let from = network(from);
        if !self.tries.take(from, now) {
            return Err(Refusal::TooMany);
        }
        let refused_at = Instant::now() + REFUSAL_TAKES;
        let Some(found) = found() else {
            sleep_until(refused_at).await;
            return Err(Refusal::WrongCode);
        };
        self.tries.give_back(from, now);
        Ok(found)
    }

    pub async fn register(
        &self,
        from: IpAddr,
        email: &str,
        password: &str,
        now: UnixMs,
    ) -> Result<Account, Refusal> {
        let email = email.trim();
        if !is_email(email) {
            return Err(Refusal::InvalidEmail);
        }
        valid_password(password)?;
        let from = network(from);
        if !self.tries.take(from, now) {
            return Err(Refusal::TooMany);
        }
        if !self.created.take(from, now) {
            return Err(Refusal::Closed);
        }
        let refused_at = Instant::now() + REFUSAL_TAKES;
        let result = if self.is_owner(email) {
            Err(Refusal::Taken)
        } else {
            self.sign_up(email, password).await
        };
        if result.is_err() {
            self.created.give_back(from, now);
        }
        match &result {
            Err(Refusal::Taken) => sleep_until(refused_at).await,
            Err(Refusal::Offline) => self.tries.give_back(from, now),
            _ => {}
        }
        result
    }

    async fn sign_up(&self, email: &str, password: &str) -> Result<Account, Refusal> {
        let answer = self.ask(SIGN_UP, email, password).await?;
        let answer = answer.map_err(|code| refusal(&code))?;
        self.account(answer.user)?.ok_or(Refusal::Taken)
    }

    fn account(&self, user: User) -> Result<Option<Account>, Refusal> {
        if self.is_owner(&user.email) {
            Ok(None)
        } else if is_uuid(&user.id) {
            Ok(Some(Account {
                id: user.id,
                email: user.email,
            }))
        } else {
            eprintln!("Anmeldung: Supabase nennt kein Konto.");
            Err(Refusal::Unavailable)
        }
    }

    pub async fn change_password(&self, proof: &Proof, next: &str) -> Result<(), Refusal> {
        let permission = format!("Bearer {}", proof.token);
        let headers = [("apikey", &*self.key), ("Authorization", &*permission)];
        let body = json!({ "password": next });
        match self.send(Method::PUT, OWN_USER, &headers, &body).await? {
            Err(code) if code != "same_password" => Err(refusal(&code)),
            _ => Ok(()),
        }
    }

    pub async fn reset_password(&self, id: &str, next: &str) -> Result<(), Refusal> {
        let body = json!({ "password": next });
        self.manage(Method::PUT, id, &body).await.map(|_| ())
    }

    pub async fn change_email(&self, id: &str, next: &str, now: UnixMs) -> Result<String, Refusal> {
        let next = next.trim().to_ascii_lowercase();
        if !is_email(&next) {
            return Err(Refusal::InvalidEmail);
        }
        if !self.proofs.take(Some(id.into()), now) {
            return Err(Refusal::TooMany);
        }
        let refused_at = Instant::now() + REFUSAL_TAKES;
        let result = if self.is_owner(&next) {
            Err(Refusal::Taken)
        } else {
            self.store_email(id, &next).await
        };
        match &result {
            Err(Refusal::Taken) => sleep_until(refused_at).await,
            Err(Refusal::Offline | Refusal::Unavailable) => {
                self.proofs.give_back(Some(id.into()), now);
            }
            _ => {}
        }
        result.map(|()| next)
    }

    async fn store_email(&self, id: &str, next: &str) -> Result<(), Refusal> {
        let body = json!({ "email": next, "email_confirm": true });
        match self.manage(Method::PUT, id, &body).await {
            Ok(_) => Ok(()),
            Err(Refusal::Unavailable) if self.is_taken(id, next).await => Err(Refusal::Taken),
            Err(refusal) => Err(refusal),
        }
    }

    async fn is_taken(&self, id: &str, email: &str) -> bool {
        let query = Serializer::new(String::new())
            .append_pair("filter", email)
            .finish();
        let url = format!("{}{USERS}?{query}", self.base);
        let key = self.admin_key.as_deref().unwrap_or_default();
        let permission = format!("Bearer {key}");
        let headers = [("apikey", key), ("Authorization", &*permission)];
        let found: Result<Users, HttpError> = self.http.get_json(&url, &headers).await;
        found.is_ok_and(|found| {
            let mut users = found.users.iter();
            users.any(|user| user.id != id && user.email == email)
        })
    }

    pub async fn can_remove(&self, id: &str) -> Result<(), Refusal> {
        self.manage_if_there(Method::GET, id, &json!({})).await
    }

    pub async fn remove_user(&self, id: &str) -> Result<(), Refusal> {
        let body = json!({ "should_soft_delete": false });
        self.manage_if_there(Method::DELETE, id, &body).await
    }

    async fn manage_if_there(&self, method: Method, id: &str, body: &Value) -> Result<(), Refusal> {
        match self.manage(method, id, body).await {
            Ok(_) | Err(Refusal::Gone) => Ok(()),
            Err(refusal) => Err(refusal),
        }
    }

    async fn manage(&self, method: Method, id: &str, body: &Value) -> Result<Vec<u8>, Refusal> {
        let key = self.admin_key.as_deref().ok_or(Refusal::Unsupported)?;
        let permission = format!("Bearer {key}");
        let headers = [("apikey", key), ("Authorization", &*permission)];
        let path = format!("{USERS}/{id}");
        let answer = self.send(method, &path, &headers, body).await?;
        answer.map_err(|code| refusal(&code))
    }

    async fn ask(
        &self,
        path: &str,
        email: &str,
        password: &str,
    ) -> Result<Result<Answer, String>, Refusal> {
        let body = json!({ "email": email, "password": password });
        let headers = [("apikey", &*self.key)];
        let answer = self.send(Method::POST, path, &headers, &body).await?;
        let read = |body: Vec<u8>| {
            serde_json::from_slice(&body)
                .map_err(|_| unusable(&HttpError::Decode("kein Konto".into())))
        };
        answer
            .map(read)
            .map_or_else(|code| Ok(Err(code)), |answer| answer.map(Ok))
    }

    async fn send(
        &self,
        method: Method,
        path: &str,
        headers: &[(&str, &str)],
        body: &Value,
    ) -> Result<Result<Vec<u8>, String>, Refusal> {
        let may_repeat = method != Method::POST;
        match self.send_once(method.clone(), path, headers, body).await {
            Err(Refusal::Offline) if may_repeat => {
                self.send_once(method, path, headers, body).await
            }
            answer => answer,
        }
    }

    async fn send_once(
        &self,
        method: Method,
        path: &str,
        headers: &[(&str, &str)],
        body: &Value,
    ) -> Result<Result<Vec<u8>, String>, Refusal> {
        let url = format!("{}{path}", self.base);
        let error = match self.http.exchange_json(method, &url, headers, body).await {
            Ok((200, body)) => return Ok(Ok(body)),
            Ok((status @ (400 | 404 | 422), body)) => {
                let problem: Problem = serde_json::from_slice(&body).unwrap_or_default();
                if status != 404 || problem.error_code == NOT_FOUND {
                    return Ok(Err(problem.error_code));
                }
                HttpError::Status(status)
            }
            Ok((status, _)) => HttpError::Status(status),
            Err(error) => error,
        };
        Err(unusable(&error))
    }
}

fn unusable(error: &HttpError) -> Refusal {
    eprintln!("Anmeldung: Supabase ist nicht nutzbar: {error}");
    match error {
        HttpError::Timeout | HttpError::Network(_) | HttpError::Status(502..=504) => {
            Refusal::Offline
        }
        _ => Refusal::Unavailable,
    }
}

fn refusal(code: &str) -> Refusal {
    match code {
        "user_already_exists" | "email_exists" => Refusal::Taken,
        "weak_password" => Refusal::WeakPassword,
        "validation_failed" | "email_address_invalid" => Refusal::InvalidEmail,
        "signup_disabled" | "email_provider_disabled" => Refusal::Closed,
        NOT_FOUND => Refusal::Gone,
        _ => {
            eprintln!("Anmeldung: Supabase lehnt ab: {code:?}");
            Refusal::Unavailable
        }
    }
}

pub fn valid_password(password: &str) -> Result<(), Refusal> {
    if password.chars().count() < SHORTEST_PASSWORD || password.len() > LONGEST_PASSWORD_BYTES {
        return Err(Refusal::WeakPassword);
    }
    Ok(())
}

fn is_email(email: &str) -> bool {
    let has_both = email.split_once('@').is_some_and(|(name, host)| {
        !name.is_empty()
            && !host.contains('@')
            && host.split('.').count() > 1
            && host.split('.').all(|part| !part.is_empty())
    });
    has_both && email.len() <= LONGEST_EMAIL && email.bytes().all(|byte| byte.is_ascii_graphic())
}

pub fn is_uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(place, byte)| match place {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => matches!(byte, b'0'..=b'9' | b'a'..=b'f'),
        })
}

fn network(address: IpAddr) -> IpAddr {
    match address.to_canonical() {
        IpAddr::V6(ip) => IpAddr::V6((u128::from(ip) >> 80 << 80).into()),
        ip => ip,
    }
}

#[cfg(test)]
mod tests {
    use std::net::Ipv4Addr;

    use super::*;

    fn login() -> Login {
        Login::new(LoginConfig {
            supabase_url: Url::parse("http://127.0.0.1:9").unwrap(),
            supabase_key: "anon-geheim".into(),
            admin_key: Some("admin-geheim".into()),
            owner: "ich@example.org".into(),
        })
    }

    fn address(last: u8) -> IpAddr {
        Ipv4Addr::new(203, 0, 113, last).into()
    }

    #[test]
    fn tries_are_limited_per_address_and_for_all_together() {
        let Login { tries, .. } = login();
        for _ in 0..TRIES_PER_ADDRESS {
            assert!(tries.take(address(1), 0));
        }
        assert!(!tries.take(address(1), TRY_WINDOW - 1));
        assert!(tries.take(address(2), TRY_WINDOW - 1));
        assert!(tries.take(address(1), TRY_WINDOW));

        for number in 0..u32::try_from(TRIES_FOR_ALL).unwrap() {
            tries.take(Ipv4Addr::from(number).into(), TRY_WINDOW);
        }
        assert!(!tries.take(address(99), TRY_WINDOW));
        assert!(tries.take(address(99), 2 * TRY_WINDOW));
    }

    #[test]
    fn a_try_that_comes_in_late_does_not_erase_a_newer_one() {
        let tries = Limit::new(TRY_WINDOW, 1, 2);
        assert!(tries.take(address(1), 5));
        assert!(tries.take(address(2), 4));
        assert!(!tries.take(address(1), 5));
    }

    #[test]
    fn only_plain_addresses_are_emails_and_only_uuids_are_accounts() {
        for email in ["a@b.de", "a.b+c@mail.example.org"] {
            assert!(is_email(email), "{email}");
        }
        let long = format!("{}@b.de", "a".repeat(250));
        let wrong = [
            "", "a", "a@b", "@b.de", "a@.de", "a@b.", "a@b@c.de", "a b@c.de", "ä@b.de", "a\0@b.de",
        ];
        for email in wrong.into_iter().chain([&*long]) {
            assert!(!is_email(email), "{email}");
        }
        assert!(is_uuid("0a1b2c3d-0000-4000-8000-00000000000f"));
        for id in [
            "",
            "owner",
            "../../etc",
            "0a1b2c3d-0000-4000-8000-00000000000G",
        ] {
            assert!(!is_uuid(id), "{id}");
        }
    }

    #[test]
    fn one_household_counts_as_one_address() {
        let parse = |text: &str| network(text.parse().unwrap());
        assert_eq!(parse("2001:db8:1:2::1"), parse("2001:db8:1:ff03::9"));
        assert_ne!(parse("2001:db8:1:2::1"), parse("2001:db8:2:2::1"));
        assert_eq!(parse("::ffff:203.0.113.1"), address(1));
    }

    #[test]
    fn debug_output_hides_the_settings() {
        let config = LoginConfig {
            supabase_url: Url::parse("http://127.0.0.1:9").unwrap(),
            supabase_key: "anon-geheim".into(),
            admin_key: Some("admin-geheim".into()),
            owner: "ich@example.org".into(),
        };
        assert_eq!(format!("{config:?}"), "LoginConfig { .. }");
    }

    #[tokio::test]
    async fn a_refusal_always_takes_the_same_time() {
        let login = login();
        let started = Instant::now();
        let refused = login.check(address(1), "a\0", "b", 0).await;
        assert_eq!(refused, Err(Refusal::Wrong));
        assert!(started.elapsed() >= REFUSAL_TAKES);
    }

    #[tokio::test]
    async fn an_outage_does_not_use_up_tries() {
        let login = login();
        for _ in 0..2 * TRIES_PER_ADDRESS {
            assert_eq!(
                login.check(address(1), "a", "b", 0).await,
                Err(Refusal::Offline)
            );
        }
    }
}
