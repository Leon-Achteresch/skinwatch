use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chrono::NaiveDateTime;
use futures::{StreamExt, stream};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use skinwatch_client::{Client, ClientError};
use skinwatch_core::http::{Http, HttpError};
use skinwatch_steam::demo::{DOWNLOAD_LIMIT, LARGEST_DEMO, Parts, is_demo};
use tauri::{AppHandle, Emitter, Manager, async_runtime};
use tokio::sync::{Mutex, Semaphore};
use url::Url;

use crate::session::Shell;
use crate::steam_window::{self, SteamMatch};

const DONE: &str = "steam-matches.json";
const READ: &str = "steam-matches-read.json";
const READER: u32 = 2;
const RENEWED: usize = 10;
pub const LOOKED: &str = "steam-matches-looked";
const LOOK_AGAIN: Duration = Duration::from_secs(6 * 60 * 60);
const MOST: usize = 60;
const AT_ONCE: usize = 5;
const READ_AT_ONCE: usize = 2;
const PROGRESS: &str = "steam-matches";

static ONLY: Mutex<()> = Mutex::const_new(());

#[derive(Deserialize, Serialize)]
struct Read {
    reader: u32,
    demos: BTreeSet<String>,
}

impl Read {
    fn open(dir: &Path) -> Option<Self> {
        let text = fs::read(dir.join(READ)).ok()?;
        let read: Self = serde_json::from_slice(&text).ok()?;
        (read.reader == READER).then_some(read)
    }

    fn keep(&self, dir: &Path) {
        if let Err(error) = fs::write(dir.join(READ), json!(self).to_string()) {
            eprintln!("the demos that were read are not remembered: {error}");
        }
    }
}

struct Loader<'a> {
    shell: &'a Shell,
    client: Arc<Client>,
    http: Http,
    reading: Semaphore,
    walls: Mutex<BTreeMap<String, Arc<Vec<u8>>>>,
}

pub async fn load(app: &AppHandle, may_ask: bool) -> Result<Value, ClientError> {
    let dir = app.state::<Shell>().data_dir.clone();
    let looked = dir.join(LOOKED);
    if !may_ask && (!steam_window::knows_login(app) || is_fresh(&looked) && !is_outdated(&dir)) {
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
    let mut read = Read::open(&shell.data_dir).unwrap_or(Read {
        reader: READER,
        demos: BTreeSet::new(),
    });
    read.keep(&shell.data_dir);
    let mut found = steam_window::match_pages(app, may_ask).await?;
    found.retain(|one| is_demo(&one.url));
    found.sort_by(|one, other| (&other.played, &other.url).cmp(&(&one.played, &one.url)));
    found.dedup_by(|one, other| one.url == other.url);
    let shown = found.len();
    let cards = client.call("list_matches", Value::Null).await?;
    let ids: Vec<_> = cards.as_array().into_iter().flatten().collect();
    let ids: Vec<_> = ids.iter().filter_map(|card| card["id"].as_str()).collect();
    let old = outdated(&found, &done, &ids, &read);
    found.retain(|one| old.contains(&one.url) || is_wanted(done.get(&one.url), &ids, may_ask));
    found.sort_by_key(|one| old.contains(&one.url));
    found.truncate(MOST);
    let total = found.len();
    let loader = Loader {
        shell: &shell,
        client,
        http: Http::new(DOWNLOAD_LIMIT, LARGEST_DEMO),
        reading: Semaphore::new(READ_AT_ONCE),
        walls: Mutex::default(),
    };
    let (mut loaded, mut failed, mut ready) = (0, 0, 0);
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
        let is_new = !old.contains(&url);
        let is_settled = result
            .as_ref()
            .map_or_else(|error| error.code != "demo_download", |_| true);
        match result {
            Ok(id) => {
                loaded += usize::from(is_new);
                done.insert(url.clone(), id);
                if let Err(error) = fs::write(&file, json!(done).to_string()) {
                    eprintln!("the loaded matches are not remembered: {error}");
                }
            }
            Err(error) if error.code == "demo_gone" => {}
            Err(error) if !error.code.starts_with("demo_") => return Err(error),
            Err(error) => {
                eprintln!("a match of Steam is not loaded: {}", error.code);
                failed += usize::from(is_new);
            }
        }
        if is_settled {
            read.demos.insert(url);
            read.keep(&shell.data_dir);
        }
        ready += 1;
        progress(ready);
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

fn is_outdated(dir: &Path) -> bool {
    dir.join(DONE).exists() && Read::open(dir).is_none()
}

fn outdated(
    found: &[SteamMatch],
    done: &BTreeMap<String, String>,
    ids: &[&str],
    read: &Read,
) -> BTreeSet<String> {
    let shown = |one: &&SteamMatch| done.get(&one.url).is_some_and(|id| ids.contains(&&**id));
    let urls = found.iter().filter(shown).map(|one| one.url.clone());
    urls.take(RENEWED)
        .filter(|url| !read.demos.contains(url))
        .collect()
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
    let mut parts = Parts::new(http, url);
    let mut demo = Vec::new();
    while let Some(part) = parts.next().await? {
        demo.extend(part);
    }
    Ok(demo)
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

#[cfg(test)]
mod tests {
    use super::*;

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
    fn a_better_reader_reads_the_newest_known_matches_once_more() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        assert!(!is_outdated(dir));
        fs::write(dir.join(DONE), "{}").unwrap();
        assert!(is_outdated(dir));
        fs::write(dir.join(READ), r#"{"reader":1,"demos":["demo 1"]}"#).unwrap();
        assert!(is_outdated(dir));

        let url = |index: usize| format!("demo {index}");
        let found: Vec<_> = (0..14)
            .map(|index| SteamMatch {
                url: url(index),
                played: String::new(),
            })
            .collect();
        let done: BTreeMap<_, _> = (1..14).map(|index| (url(index), url(index))).collect();
        let kept: Vec<_> = (1..14).filter(|index| *index != 3).map(url).collect();
        let ids: Vec<_> = kept.iter().map(|id| &**id).collect();
        let mut read = Read {
            reader: READER,
            demos: BTreeSet::from([url(2)]),
        };
        let wanted = [1, 4, 5, 6, 7, 8, 9, 10, 11].map(url);
        assert_eq!(outdated(&found, &done, &ids, &read), wanted.into());

        read.demos.extend((1..12).map(url));
        read.keep(dir);
        assert!(!is_outdated(dir));
        let read = Read::open(dir).unwrap();
        assert!(outdated(&found, &done, &ids, &read).is_empty());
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

    #[test]
    fn the_time_of_steam_is_read() {
        assert_eq!(played_at("2026-01-02 03:04:05"), 1_767_323_045_000);
    }
}
