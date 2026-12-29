use std::collections::BTreeMap;
use std::fs;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chrono::NaiveDateTime;
use serde_json::{Value, json};
use skinwatch_client::{Client, ClientError};
use skinwatch_core::http::Http;
use tauri::{AppHandle, Manager, async_runtime};
use tokio::sync::Mutex;
use url::Url;

use crate::session::Shell;
use crate::steam_window::{self, SteamMatch};

const DONE: &str = "steam-matches.json";
const DOWNLOAD_LIMIT: Duration = Duration::from_secs(10 * 60);
const LARGEST_DEMO: usize = 1_000_000_000;
const AT_ONCE: usize = 12;

static ONLY: Mutex<()> = Mutex::const_new(());

pub async fn load(app: &AppHandle, may_ask: bool) -> Result<Value, ClientError> {
    if !may_ask && !steam_window::knows_login(app) {
        return Ok(json!({ "found": 0, "loaded": 0, "failed": 0 }));
    }
    let Ok(_only) = ONLY.try_lock() else {
        return Err(ClientError::new(
            "busy",
            "Skinwatch lädt deine Matches gerade schon.",
        ));
    };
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
    let total = found.len();
    let cards = client.call("list_matches", Value::Null).await?;
    let ids: Vec<_> = cards.as_array().into_iter().flatten().collect();
    let ids: Vec<_> = ids.iter().filter_map(|card| card["id"].as_str()).collect();
    found.retain(|one| is_wanted(done.get(&one.url), &ids, may_ask));
    let http = Http::new(DOWNLOAD_LIMIT, LARGEST_DEMO);
    let (mut loaded, mut failed) = (0, 0);
    for one in found.iter().take(AT_ONCE) {
        let draft = read_one(&client, &http, one).await;
        if !Arc::ptr_eq(&client, &shell.client()?) {
            return Err(ClientError::new("signed_out", "Du hast dich abgemeldet."));
        }
        match draft {
            Ok(draft) => {
                let card = client.call("save_match", json!({ "match": draft })).await?;
                loaded += 1;
                let id = card["id"].as_str().unwrap_or_default();
                done.insert(one.url.clone(), id.to_owned());
                if let Err(error) = fs::write(&file, json!(done).to_string()) {
                    eprintln!("the loaded matches are not remembered: {error}");
                }
            }
            Err(error) => {
                eprintln!("a match of Steam is not loaded: {}", error.code);
                failed += 1;
            }
        }
    }
    Ok(json!({ "found": total, "loaded": loaded, "failed": failed }))
}

fn is_wanted(loaded: Option<&String>, ids: &[&str], may_ask: bool) -> bool {
    loaded.is_none_or(|id| may_ask && !ids.contains(&&**id))
}

async fn read_one(client: &Client, http: &Http, one: &SteamMatch) -> Result<Value, ClientError> {
    let failed = |_| ClientError::new("demo_download", "Die Demo ließ sich nicht laden.");
    let packed = http.get(&one.url, &[]).await.map_err(failed)?.body;
    let demo = in_background(move || skinwatch_demo::unpack(packed)).await?;
    let link = client.call("viewer_link", Value::Null).await;
    let walls = match skinwatch_demo::map_of(&demo).zip(link.ok()) {
        Some((map, link)) => walls(&link, http, &map).await,
        None => None,
    };
    let read = in_background(move || skinwatch_demo::read(&demo, walls.as_deref())).await?;
    Ok(json!({
        "report": read.report,
        "replay": STANDARD.encode(&read.replay),
        "playedAt": played_at(&one.played),
        "reference": false,
        "title": null,
    }))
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

async fn walls(link: &Value, http: &Http, map: &str) -> Option<Vec<u8>> {
    let page = Url::parse(link["url"].as_str()?).ok()?;
    let file = page.join(&format!("maps/{map}.mesh")).ok()?;
    Some(http.get(file.as_str(), &[]).await.ok()?.body)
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
    fn the_time_of_steam_is_read() {
        assert_eq!(played_at("2026-01-02 03:04:05"), 1_767_323_045_000);
    }
}
