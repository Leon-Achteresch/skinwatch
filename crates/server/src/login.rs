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

const ANSWER_LIMIT: Duration = Duration::from_secs(10);
const MAX_ANSWER_BYTES: usize = 256 * 1024;
const REFUSAL_TAKES: Duration = Duration::from_millis(if cfg!(test) { 20 } else { 1_000 });
const WINDOW_MS: UnixMs = 15 * 60 * 1000;
pub const TRIES_PER_ADDRESS: usize = 5;
pub const TRIES_FOR_ALL: usize = 300;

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
}

#[derive(Deserialize)]
struct Answer {
    user: User,
}

#[derive(Deserialize)]
struct User {
    email: String,
}

pub struct Login {
    endpoint: String,
    key: String,
    owner: String,
    http: Http,
    tries: Mutex<Vec<(UnixMs, IpAddr)>>,
}

impl Login {
    pub fn new(config: LoginConfig) -> Self {
        let base = config.supabase_url.as_str().trim_end_matches('/');
        Self {
            endpoint: format!("{base}/auth/v1/token?grant_type=password"),
            key: config.supabase_key,
            owner: config.owner,
            http: Http::new(ANSWER_LIMIT, MAX_ANSWER_BYTES),
            tries: Mutex::default(),
        }
    }

    pub fn owner(&self) -> &str {
        &self.owner
    }

    pub async fn check(
        &self,
        from: IpAddr,
        email: &str,
        password: &str,
        now: UnixMs,
    ) -> Result<(), Refusal> {
        let from = network(from);
        if !self.count(from, now) {
            return Err(Refusal::TooMany);
        }
        let refused_at = Instant::now() + REFUSAL_TAKES;
        let result = self.ask(email.trim(), password).await;
        if result == Err(Refusal::Wrong) {
            sleep_until(refused_at).await;
        }
        let mut tries = self.tries();
        match result {
            Ok(()) => tries.retain(|(_, address)| *address != from),
            Err(Refusal::Offline) => {
                if let Some(index) = tries.iter().position(|attempt| *attempt == (now, from)) {
                    tries.remove(index);
                }
            }
            Err(_) => {}
        }
        result
    }

    async fn ask(&self, email: &str, password: &str) -> Result<(), Refusal> {
        if email.contains(char::is_control) {
            return Err(Refusal::Wrong);
        }
        let answer = self
            .http
            .post_json(
                &self.endpoint,
                &[("apikey", &self.key)],
                &json!({ "email": email, "password": password }),
            )
            .await;
        let answer = match answer {
            Ok(answer) => answer,
            Err(HttpError::Status(400 | 422)) => return Err(Refusal::Wrong),
            Err(error) => {
                eprintln!("Anmeldung: Supabase ist nicht nutzbar: {error}");
                return Err(match error {
                    HttpError::Timeout | HttpError::Network(_) | HttpError::Status(502..=504) => {
                        Refusal::Offline
                    }
                    _ => Refusal::Unavailable,
                });
            }
        };
        let Ok(Answer { user }) = serde_json::from_slice(&answer.body) else {
            eprintln!("Anmeldung: Supabase antwortet anders als erwartet.");
            return Err(Refusal::Unavailable);
        };
        if user.email.eq_ignore_ascii_case(&self.owner) {
            Ok(())
        } else {
            Err(Refusal::Wrong)
        }
    }

    fn tries(&self) -> MutexGuard<'_, Vec<(UnixMs, IpAddr)>> {
        self.tries.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn count(&self, from: IpAddr, now: UnixMs) -> bool {
        let mut tries = self.tries();
        tries.retain(|(at, _)| (0..WINDOW_MS).contains(&(now - at)));
        let own = tries.iter().filter(|(_, address)| *address == from).count();
        let allowed = own < TRIES_PER_ADDRESS && tries.len() < TRIES_FOR_ALL;
        if allowed {
            tries.push((now, from));
        }
        allowed
    }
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
        let login = login();
        for _ in 0..TRIES_PER_ADDRESS {
            assert!(login.count(address(1), 0));
        }
        assert!(!login.count(address(1), WINDOW_MS - 1));
        assert!(login.count(address(2), WINDOW_MS - 1));
        assert!(login.count(address(1), WINDOW_MS));

        for number in 0..u32::try_from(TRIES_FOR_ALL).unwrap() {
            login.count(Ipv4Addr::from(number).into(), WINDOW_MS);
        }
        assert!(!login.count(address(99), WINDOW_MS));
        assert!(login.count(address(99), 2 * WINDOW_MS));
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
