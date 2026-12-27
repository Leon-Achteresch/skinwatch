use std::time::Duration;

use serde::{Deserialize, Serialize};
use skinwatch_core::http::HttpError;
use skinwatch_core::types::{MarketAccess, UnixMs};
use skinwatch_markets::MarketError;

pub const MINUTE: i64 = 60_000;
pub const HOUR: i64 = 60 * MINUTE;
pub const DAY: i64 = 24 * HOUR;
const OFFLINE_PAUSE: i64 = 5 * MINUTE;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Schedule {
    pub since: UnixMs,
    pub next_at: UnixMs,
    pub failures: u32,
}

impl Schedule {
    pub fn ready(self, now: UnixMs) -> bool {
        now >= self.next_at
    }

    pub fn follow_clock(&mut self, now: UnixMs) {
        let ahead = (self.since - now).max(0);
        self.since -= ahead;
        self.next_at -= ahead;
    }

    pub fn success(now: UnixMs, interval: i64) -> Self {
        Self {
            since: now,
            next_at: now + interval,
            failures: 0,
        }
    }

    pub fn failure(self, now: UnixMs, interval: i64, failure: &Failure) -> Self {
        let failures = if failure.offline {
            self.failures.max(1)
        } else {
            self.failures.saturating_add(1)
        };
        let ceiling = if failure.offline { OFFLINE_PAUSE } else { HOUR };
        let base = interval.max(MINUTE);
        let doubled = base
            .saturating_mul(1 << (failures - 1).min(10))
            .min(ceiling.max(base));
        Self {
            since: now,
            next_at: now + doubled.max(failure.demanded_pause()),
            failures,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Failure {
    pub message: String,
    pub retry_after: Option<Duration>,
    pub offline: bool,
    pub key_refused: bool,
}

impl Failure {
    pub fn demanded_pause(&self) -> i64 {
        self.retry_after.map_or(0, |wait| {
            i64::try_from(wait.as_millis()).unwrap_or(DAY).min(DAY)
        })
    }

    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            ..Self::default()
        }
    }

    pub fn of_market(error: &MarketError, access: MarketAccess, key: Option<&str>) -> Self {
        let mut failure = match error {
            MarketError::Http(HttpError::Denied(_)) if access == MarketAccess::RequiresKey => {
                Self {
                    key_refused: true,
                    ..Self::new("Schlüssel wurde abgelehnt")
                }
            }
            MarketError::Http(error) => Self::from(error),
            other => Self::new(other.to_string()),
        };
        if let Some(key) = key.filter(|key| !key.is_empty()) {
            failure.message = failure.message.replace(key, "…");
        }
        failure
    }
}

impl From<&HttpError> for Failure {
    fn from(error: &HttpError) -> Self {
        Self {
            retry_after: match error {
                HttpError::RateLimited { retry_after } => Some(retry_after.unwrap_or_default()),
                _ => None,
            },
            offline: matches!(error, HttpError::Network(_)),
            ..Self::new(error.to_string())
        }
    }
}
