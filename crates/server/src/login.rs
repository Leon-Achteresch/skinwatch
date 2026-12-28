use std::fmt;
use std::net::IpAddr;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::Deserialize;
use serde_json::json;
use skinwatch_core::http::{Http, HttpError};
use skinwatch_core::types::UnixMs;
use tokio::time::{Instant, sleep_until};
use url::Url;

use crate::devices::Account;

const SIGN_IN: &str = "/auth/v1/token?grant_type=password";
const SIGN_UP: &str = "/auth/v1/signup";
const ANSWER_LIMIT: Duration = Duration::from_secs(10);
const MAX_ANSWER_BYTES: usize = 256 * 1024;
const REFUSAL_TAKES: Duration = Duration::from_millis(if cfg!(test) { 20 } else { 1_000 });
const TRY_WINDOW: UnixMs = 15 * 60 * 1000;
const DAY: UnixMs = 24 * 60 * 60 * 1000;
const LONGEST_EMAIL: usize = 254;
const SHORTEST_PASSWORD: usize = 8;
const LONGEST_PASSWORD_BYTES: usize = 72;
pub const TRIES_PER_ADDRESS: usize = 5;
pub const TRIES_FOR_ALL: usize = 300;
pub const NEW_PER_ADDRESS: usize = 3;
pub const NEW_FOR_ALL: usize = 50;

#[derive(Clone, PartialEq, Eq)]
pub struct LoginConfig {
    pub supabase_url: Url,
    pub supabase_key: String,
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
    TooMany,
    Unavailable,
    Offline,
    InvalidEmail,
    WeakPassword,
    Taken,
    Closed,
}

#[derive(Deserialize)]
struct Answer {
    user: User,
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

struct Limit {
    window: UnixMs,
    per_address: usize,
    for_all: usize,
    used: Mutex<Vec<(UnixMs, IpAddr)>>,
}

impl Limit {
    fn new(window: UnixMs, per_address: usize, for_all: usize) -> Self {
        Self {
            window,
            per_address,
            for_all,
            used: Mutex::default(),
        }
    }

    fn used(&self) -> MutexGuard<'_, Vec<(UnixMs, IpAddr)>> {
        self.used.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn take(&self, from: IpAddr, now: UnixMs) -> bool {
        let mut used = self.used();
        used.retain(|(at, _)| (0..self.window).contains(&(now - at)));
        let own = used.iter().filter(|(_, address)| *address == from).count();
        let allowed = own < self.per_address && used.len() < self.for_all;
        if allowed {
            used.push((now, from));
        }
        allowed
    }

    fn give_back(&self, from: IpAddr, now: UnixMs) {
        let mut used = self.used();
        if let Some(index) = used.iter().position(|taken| *taken == (now, from)) {
            used.remove(index);
        }
    }

    fn forget(&self, from: IpAddr) {
        self.used().retain(|(_, address)| *address != from);
    }
}

pub struct Login {
    base: String,
    key: String,
    owner: String,
    http: Http,
    tries: Limit,
    created: Limit,
}

impl Login {
    pub fn new(config: LoginConfig) -> Self {
        Self {
            base: config.supabase_url.as_str().trim_end_matches('/').into(),
            key: config.supabase_key,
            owner: config.owner,
            http: Http::new(ANSWER_LIMIT, MAX_ANSWER_BYTES),
            tries: Limit::new(TRY_WINDOW, TRIES_PER_ADDRESS, TRIES_FOR_ALL),
            created: Limit::new(DAY, NEW_PER_ADDRESS, NEW_FOR_ALL),
        }
    }

    pub fn owner(&self) -> &str {
        &self.owner
    }

    fn is_owner(&self, email: &str) -> bool {
        email.eq_ignore_ascii_case(&self.owner)
    }

    pub async fn check(
        &self,
        from: IpAddr,
        email: &str,
        password: &str,
        now: UnixMs,
    ) -> Result<Option<Account>, Refusal> {
        let from = network(from);
        if !self.tries.take(from, now) {
            return Err(Refusal::TooMany);
        }
        let refused_at = Instant::now() + REFUSAL_TAKES;
        let result = if email.contains(char::is_control) {
            Err(Refusal::Wrong)
        } else {
            let answer = self.ask(SIGN_IN, email.trim(), password).await;
            answer.and_then(|user| user.map_err(|_| Refusal::Wrong))
        };
        match &result {
            Ok(user) if self.is_owner(&user.email) => self.tries.forget(from),
            Ok(_) | Err(Refusal::Offline) => self.tries.give_back(from, now),
            Err(Refusal::Wrong) => sleep_until(refused_at).await,
            Err(_) => {}
        }
        self.account(result?)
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
        if password.chars().count() < SHORTEST_PASSWORD || password.len() > LONGEST_PASSWORD_BYTES {
            return Err(Refusal::WeakPassword);
        }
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
        let user = answer.map_err(|code| match code.as_str() {
            "user_already_exists" | "email_exists" => Refusal::Taken,
            "weak_password" => Refusal::WeakPassword,
            "validation_failed" | "email_address_invalid" => Refusal::InvalidEmail,
            "signup_disabled" | "email_provider_disabled" => Refusal::Closed,
            _ => {
                eprintln!("Registrieren: Supabase lehnt ab: {code:?}");
                Refusal::Unavailable
            }
        })?;
        self.account(user)?.ok_or(Refusal::Taken)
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

    async fn ask(
        &self,
        path: &str,
        email: &str,
        password: &str,
    ) -> Result<Result<User, String>, Refusal> {
        let answer = self
            .http
            .exchange_json(
                &format!("{}{path}", self.base),
                &[("apikey", &self.key)],
                &json!({ "email": email, "password": password }),
            )
            .await;
        let error = match answer {
            Ok((200, body)) => match serde_json::from_slice(&body) {
                Ok(Answer { user }) => return Ok(Ok(user)),
                Err(_) => HttpError::Decode("kein Konto".into()),
            },
            Ok((400 | 422, body)) => {
                let problem: Problem = serde_json::from_slice(&body).unwrap_or_default();
                return Ok(Err(problem.error_code));
            }
            Ok((status, _)) => HttpError::Status(status),
            Err(error) => error,
        };
        eprintln!("Anmeldung: Supabase ist nicht nutzbar: {error}");
        Err(match error {
            HttpError::Timeout | HttpError::Network(_) | HttpError::Status(502..=504) => {
                Refusal::Offline
            }
            _ => Refusal::Unavailable,
        })
    }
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

fn is_uuid(id: &str) -> bool {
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
