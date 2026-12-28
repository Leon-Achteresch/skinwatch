pub mod http;
mod money;
pub mod names;
pub mod rates;
pub mod types;

pub use money::euro;

pub fn now_ms() -> types::UnixMs {
    chrono::Utc::now().timestamp_millis()
}
