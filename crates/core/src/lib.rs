pub mod http;
pub mod message;
mod money;
pub mod names;
pub mod rates;
pub mod types;

pub use money::euro;

pub fn now_ms() -> types::UnixMs {
    chrono::Utc::now().timestamp_millis()
}

pub fn unpacked_size(json: &[u8]) -> usize {
    let sizes = json.iter().map(|byte| match byte {
        b'{' => 640,
        b'[' => 160,
        b',' => 64,
        _ => 0,
    });
    sizes.sum()
}
