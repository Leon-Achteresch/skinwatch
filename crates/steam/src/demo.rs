use std::time::Duration;

use skinwatch_core::http::{Http, HttpError};
use tokio::time::sleep;
use url::Url;

pub const LARGEST_DEMO: usize = 1_000_000_000;
pub const DOWNLOAD_LIMIT: Duration = Duration::from_secs(3 * 60);
const PART: usize = 16 * 1024 * 1024;
const TRIES: usize = 5;
const RETRY_AFTER: Duration = Duration::from_secs(1);

pub fn is_demo(address: &str) -> bool {
    let Ok(url) = Url::parse(address) else {
        return false;
    };
    let number = url.host_str().and_then(|host| {
        host.strip_prefix("replay")?
            .strip_suffix(".valve.net")
            .filter(|number| !number.is_empty())
    });
    number.is_some_and(|number| number.bytes().all(|byte| byte.is_ascii_digit()))
        && ["http", "https"].contains(&url.scheme())
        && url.path().starts_with("/730/")
        && url.path().ends_with(".dem.bz2")
}

pub struct Parts<'a> {
    http: &'a Http,
    url: &'a str,
    loaded: usize,
    is_over: bool,
}

impl<'a> Parts<'a> {
    pub fn new(http: &'a Http, url: &'a str) -> Self {
        Self {
            http,
            url,
            loaded: 0,
            is_over: false,
        }
    }

    pub async fn next(&mut self) -> Result<Option<Vec<u8>>, HttpError> {
        if self.is_over {
            return Ok(None);
        }
        let range = format!("bytes={}-{}", self.loaded, self.loaded + PART - 1);
        let part = match self.load(&range).await {
            Err(HttpError::Status(416)) if self.loaded > 0 => Vec::new(),
            part => part?,
        };
        self.loaded += part.len();
        self.is_over = part.len() != PART;
        if self.loaded > LARGEST_DEMO {
            return Err(HttpError::TooLarge);
        }
        Ok(Some(part).filter(|part| !part.is_empty()))
    }

    async fn load(&self, range: &str) -> Result<Vec<u8>, HttpError> {
        let mut tries = 0;
        loop {
            tries += 1;
            match self.http.get(self.url, &[("range", range)]).await {
                Ok(part) => return Ok(part.body),
                Err(HttpError::Timeout | HttpError::Network(_) | HttpError::Decode(_))
                    if tries < TRIES =>
                {
                    sleep(RETRY_AFTER).await;
                }
                Err(error) => return Err(error),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    #[test]
    fn only_demos_of_valve_are_loaded() {
        for (address, allowed) in [
            ("http://replay184.valve.net/730/0036_12.dem.bz2", true),
            ("https://replay1.valve.net/730/1_2.dem.bz2", true),
            ("http://replay.valve.net/730/1_2.dem.bz2", false),
            ("http://replay1.valve.net.example.org/730/1.dem.bz2", false),
            ("http://127.0.0.1/730/1_2.dem.bz2", false),
            ("file:///730/1_2.dem.bz2", false),
            ("http://replay1.valve.net/730/1.exe", false),
        ] {
            assert_eq!(is_demo(address), allowed, "{address}");
        }
    }

    #[tokio::test]
    async fn a_demo_survives_cut_connections() {
        let demo: Vec<u8> = (0..PART * 2 + 5).map(|at| (at % 251) as u8).collect();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let served = demo.clone();
        tokio::spawn(async move {
            for count in 0..100 {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut asked = vec![0; 4096];
                let size = stream.read(&mut asked).await.unwrap();
                let asked = String::from_utf8_lossy(&asked[..size]).to_lowercase();
                let start = asked.split("bytes=").nth(1).unwrap();
                let start: usize = start.split('-').next().unwrap().parse().unwrap();
                let part = &served[start..served.len().min(start + PART)];
                let head = format!(
                    "HTTP/1.1 206 Partial Content\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    part.len()
                );
                let sent = if count % 2 == 0 {
                    part.len() / 2
                } else {
                    part.len()
                };
                let _ = stream.write_all(head.as_bytes()).await;
                let _ = stream.write_all(&part[..sent]).await;
            }
        });
        let http = Http::new(DOWNLOAD_LIMIT, LARGEST_DEMO);
        let mut parts = Parts::new(&http, &url);
        let mut loaded = Vec::new();
        while let Some(part) = parts.next().await.unwrap() {
            loaded.extend(part);
        }
        assert!(loaded == demo);
    }
}
