pub mod http;
pub mod names;
pub mod rates;
pub mod types;

pub fn now_ms() -> types::UnixMs {
    chrono::Utc::now().timestamp_millis()
}
