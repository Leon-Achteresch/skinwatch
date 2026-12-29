use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use serde_json::{Map, Value, json};
use skinwatch_client::ClientError;
use tauri::webview::{NewWindowResponse, WebviewWindowBuilder};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, async_runtime};
use tokio::sync::{Mutex, oneshot};
use tokio::time::{Instant, sleep, timeout};
use url::Url;

use crate::session::Shell;
use crate::steam_matches::LOOKED;
use crate::windows;

const PROFILE: [u8; 16] = *b"skinwatch-steam1";
const MARKER: &str = "steam-window";
const STEAM: &str = "https://steamcommunity.com";
const PROTECTED: &str = "/730/16";
const RENEW_LOGIN: &str = "https://login.steampowered.com/jwt/refresh?redir=https%3A%2F%2Fsteamcommunity.com%2Fmy%2Fprofile";
const LOOK_EVERY: Duration = Duration::from_millis(400);
const PAGE_LIMIT: Duration = Duration::from_secs(25);
const LOGIN_LIMIT: Duration = Duration::from_secs(10 * 60);
const REPLY_LIMIT: Duration = Duration::from_secs(5);
const PAGE_PAUSE: Duration = Duration::from_secs(20);
const MAX_PAGES: usize = 10;
const REMOVE_TRIES: usize = 10;
const WHOLE_TEXT: &str = "text";
const ONLY_STEAM_ID: &str = "JSON.parse(text).steamid";
const MATCH_TABS: [&str; 5] = [
    "premier",
    "competitive",
    "competitivepermap",
    "wingman",
    "scrimmage",
];
const MATCH_ROWS: &str = r#"JSON.stringify(await (async () => {
    const token = text.match(/g_sGcContinueToken = '(\d+)'/)?.[1]
    const session = text.match(/g_sessionID = "([0-9a-f]{24})"/)?.[1]
    const parts = [text]
    let next = token
    for (let page = 0; page < 3 && next && session; page++) {
      const more = await fetch(answer.url + '&ajax=1&continue_token=' + next + '&sessionid=' + session)
        .then((answer) => answer.json())
        .catch(() => null)
      if (!more?.success || !more.html) break
      parts.push('<table>' + more.html + '</table>')
      next = more.continue_token
    }
    return parts.flatMap((part) => {
      const page = new DOMParser().parseFromString(part, 'text/html')
      return [...page.querySelectorAll('.csgo_scoreboard_inner_left')].flatMap((match) => {
        const url = match.querySelector('a[href*=".dem.bz2"]')?.getAttribute('href')
        const played = match.textContent.match(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/)?.[0]
        return url ? [{ url, played: played ?? '' }] : []
      })
    })
  })())"#;
const WHERE: &str = "document.readyState === 'complete' ? location.origin + location.pathname : ''";

#[derive(Default)]
pub struct SteamWindow(Mutex<()>);

#[derive(serde::Deserialize)]
pub struct SteamMatch {
    pub url: String,
    pub played: String,
}

struct Export {
    json: String,
    complete: bool,
}

fn steam() -> Url {
    let test = if cfg!(debug_assertions) {
        std::env::var("SKINWATCH_STEAM_URL").ok()
    } else {
        None
    };
    let address = test.as_deref().unwrap_or(STEAM);
    Url::parse(address).expect("the address of Steam is valid")
}

fn marker(app: &AppHandle) -> PathBuf {
    app.state::<Shell>().data_dir.join(MARKER)
}

fn cancelled() -> ClientError {
    ClientError::new("login_cancelled", "Die Anmeldung wurde abgebrochen.")
}

fn silent() -> ClientError {
    ClientError::new("steam_unavailable", "Steam antwortet nicht.")
}

pub fn knows_login(app: &AppHandle) -> bool {
    marker(app).exists()
}

async fn visit<T>(
    app: &AppHandle,
    may_ask: bool,
    read: impl AsyncFnOnce(&WebviewWindow, &Url) -> Result<T, ClientError>,
) -> Result<T, ClientError> {
    let state = app.state::<SteamWindow>();
    let Ok(_only) = state.0.try_lock() else {
        if let Some(window) = app.get_webview_window(windows::STEAM).filter(|_| may_ask) {
            let _ = window.set_focus();
        }
        return Err(ClientError::new(
            "busy",
            "Skinwatch lädt gerade schon etwas von Steam.",
        ));
    };
    let client = app.state::<Shell>().client()?;
    let page = client.call("inventory_page_url", Value::Null).await?;
    let page = page.as_str().and_then(|page| Url::parse(page).ok());
    let page = page.ok_or_else(silent)?;
    let failed = |_| {
        ClientError::new(
            "storage",
            "Die Anmeldung konnte nicht gespeichert werden. Ist noch Platz auf der Festplatte?",
        )
    };
    fs::write(marker(app), "").map_err(failed)?;
    let is_test = steam().as_str().trim_end_matches('/') != STEAM;
    let start = if is_test { "/my/profile" } else { RENEW_LOGIN };
    let window = open(app, start)
        .map_err(|_| ClientError::new("window", "Das Steam-Fenster ließ sich nicht öffnen."))?;
    let result = match sign_in(app, &window, may_ask).await {
        Ok(()) => read(&window, &page).await,
        Err(error) => Err(error),
    };
    let _ = window.destroy();
    if let Err(error) = &result {
        let is_over = may_ask && ["login_cancelled", "signed_out"].contains(&&*error.code);
        if is_over || error.code == "other_account" {
            remove_login(app).await;
        }
    }
    result
}

pub async fn load(app: &AppHandle, may_ask: bool) -> Result<Value, ClientError> {
    let export = visit(app, may_ask, async |window, page| {
        read(app, window, page).await
    })
    .await?;
    let args = json!({ "json": export.json, "complete": export.complete });
    let client = app.state::<Shell>().client()?;
    let inventory = client.call("import_inventory", args).await?;
    if may_ask && !export.complete {
        return Err(ClientError::new(
            "incomplete",
            "Steam hat nicht alle gesperrten Skins geliefert. Versuch es in ein paar Minuten noch einmal.",
        ));
    }
    Ok(inventory)
}

pub async fn match_pages(app: &AppHandle, may_ask: bool) -> Result<Vec<SteamMatch>, ClientError> {
    visit(app, may_ask, async |window, page| {
        let steam_id = owner(app, window, page).await?;
        let mut found = Vec::new();
        let mut missing = 0;
        for tab in MATCH_TABS {
            let path = format!("/profiles/{steam_id}/gcpd/730?tab=matchhistory{tab}&l=english");
            let text = match fetch(app, window, &path, MATCH_ROWS).await {
                Ok(text) => text,
                Err(error) if error.code == "steam_unavailable" => {
                    eprintln!("Steam does not show the matches of {tab}");
                    missing += 1;
                    continue;
                }
                Err(error) if error.code == "rate_limited" && !found.is_empty() => break,
                Err(error) => return Err(error),
            };
            found.extend(serde_json::from_str::<Vec<SteamMatch>>(&text).map_err(|_| silent())?);
        }
        if missing == MATCH_TABS.len() {
            return Err(silent());
        }
        Ok(found)
    })
    .await
}

pub async fn forget(app: &AppHandle) -> bool {
    if let Some(window) = app.get_webview_window(windows::STEAM) {
        let _ = window.destroy();
    }
    let state = app.state::<SteamWindow>();
    let _only = state.0.lock().await;
    !knows_login(app) || remove_login(app).await
}

pub fn forget_soon(app: &AppHandle) {
    if knows_login(app) {
        let app = app.clone();
        async_runtime::spawn(async move { forget(&app).await });
    }
}

async fn remove_login(app: &AppHandle) -> bool {
    let mut is_empty = false;
    for _ in 0..REMOVE_TRIES {
        is_empty = is_empty || sign_out(app).await;
        if is_empty && delete_data(app).await {
            let _ = fs::remove_file(app.state::<Shell>().data_dir.join(LOOKED));
            return fs::remove_file(marker(app)).is_ok();
        }
        sleep(LOOK_EVERY).await;
    }
    eprintln!("the Steam login could not be removed");
    false
}

async fn sign_out(app: &AppHandle) -> bool {
    let Ok(window) = open(app, "about:blank") else {
        return false;
    };
    let mut is_empty = false;
    for _ in 0..REMOVE_TRIES {
        let _ = window.clear_all_browsing_data();
        sleep(LOOK_EVERY).await;
        is_empty = window.cookies().is_ok_and(|cookies| cookies.is_empty());
        if is_empty {
            break;
        }
    }
    let _ = window.destroy();
    is_empty
}

#[cfg(any(target_os = "macos", windows))]
async fn delete_data(app: &AppHandle) -> bool {
    app.remove_profile(PROFILE).await.is_ok()
}

#[cfg(not(any(target_os = "macos", windows)))]
async fn delete_data(app: &AppHandle) -> bool {
    let folder = data_folder(app);
    !folder.exists() || fs::remove_dir_all(folder).is_ok()
}

#[cfg(not(any(target_os = "macos", windows)))]
fn data_folder(app: &AppHandle) -> PathBuf {
    app.state::<Shell>().data_dir.join("steam-window-data")
}

fn open(app: &AppHandle, start: &str) -> Result<WebviewWindow, Box<dyn std::error::Error>> {
    let start = steam().join(start)?;
    let window = WebviewWindowBuilder::new(app, windows::STEAM, WebviewUrl::External(start))
        .title("Bei Steam anmelden (steamcommunity.com)")
        .inner_size(960.0, 760.0)
        .center()
        .visible(false)
        .on_navigation(|url| belongs_to_steam(url, &steam()))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false);
    #[cfg(any(target_os = "macos", windows))]
    let window = window.profile_identifier(PROFILE);
    #[cfg(not(any(target_os = "macos", windows)))]
    let window = window.data_directory(data_folder(app));
    Ok(window.build()?)
}

fn belongs_to_steam(url: &Url, steam: &Url) -> bool {
    if url.scheme() == "about" || url.origin() == steam.origin() {
        return true;
    }
    let host = url.host_str().unwrap_or_default();
    let is_captcha = ["www.google.com", "www.recaptcha.net", "recaptcha.net"].contains(&host)
        && url.path().starts_with("/recaptcha/");
    let is_steam = ["steamcommunity.com", "steampowered.com"]
        .iter()
        .any(|known| host == *known || host.ends_with(&format!(".{known}")));
    url.scheme() == "https" && (is_steam || is_captcha)
}

async fn read(app: &AppHandle, window: &WebviewWindow, page: &Url) -> Result<Export, ClientError> {
    let steam_id = owner(app, window, page).await?;
    let query = page.query().unwrap_or_default();
    let open = format!("{}?{query}", page.path());
    let locked = format!("/inventory/{steam_id}{PROTECTED}?{query}");
    let mut json = fetch_all(app, window, &open).await?;
    let locked = fetch_all(app, window, &locked).await;
    let complete = locked.is_ok();
    json.push('\n');
    json.push_str(&locked.unwrap_or_default());
    Ok(Export { json, complete })
}

async fn owner(app: &AppHandle, window: &WebviewWindow, page: &Url) -> Result<String, ClientError> {
    let steam_id = fetch(app, window, "/chat/clientjstoken", ONLY_STEAM_ID).await?;
    let is_owner = page
        .path_segments()
        .is_some_and(|mut parts| parts.any(|part| !part.is_empty() && part == steam_id));
    if steam_id.is_empty() {
        return Err(ClientError::new(
            "signed_out",
            "Die Steam-Anmeldung hat nicht geklappt. Versuch es noch einmal.",
        ));
    }
    if !is_owner {
        return Err(ClientError::new(
            "other_account",
            "Das ist ein anderes Steam-Konto als das verbundene. Melde dich mit dem richtigen an.",
        ));
    }
    Ok(steam_id)
}

async fn sign_in(
    app: &AppHandle,
    window: &WebviewWindow,
    may_ask: bool,
) -> Result<(), ClientError> {
    let mut end = Instant::now() + PAGE_LIMIT;
    let mut asked = false;
    while Instant::now() < end {
        sleep(LOOK_EVERY).await;
        if app.get_webview_window(windows::STEAM).is_none() {
            return Err(cancelled());
        }
        let place = ask(window, WHERE).await;
        match is_signed_in(place.as_str().unwrap_or_default(), &steam()) {
            Some(true) => {
                if asked {
                    let _ = window.hide();
                    windows::show_main(app);
                }
                return Ok(());
            }
            Some(false) if !may_ask => {
                return Err(ClientError::new(
                    "signed_out",
                    "Die Steam-Anmeldung ist abgelaufen.",
                ));
            }
            Some(false) if !asked => {
                asked = true;
                end = Instant::now() + LOGIN_LIMIT;
                let _ = window.show();
                let _ = window.set_focus();
            }
            _ => {}
        }
    }
    Err(if asked { cancelled() } else { silent() })
}

fn is_signed_in(place: &str, steam: &Url) -> Option<bool> {
    let place = Url::parse(place).ok()?;
    if place.origin() != steam.origin() {
        return None;
    }
    match place.path_segments()?.next()? {
        "login" => Some(false),
        "id" | "profiles" => Some(true),
        _ => None,
    }
}

async fn ask(window: &WebviewWindow, script: &str) -> Value {
    let (sender, answer) = oneshot::channel();
    let sender = std::sync::Mutex::new(Some(sender));
    let asked = window.eval_with_callback(script, move |answer| {
        let sender = sender.lock().ok().and_then(|mut sender| sender.take());
        if let Some(sender) = sender {
            let _ = sender.send(answer);
        }
    });
    if asked.is_err() {
        return Value::Null;
    }
    match timeout(REPLY_LIMIT, answer).await {
        Ok(Ok(answer)) => serde_json::from_str(&answer).unwrap_or_default(),
        _ => Value::Null,
    }
}

async fn fetch(
    app: &AppHandle,
    window: &WebviewWindow,
    path: &str,
    wanted: &str,
) -> Result<String, ClientError> {
    let id = skinwatch_core::now_ms();
    let path = json!(path);
    let script = format!(
        "window.skinwatchAnswers = {{}};
        fetch({path}, {{ credentials: 'same-origin' }})
          .then(async (answer) => {{
            const text = await answer.text()
            return {{ status: answer.status, text: answer.ok ? {wanted} : '' }}
          }})
          .catch(() => ({{ status: 0, text: '' }}))
          .then((answer) => {{ window.skinwatchAnswers[{id}] = answer }});
        true"
    );
    ask(window, &script).await;
    let answer = format!("window.skinwatchAnswers?.[{id}] ?? null");
    let end = Instant::now() + PAGE_LIMIT;
    while Instant::now() < end {
        sleep(LOOK_EVERY).await;
        if app.get_webview_window(windows::STEAM).is_none() {
            return Err(cancelled());
        }
        let answer = ask(window, &answer).await;
        match (answer["status"].as_u64(), answer["text"].as_str()) {
            (Some(200), Some(text)) => return Ok(text.to_owned()),
            (Some(429), _) => {
                return Err(ClientError::new(
                    "rate_limited",
                    "Steam nimmt gerade keine Anfragen an.",
                ));
            }
            (Some(_), _) => return Err(silent()),
            (None, _) => {}
        }
    }
    Err(silent())
}

async fn fetch_all(
    app: &AppHandle,
    window: &WebviewWindow,
    first: &str,
) -> Result<String, ClientError> {
    let mut pages = Vec::new();
    let mut path = first.to_owned();
    for _ in 0..MAX_PAGES {
        let text = fetch(app, window, &path, WHOLE_TEXT).await?;
        if text.trim() == "null" && first.contains(PROTECTED) {
            return Ok(String::new());
        }
        let next = next_page(&text).ok_or_else(silent)?;
        pages.push(text);
        let Some(cursor) = next else {
            return Ok(pages.join("\n"));
        };
        path = format!("{first}&start_assetid={cursor}");
        sleep(PAGE_PAUSE).await;
    }
    Err(silent())
}

fn next_page(text: &str) -> Option<Option<u64>> {
    let page: Map<String, Value> = serde_json::from_str(text).ok()?;
    let number = |name: &str| match page.get(name)? {
        Value::Bool(flag) => Some(u64::from(*flag)),
        Value::String(text) => text.parse().ok(),
        other => other.as_u64(),
    };
    if number("success") != Some(1) {
        return None;
    }
    if number("more_items") == Some(1) {
        return number("last_assetid").map(Some);
    }
    Some(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn the_window_stays_on_the_pages_of_steam() {
        for (address, allowed) in [
            ("https://steamcommunity.com/login/home/", true),
            ("https://login.steampowered.com/jwt/refresh", true),
            ("https://www.google.com/recaptcha/api2/anchor", true),
            ("about:blank", true),
            ("https://www.google.com/search", false),
            ("http://steamcommunity.com/", false),
            ("https://steamcommunity.com.example.org/", false),
            ("https://notsteamcommunity.com/", false),
            ("steam://run/730", false),
            ("http://127.0.0.1:1/", false),
        ] {
            assert_eq!(
                belongs_to_steam(&url(address), &url(STEAM)),
                allowed,
                "{address}"
            );
        }
    }

    #[test]
    fn the_address_says_whether_somebody_is_signed_in() {
        for (place, expected) in [
            ("https://steamcommunity.com/login/home/", Some(false)),
            ("https://steamcommunity.com/id/jemand", Some(true)),
            ("https://steamcommunity.com/profiles/7656/", Some(true)),
            ("https://steamcommunity.com/market/", None),
            ("https://login.steampowered.com/jwt/refresh", None),
            ("https://example.org/id/jemand", None),
            ("", None),
        ] {
            assert_eq!(is_signed_in(place, &url(STEAM)), expected, "{place}");
        }
    }

    #[test]
    fn a_page_names_the_next_one() {
        for (page, expected) in [
            (r#"{"success":1}"#, Some(None)),
            (
                r#"{"success":1,"more_items":1,"last_assetid":"42"}"#,
                Some(Some(42)),
            ),
            (r#"{"success":true,"more_items":1}"#, None),
            (r#"{"success":0}"#, None),
            ("null", None),
            ("<html>", None),
        ] {
            assert_eq!(next_page(page), expected, "{page}");
        }
    }
}
