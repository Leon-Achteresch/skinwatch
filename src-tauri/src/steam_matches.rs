use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chrono::NaiveDateTime;
use futures::{StreamExt, stream};
use serde_json::{Value, json};
use skinwatch_client::{Client, ClientError};
use skinwatch_core::http::{Http, HttpError};
use tauri::{AppHandle, Emitter, Manager, async_runtime};
use tokio::sync::{Mutex, Semaphore};
use tokio::time::sleep;
use url::Url;

use crate::session::Shell;
use crate::steam_window::{self, SteamMatch};

const DONE: &str = "steam-matches.json";
pub const LOOKED: &str = "steam-matches-looked";
const LOOK_AGAIN: Duration = Duration::from_secs(6 * 60 * 60);
const DOWNLOAD_LIMIT: Duration = Duration::from_secs(3 * 60);
const LARGEST_DEMO: usize = 1_000_000_000;
const PART: usize = 16 * 1024 * 1024;
const TRIES: usize = 5;
const RETRY_AFTER: Duration = Duration::from_secs(1);
const MOST: usize = 60;
const AT_ONCE: usize = 5;
const READ_AT_ONCE: usize = 2;
const PROGRESS: &str = "steam-matches";

static ONLY: Mutex<()> = Mutex::const_new(());

struct Loader<'a> {
    shell: &'a Shell,
    client: Arc<Client>,
    http: Http,
    reading: Semaphore,
    walls: Mutex<BTreeMap<String, Arc<Vec<u8>>>>,
}

pub async fn load(app: &AppHandle, may_ask: bool) -> Result<Value, ClientError> {
    let looked = app.state::<Shell>().data_dir.join(LOOKED);
    if !may_ask && (!steam_window::knows_login(app) || is_fresh(&looked)) {
        return Ok(json!({ "found": 0, "loaded": 0, "failed": 0 }));
    }
    let Ok(_only) = ONLY.try_lock() else {
        return Err(ClientError::new(
            "busy",
            "Skinwatch lädt deine Matches gerade schon.",
        ));
    };
    let result = load_all(app, may_ask).await;
    let _ = app.emit(PROGRESS, Value::Null);
    if has_looked(&result) {
        let _ = fs::write(looked, "");
    }
    result
}

async fn load_all(app: &AppHandle, may_ask: bool) -> Result<Value, ClientError> {
    let shell = app.state::<Shell>();
    let client = shell.client()?;
    let file = shell.data_dir.join(DONE);
    let known = fs::read(&file).ok();
    let known = known.and_then(|text| serde_json::from_slice(&text).ok());
    let mut done: BTreeMap<String, String> = known.unwrap_or_default();
    let mut found = steam_window::match_pages(app, may_ask).await?;
    found.retain(|one| is_demo(&one.url));
    found.sort_by(|one, other| (&other.played, &other.url).cmp(&(&one.played, &one.url)));
    found.dedup_by(|one, other| one.url == other.url);
    let shown = found.len();
    let cards = client.call("list_matches", Value::Null).await?;
    let ids: Vec<_> = cards.as_array().into_iter().flatten().collect();
    let ids: Vec<_> = ids.iter().filter_map(|card| card["id"].as_str()).collect();
    found.retain(|one| is_wanted(done.get(&one.url), &ids, may_ask));
    found.truncate(MOST);
    let total = found.len();
    let loader = Loader {
        shell: &shell,
        client,
        http: Http::new(DOWNLOAD_LIMIT, LARGEST_DEMO),
        reading: Semaphore::new(READ_AT_ONCE),
        walls: Mutex::default(),
    };
    let (mut loaded, mut failed, mut gone) = (0, 0, 0);
    let progress = |ready: usize| {
        if total > 0 {
            let _ = app.emit(PROGRESS, json!({ "ready": ready, "total": total }));
        }
    };
    progress(0);
    let mut results = stream::iter(found)
        .map(|one| async { (loader.load(&one).await, one.url) })
        .buffer_unordered(AT_ONCE);
    while let Some((result, url)) = results.next().await {
        match result {
            Ok(id) => {
                loaded += 1;
                done.insert(url, id);
                if let Err(error) = fs::write(&file, json!(done).to_string()) {
                    eprintln!("the loaded matches are not remembered: {error}");
                }
            }
            Err(error) if error.code == "demo_gone" => gone += 1,
            Err(error) if !error.code.starts_with("demo_") => return Err(error),
            Err(error) => {
                eprintln!("a match of Steam is not loaded: {}", error.code);
                failed += 1;
            }
        }
        progress(loaded + failed + gone);
    }
    Ok(json!({ "found": shown, "loaded": loaded, "failed": failed }))
}

fn has_looked(result: &Result<Value, ClientError>) -> bool {
    let Err(error) = result else {
        return true;
    };
    ["signed_out", "steam_unavailable", "rate_limited"].contains(&&*error.code)
}

fn is_fresh(looked: &Path) -> bool {
    let changed = fs::metadata(looked).and_then(|file| file.modified()).ok();
    changed.is_some_and(|time| time.elapsed().is_ok_and(|age| age < LOOK_AGAIN))
}

fn is_wanted(loaded: Option<&String>, ids: &[&str], may_ask: bool) -> bool {
    loaded.is_none_or(|id| may_ask && !ids.contains(&&**id))
}

impl Loader<'_> {
    async fn load(&self, one: &SteamMatch) -> Result<String, ClientError> {
        let packed = download(&self.http, &one.url).await.map_err(|error| {
            eprintln!("a demo of {}: {error}", one.played);
            let code = match error {
                HttpError::Status(404 | 410) => "demo_gone",
                _ => "demo_download",
            };
            ClientError::new(code, "Die Demo ließ sich nicht laden.")
        })?;
        let draft = {
            let _place = self.reading.acquire().await;
            let demo = in_background(move || skinwatch_demo::unpack(packed)).await?;
            let walls = match skinwatch_demo::map_of(&demo) {
                Some(map) => self.walls(&map).await,
                None => None,
            };
            let read = in_background(move || {
                skinwatch_demo::read(&demo, walls.as_ref().map(|walls| &walls[..]))
            })
            .await?;
            json!({
                "report": read.report,
                "replay": STANDARD.encode(&read.replay),
                "playedAt": played_at(&one.played),
                "reference": false,
                "title": null,
            })
        };
        if !Arc::ptr_eq(&self.client, &self.shell.client()?) {
            return Err(ClientError::new("signed_out", "Du hast dich abgemeldet."));
        }
        let args = json!({ "match": draft });
        let card = self.client.call("save_match", args).await?;
        Ok(card["id"].as_str().unwrap_or_default().to_owned())
    }

    async fn walls(&self, map: &str) -> Option<Arc<Vec<u8>>> {
        let mut known = self.walls.lock().await;
        if let Some(walls) = known.get(map) {
            return Some(walls.clone());
        }
        let link = self.client.call("viewer_link", Value::Null).await.ok()?;
        let page = Url::parse(link["url"].as_str()?).ok()?;
        let file = page.join(&format!("maps/{map}.mesh")).ok()?;
        let walls = Arc::new(self.http.get(file.as_str(), &[]).await.ok()?.body);
        known.insert(map.to_owned(), walls.clone());
        Some(walls)
    }
}

async fn download(http: &Http, url: &str) -> Result<Vec<u8>, HttpError> {
    let mut demo = Vec::new();
    loop {
        let range = format!("bytes={}-{}", demo.len(), demo.len() + PART - 1);
        let part = match part(http, url, &range).await {
            Err(HttpError::Status(416)) if !demo.is_empty() => return Ok(demo),
            part => part?,
        };
        demo.extend_from_slice(&part);
        if part.len() != PART {
            return Ok(demo);
        }
        if demo.len() > LARGEST_DEMO {
            return Err(HttpError::TooLarge);
        }
    }
}

async fn part(http: &Http, url: &str, range: &str) -> Result<Vec<u8>, HttpError> {
    let mut tries = 0;
    loop {
        tries += 1;
        match http.get(url, &[("range", range)]).await {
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

async fn in_background<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, skinwatch_demo::DemoError> + Send + 'static,
) -> Result<T, ClientError> {
    match async_runtime::spawn_blocking(work).await {
        Ok(result) => result.map_err(|error| ClientError::new(error.code(), error.to_string())),
        Err(_) => Err(ClientError::new(
            "demo_damaged",
            "Die Demo ließ sich nicht auswerten.",
        )),
    }
}

fn played_at(text: &str) -> i64 {
    NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M:%S").map_or_else(
        |_| skinwatch_core::now_ms(),
        |time| time.and_utc().timestamp_millis(),
    )
}

fn is_demo(address: &str) -> bool {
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

#[cfg(test)]
mod tests {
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

    #[test]
    fn a_deleted_match_only_comes_back_when_asked() {
        let id = "a".to_owned();
        for (loaded, ids, may_ask, expected) in [
            (None, vec![], false, true),
            (Some(&id), vec!["a"], true, false),
            (Some(&id), vec![], true, true),
            (Some(&id), vec![], false, false),
        ] {
            assert_eq!(is_wanted(loaded, &ids, may_ask), expected);
        }
    }

    #[test]
    fn steam_is_only_asked_again_after_a_while() {
        let dir = tempfile::tempdir().unwrap();
        let looked = dir.path().join(LOOKED);
        assert!(!is_fresh(&looked));
        fs::write(&looked, "").unwrap();
        assert!(is_fresh(&looked));
        let past = std::time::SystemTime::now() - LOOK_AGAIN;
        let file = fs::File::options().write(true).open(&looked).unwrap();
        file.set_modified(past).unwrap();
        assert!(!is_fresh(&looked));
    }

    #[tokio::test]
    async fn a_demo_survives_cut_connections() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let demo: Vec<u8> = (0..PART * 2 + 5).map(|at| (at % 251) as u8).collect();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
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
        assert!(download(&http, &url).await.unwrap() == demo);
    }

    #[test]
    fn the_time_of_steam_is_read() {
        assert_eq!(played_at("2026-01-02 03:04:05"), 1_767_323_045_000);
    }
}
