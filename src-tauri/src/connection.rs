use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;
use std::{fs, io};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use skinwatch_client::{Client, ClientError, Connection};
use skinwatch_core::types::{NewWatchEntry, WatchEntry};
use skinwatch_engine::{Engine, EngineConfig, EngineError, Secrets};
use tauri::{AppHandle, Manager};
use tokio::sync::MutexGuard;
use tokio::sync::mpsc::unbounded_channel;
use tokio::time::{sleep, timeout};
use url::Url;

use crate::Shell;
use crate::secrets::Keychain;
use crate::service::{Service, failure, status};

const FILE: &str = "connection.json";
const RESTARTED: &str = "restarted";
const TOKEN: &str = "server-token";
const NO_TOKEN: &str = "missing";
const COPY_LIMIT: Duration = Duration::from_secs(20);
const LOGOUT_LIMIT: Duration = Duration::from_secs(5);
const ANSWER_REACHES_THE_PAGE: Duration = Duration::from_millis(300);

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Stored {
    server: Url,
    copy: Option<Lists>,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
struct Lists {
    begun: bool,
    entries: Vec<WatchEntry>,
    steam_id: Option<String>,
}

impl Stored {
    fn next_entry(&mut self) -> Option<WatchEntry> {
        let entries = &mut self.copy.as_mut()?.entries;
        (!entries.is_empty()).then(|| entries.remove(0))
    }

    fn load(dir: &Path) -> Option<Self> {
        serde_json::from_slice(&fs::read(dir.join(FILE)).ok()?).ok()
    }

    fn save(&self, dir: &Path) -> Result<(), ClientError> {
        let file = dir.join(FILE);
        let temporary = file.with_extension("tmp");
        serde_json::to_vec(self)
            .map_err(io::Error::from)
            .and_then(|bytes| fs::write(&temporary, bytes))
            .and_then(|()| fs::rename(&temporary, &file))
            .map_err(|_| not_stored())
    }
}

fn not_stored() -> ClientError {
    ClientError::new(
        "storage",
        "Die Verbindung konnte nicht gespeichert werden. Ist noch Platz auf der Festplatte?",
    )
}

pub fn restore(dir: &Path, keychain: Keychain) -> Result<Option<Client>, EngineError> {
    let Some(stored) = Stored::load(dir) else {
        return Ok(None);
    };
    let token = keychain.get(TOKEN)?.unwrap_or_else(|| NO_TOKEN.into());
    Ok(Client::new(Connection {
        server: stored.server,
        token,
    })
    .ok())
}

pub fn was_restarted(dir: &Path) -> bool {
    fs::remove_file(dir.join(RESTARTED)).is_ok()
}

async fn change(shell: &Shell) -> Result<MutexGuard<'_, ()>, ClientError> {
    let changing = shell.changing.lock().await;
    if shell.leaving.load(Ordering::Relaxed) {
        return Err(ClientError::new("busy", "Skinwatch startet gerade neu."));
    }
    Ok(changing)
}

fn restart(app: &AppHandle, shell: &Shell) {
    let _ = fs::write(shell.data_dir.join(RESTARTED), "");
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        sleep(ANSWER_REACHES_THE_PAGE).await;
        app.request_restart();
    });
}

pub async fn open(app: &AppHandle, link: &str, device_name: &str) -> Result<Value, ClientError> {
    let shell = app.state::<Shell>();
    let _changing = change(&shell).await?;
    let lists = local_lists(&shell).await?;
    let connection = skinwatch_client::pair(link, device_name).await?;
    let client = Client::new(connection.clone())?;
    if let Err(error) = remember(&shell, connection, lists) {
        let _ = timeout(LOGOUT_LIMIT, client.logout()).await;
        return Err(error);
    }
    shell.leaving.store(true, Ordering::Relaxed);
    if let Service::Remote { client: old, .. } = &shell.service {
        let _ = timeout(LOGOUT_LIMIT, old.logout()).await;
    }
    if let Ok(Err(error)) = timeout(COPY_LIMIT, copy_lists(&shell.data_dir, &client)).await {
        eprintln!("the lists are copied later: {}", error.code);
    }
    restart(app, &shell);
    Ok(status("remote", client.server().host_str(), true))
}

pub async fn close(app: &AppHandle) -> Result<Value, ClientError> {
    let shell = app.state::<Shell>();
    let Service::Remote { client, .. } = &shell.service else {
        return Ok(shell.service.status());
    };
    let _changing = change(&shell).await?;
    shell.keychain.delete(TOKEN).map_err(failure)?;
    match fs::remove_file(shell.data_dir.join(FILE)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(not_stored()),
        _ => {}
    }
    shell.leaving.store(true, Ordering::Relaxed);
    let _ = timeout(LOGOUT_LIMIT, client.logout()).await;
    restart(app, &shell);
    Ok(status("local", None, true))
}

async fn local_lists(shell: &Shell) -> Result<Option<Lists>, ClientError> {
    let engine = match &shell.service {
        Service::Local { engine, .. } => Arc::clone(engine),
        Service::Remote { .. } => Engine::open(
            EngineConfig::new(shell.data_dir.clone()),
            Arc::new(shell.keychain),
            unbounded_channel().0,
        )
        .map_err(failure)?,
    };
    let account = engine.get_state().await.map_err(failure)?.account;
    let lists = Lists {
        begun: false,
        entries: engine.list_entries().await.map_err(failure)?,
        steam_id: account.map(|account| account.steam_id),
    };
    Ok(Some(lists).filter(|lists| !lists.entries.is_empty() || lists.steam_id.is_some()))
}

fn remember(
    shell: &Shell,
    connection: Connection,
    lists: Option<Lists>,
) -> Result<(), ClientError> {
    let unfinished = Stored::load(&shell.data_dir)
        .filter(|stored| stored.server == connection.server)
        .and_then(|stored| stored.copy);
    shell
        .keychain
        .set(TOKEN, &connection.token)
        .map_err(failure)?;
    let stored = Stored {
        server: connection.server,
        copy: unfinished.or(lists),
    };
    stored.save(&shell.data_dir)
}

async fn ask<T: DeserializeOwned>(
    client: &Client,
    command: &str,
    args: Value,
) -> Result<T, ClientError> {
    serde_json::from_value(client.call(command, args).await?).map_err(|_| {
        ClientError::new(
            "unexpected_answer",
            "Der Server antwortet anders als erwartet.",
        )
    })
}

pub async fn copy_lists(dir: &Path, client: &Client) -> Result<(), ClientError> {
    let Some(mut stored) = Stored::load(dir) else {
        return Ok(());
    };
    let Some(lists) = &mut stored.copy else {
        return Ok(());
    };
    let there: Vec<WatchEntry> = ask(client, "list_entries", json!({})).await?;
    if !lists.begun && !there.is_empty() {
        stored.copy = None;
        return stored.save(dir);
    }
    lists.begun = true;
    let steam_id = lists.steam_id.clone();
    stored.save(dir)?;

    let mut state = client.call("get_state", json!({})).await?;
    if state["settings"]["onboardingDone"] == json!(false) {
        state["settings"]["onboardingDone"] = json!(true);
        let settings = json!({ "settings": state["settings"].take() });
        client.call("update_settings", settings).await?;
    }
    while let Some(entry) = stored.next_entry() {
        copy_entry(client, &there, entry).await?;
        stored.save(dir)?;
    }
    if let Some(input) = steam_id.filter(|_| state["account"].is_null()) {
        match client
            .call("steam_set_profile", json!({ "input": input }))
            .await
        {
            Err(error) if error.code != "profile_not_found" => return Err(error),
            _ => {}
        }
    }
    stored.copy = None;
    stored.save(dir)
}

async fn copy_entry(
    client: &Client,
    there: &[WatchEntry],
    entry: WatchEntry,
) -> Result<(), ClientError> {
    let known = there
        .iter()
        .find(|known| known.side == entry.side && known.item.name == entry.item.name);
    let stored = match known {
        Some(known) => known.clone(),
        None => {
            let new = NewWatchEntry {
                side: entry.side,
                name: entry.item.name.clone(),
                quantity: entry.quantity,
                target_cents: entry.target_cents,
            };
            let added = ask(client, "add_entry", json!({ "entry": new })).await;
            if added.as_ref().is_err_and(|error| error.code == "not_found")
                && knows_skins(client).await?
            {
                return Ok(());
            }
            added?
        }
    };
    let wanted = WatchEntry {
        id: stored.id,
        item: stored.item.clone(),
        created_at: stored.created_at,
        ..entry
    };
    if wanted != stored {
        client
            .call("update_entry", json!({ "entry": wanted }))
            .await?;
    }
    Ok(())
}

async fn knows_skins(client: &Client) -> Result<bool, ClientError> {
    let args = json!({ "query": "AK-47", "limit": 1 });
    let found: Vec<Value> = ask(client, "search_items", args).await?;
    Ok(!found.is_empty())
}

#[cfg(test)]
mod tests {
    use std::net::{Ipv4Addr, SocketAddr};
    use std::sync::{Mutex, MutexGuard as Guard};

    use futures::future::{BoxFuture, FutureExt};
    use skinwatch_core::types::{CatalogItem, Side};
    use skinwatch_server::{Backend, Server, ServerConfig};
    use tempfile::TempDir;
    use tokio::sync::broadcast;

    use super::*;

    #[derive(Default)]
    struct Lists {
        entries: Vec<WatchEntry>,
        steam_id: Option<String>,
        onboarding_done: bool,
        knows_nothing: bool,
        calls_until_failure: Option<usize>,
        log: Vec<String>,
    }

    #[derive(Clone, Default)]
    struct Fake(Arc<Mutex<Lists>>);

    impl Fake {
        fn lists(&self) -> Guard<'_, Lists> {
            self.0.lock().unwrap()
        }

        fn answer(&self, command: &str, mut args: Value) -> Result<Value, EngineError> {
            let mut lists = self.lists();
            lists.log.push(command.into());
            let fails_afterwards = match &mut lists.calls_until_failure {
                Some(0) => return Err(EngineError::new("internal", "Kaputt.")),
                Some(calls) => {
                    *calls -= 1;
                    *calls == 0
                }
                None => false,
            };
            let answer = match command {
                "list_entries" => json!(lists.entries),
                "get_state" => json!({
                    "account": lists.steam_id.as_ref().map(|id| json!({ "steamId": id })),
                    "settings": { "onboardingDone": lists.onboarding_done, "refreshMinutes": 15 },
                }),
                "update_settings" => {
                    assert_eq!(args["settings"]["refreshMinutes"], 15);
                    lists.onboarding_done = args["settings"]["onboardingDone"] == true;
                    Value::Null
                }
                "search_items" if lists.knows_nothing => json!([]),
                "search_items" => json!([item("AK-47")]),
                "steam_set_profile" => {
                    lists.steam_id = args["input"].as_str().map(Into::into);
                    Value::Null
                }
                "add_entry" => {
                    let new: NewWatchEntry = serde_json::from_value(args["entry"].take()).unwrap();
                    if lists.knows_nothing || new.name == "Unbekannt" {
                        return Err(EngineError::new("not_found", "Unbekannt."));
                    }
                    assert!(
                        lists
                            .entries
                            .iter()
                            .all(|entry| entry.item.name != new.name)
                    );
                    let entry = WatchEntry {
                        id: 100 + i64::try_from(lists.entries.len()).unwrap(),
                        quantity: new.quantity,
                        target_cents: new.target_cents,
                        ..entry(&new.name)
                    };
                    lists.entries.push(entry.clone());
                    json!(entry)
                }
                "update_entry" => {
                    let new: WatchEntry = serde_json::from_value(args["entry"].take()).unwrap();
                    let known = lists.entries.iter_mut().find(|entry| entry.id == new.id);
                    *known.unwrap() = new;
                    Value::Null
                }
                _ => return Err(EngineError::new("unsupported", "")),
            };
            if fails_afterwards {
                return Err(EngineError::new("internal", "Die Antwort geht verloren."));
            }
            Ok(answer)
        }
    }

    impl Backend for Fake {
        fn dispatch(
            &self,
            command: String,
            args: Value,
        ) -> BoxFuture<'static, Result<Value, EngineError>> {
            let fake = self.clone();
            async move { fake.answer(&command, args) }.boxed()
        }
    }

    fn item(name: &str) -> CatalogItem {
        serde_json::from_value(json!({ "name": name })).unwrap()
    }

    fn entry(name: &str) -> WatchEntry {
        WatchEntry {
            id: 0,
            side: Side::Sell,
            item: item(name),
            quantity: 1,
            target_cents: None,
            alert_enabled: true,
            in_plan: true,
            created_at: 0,
        }
    }

    fn local() -> Vec<WatchEntry> {
        vec![
            entry("A"),
            WatchEntry {
                id: 1,
                quantity: 3,
                target_cents: Some(1_250),
                alert_enabled: false,
                in_plan: false,
                ..entry("B")
            },
            WatchEntry {
                id: 2,
                quantity: 2,
                in_plan: false,
                ..entry("C")
            },
        ]
    }

    fn fields(entries: &[WatchEntry]) -> Vec<(String, u32, Option<i64>, bool, bool)> {
        entries
            .iter()
            .map(|entry| {
                (
                    entry.item.name.clone(),
                    entry.quantity,
                    entry.target_cents,
                    entry.alert_enabled,
                    entry.in_plan,
                )
            })
            .collect()
    }

    struct Setup {
        dir: TempDir,
        fake: Fake,
        client: Client,
        _server: Server,
    }

    async fn setup(entries: Vec<WatchEntry>) -> Setup {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake::default();
        let config = ServerConfig {
            bind: SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
            data_dir: dir.path().join("server"),
            public_url: None,
            assets: Arc::new(|_| None),
        };
        let server = Server::start(config, fake.clone(), broadcast::Sender::new(1))
            .await
            .unwrap();
        let link = server.create_pairing().unwrap().url;
        let connection = skinwatch_client::pair(&link, "Test").await.unwrap();
        let stored = Stored {
            server: connection.server.clone(),
            copy: Some(super::Lists {
                begun: false,
                entries,
                steam_id: Some("76561198000000000".into()),
            }),
        };
        stored.save(dir.path()).unwrap();
        Setup {
            client: Client::new(connection).unwrap(),
            dir,
            fake,
            _server: server,
        }
    }

    impl Setup {
        async fn copy(&self) -> Result<(), ClientError> {
            copy_lists(self.dir.path(), &self.client).await
        }

        fn is_finished(&self) -> bool {
            Stored::load(self.dir.path()).unwrap().copy.is_none()
        }
    }

    #[tokio::test]
    async fn all_fields_the_profile_and_the_finished_onboarding_are_copied_once() {
        let setup = setup(local()).await;
        setup.copy().await.unwrap();
        assert!(setup.is_finished());
        {
            let lists = setup.fake.lists();
            assert_eq!(fields(&lists.entries), fields(&local()));
            assert_eq!(lists.steam_id.as_deref(), Some("76561198000000000"));
            assert!(lists.onboarding_done);
        }
        let calls = setup.fake.lists().log.len();
        setup.copy().await.unwrap();
        assert_eq!(setup.fake.lists().log.len(), calls);
    }

    #[tokio::test]
    async fn a_failure_at_any_moment_neither_loses_nor_doubles_anything() {
        for working_calls in 0..10 {
            let setup = setup(local()).await;
            setup.fake.lists().calls_until_failure = Some(working_calls);
            assert_eq!(setup.copy().await.unwrap_err().code, "internal");
            assert!(!setup.is_finished());
            setup.fake.lists().calls_until_failure = None;
            setup.copy().await.unwrap();
            assert!(setup.is_finished());
            let lists = setup.fake.lists();
            assert_eq!(
                fields(&lists.entries),
                fields(&local()),
                "{working_calls}: {:?}",
                lists.log
            );
            assert!(lists.steam_id.is_some() && lists.onboarding_done);
        }
    }

    #[tokio::test]
    async fn lists_on_the_server_stay_as_they_are() {
        let setup = setup(local()).await;
        setup.fake.lists().entries = vec![entry("Z")];
        setup.copy().await.unwrap();
        assert!(setup.is_finished());
        let lists = setup.fake.lists();
        assert_eq!(fields(&lists.entries), fields(&[entry("Z")]));
        assert_eq!(lists.log, ["list_entries"]);
    }

    #[tokio::test]
    async fn a_new_server_gets_the_lists_as_soon_as_it_knows_skins() {
        let mut entries = local();
        entries.insert(0, entry("Unbekannt"));
        let setup = setup(entries).await;
        setup.fake.lists().knows_nothing = true;
        assert_eq!(setup.copy().await.unwrap_err().code, "not_found");
        setup.fake.lists().knows_nothing = false;
        setup.copy().await.unwrap();
        assert!(setup.is_finished());
        assert_eq!(fields(&setup.fake.lists().entries), fields(&local()));
    }

    #[test]
    fn a_broken_file_is_no_connection_and_the_restart_mark_works_once() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Stored::load(dir.path()), None);
        fs::write(dir.path().join(FILE), "{").unwrap();
        assert_eq!(Stored::load(dir.path()), None);
        fs::write(dir.path().join(RESTARTED), "").unwrap();
        assert!(was_restarted(dir.path()));
        assert!(!was_restarted(dir.path()));
    }
}
