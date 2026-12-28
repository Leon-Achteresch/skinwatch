use std::path::Path;
use std::sync::atomic::Ordering;
use std::time::Duration;
use std::{fs, io};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use skinwatch_client::{Client, ClientError, Connection};
use skinwatch_core::types::{Loadout, LoadoutDraft, NewWatchEntry, WatchEntry};
use skinwatch_engine::{Engine, EngineError, Secrets};
use tauri::{AppHandle, Manager};
use tokio::sync::MutexGuard;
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

#[derive(Debug, PartialEq, Deserialize)]
struct Stored {
    server: Url,
    copy: Option<Lists>,
    #[serde(default)]
    copied: Copied,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Copied {
    entries: usize,
    loadouts: usize,
    #[serde(default)]
    missed: usize,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
struct Lists {
    begun: bool,
    #[serde(default)]
    adding: bool,
    entries: Vec<WatchEntry>,
    steam_id: Option<String>,
    #[serde(default)]
    loadouts_begun: bool,
    #[serde(default)]
    loadouts: Vec<LoadoutDraft>,
    #[serde(default)]
    copied: Copied,
}

impl Stored {
    fn load(dir: &Path) -> Option<Self> {
        serde_json::from_slice(&fs::read(dir.join(FILE)).ok()?).ok()
    }
}

fn save(dir: &Path, server: &Url, copy: Option<&Lists>) -> Result<(), ClientError> {
    write(dir, &json!({ "server": server, "copy": copy }))
}

fn finish(dir: &Path, server: &Url, copied: Copied) -> Result<(), ClientError> {
    write(dir, &json!({ "server": server, "copied": copied }))
}

pub async fn take_copied(shell: &Shell) -> Result<Option<Copied>, ClientError> {
    let _changing = shell.changing.lock().await;
    take_copied_from(&shell.data_dir)
}

fn take_copied_from(dir: &Path) -> Result<Option<Copied>, ClientError> {
    match Stored::load(dir) {
        Some(stored) if stored.copied != Copied::default() => {
            save(dir, &stored.server, stored.copy.as_ref())?;
            Ok(Some(stored.copied))
        }
        _ => Ok(None),
    }
}

fn write(dir: &Path, content: &Value) -> Result<(), ClientError> {
    let file = dir.join(FILE);
    let temporary = file.with_extension("tmp");
    let content = content.to_string();
    fs::write(&temporary, content)
        .and_then(|()| fs::rename(&temporary, &file))
        .map_err(|_| not_stored())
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

pub async fn open(
    app: &AppHandle,
    connect: impl Future<Output = Result<Connection, ClientError>>,
) -> Result<Value, ClientError> {
    let shell = app.state::<Shell>();
    let _changing = change(&shell).await?;
    let lists = local_lists(&shell.service).await?;
    let connection = connect.await?;
    let client = Client::new(connection.clone())?;
    if let Err(error) = remember(&shell.data_dir, &shell.keychain, connection, lists) {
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
    match fs::remove_file(shell.data_dir.join(FILE)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(not_stored()),
        _ => {}
    }
    if let Err(error) = shell.keychain.delete(TOKEN) {
        eprintln!("the old token stays in the keychain: {}", error.code);
    }
    shell.leaving.store(true, Ordering::Relaxed);
    let _ = timeout(LOGOUT_LIMIT, client.logout()).await;
    restart(app, &shell);
    Ok(status("local", None, true))
}

async fn local_lists(service: &Service) -> Result<Option<Lists>, ClientError> {
    let Service::Local { engine, .. } = service else {
        return Ok(None);
    };
    let account = engine.get_state().await.map_err(failure)?.account;
    let lists = Lists {
        entries: engine.list_entries().await.map_err(failure)?,
        steam_id: account.map(|account| account.steam_id),
        loadouts: local_loadouts(engine).await,
        ..Lists::default()
    };
    Ok(Some(lists).filter(|lists| {
        !lists.entries.is_empty() || lists.steam_id.is_some() || !lists.loadouts.is_empty()
    }))
}

async fn local_loadouts(engine: &Engine) -> Vec<LoadoutDraft> {
    match engine.list_loadouts().await {
        Ok(loadouts) => loadouts.into_iter().map(draft).collect(),
        Err(error) => {
            eprintln!("the loadouts stay on this computer: {}", error.code);
            Vec::new()
        }
    }
}

fn draft(loadout: Loadout) -> LoadoutDraft {
    LoadoutDraft {
        id: None,
        name: loadout.name,
        budget_cents: loadout.budget_cents,
        slots: loadout.slots,
    }
}

fn remember(
    dir: &Path,
    secrets: &impl Secrets,
    connection: Connection,
    lists: Option<Lists>,
) -> Result<(), ClientError> {
    let unfinished = Stored::load(dir)
        .filter(|stored| stored.server == connection.server)
        .and_then(|stored| stored.copy);
    let copy = unfinished.or(lists);
    let old = secrets.get(TOKEN).map_err(failure)?;
    secrets.set(TOKEN, &connection.token).map_err(failure)?;
    save(dir, &connection.server, copy.as_ref()).inspect_err(|_| {
        let restored = match old {
            Some(old) => secrets.set(TOKEN, &old),
            None => secrets.delete(TOKEN),
        };
        if let Err(error) = restored {
            eprintln!("the old token could not be restored: {}", error.code);
        }
    })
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

pub async fn copy_lists(dir: &Path, client: &Client) -> Result<bool, ClientError> {
    let Some(Stored {
        server,
        copy: Some(mut lists),
        ..
    }) = Stored::load(dir)
    else {
        return Ok(false);
    };
    let there: Vec<WatchEntry> = ask(client, "list_entries", json!({})).await?;
    if lists.begun || there.is_empty() {
        lists.begun = true;
        save(dir, &server, Some(&lists))?;
        copy_entries(dir, &server, client, &mut lists, &there).await?;
    }
    copy_loadouts(dir, &server, client, &mut lists).await?;
    finish(dir, &server, lists.copied)?;
    Ok(lists.copied != Copied::default())
}

async fn copy_loadouts(
    dir: &Path,
    server: &Url,
    client: &Client,
    lists: &mut Lists,
) -> Result<(), ClientError> {
    if lists.loadouts.is_empty() {
        return Ok(());
    }
    let there: Vec<Loadout> = match ask(client, "list_loadouts", json!({})).await {
        Err(error) if error.code == "unsupported" => {
            lists.copied.missed += lists.loadouts.len();
            return Ok(());
        }
        there => there?,
    };
    if !lists.loadouts_begun && !there.is_empty() {
        return Ok(());
    }
    lists.loadouts_begun = true;
    save(dir, server, Some(lists))?;
    let there: Vec<_> = there.into_iter().map(draft).collect();
    while let Some(loadout) = lists.loadouts.first() {
        let arrived = there.contains(loadout)
            || match client
                .call("save_loadout", json!({ "loadout": loadout }))
                .await
            {
                Err(error) if error.code == "invalid_input" => false,
                saved => saved.map(|_| true)?,
            };
        lists.copied.loadouts += usize::from(arrived);
        lists.copied.missed += usize::from(!arrived);
        lists.loadouts.remove(0);
        save(dir, server, Some(lists))?;
    }
    Ok(())
}

async fn copy_entries(
    dir: &Path,
    server: &Url,
    client: &Client,
    lists: &mut Lists,
    there: &[WatchEntry],
) -> Result<(), ClientError> {
    let mut state = client.call("get_state", json!({})).await?;
    if state["settings"]["onboardingDone"] == json!(false) {
        state["settings"]["onboardingDone"] = json!(true);
        let settings = json!({ "settings": state["settings"].take() });
        client.call("update_settings", settings).await?;
    }
    while let Some(entry) = lists.entries.first().cloned() {
        let known = there
            .iter()
            .find(|known| known.side == entry.side && known.item.name == entry.item.name);
        match known {
            Some(known) if lists.adding => {
                finish_entry(client, known, &entry).await?;
                lists.copied.entries += 1;
            }
            Some(_) => {}
            None => {
                lists.adding = true;
                save(dir, server, Some(lists))?;
                match add_entry(client, &entry).await {
                    Err(error) if error.code == "not_found" => {
                        if !knows_skins(client).await? {
                            lists.adding = false;
                            save(dir, server, Some(lists))?;
                            return Err(error);
                        }
                        lists.copied.missed += 1;
                    }
                    added => {
                        finish_entry(client, &added?, &entry).await?;
                        lists.copied.entries += 1;
                    }
                }
            }
        }
        lists.adding = false;
        lists.entries.remove(0);
        save(dir, server, Some(lists))?;
    }
    if let Some(input) = &lists.steam_id
        && state["account"].is_null()
    {
        match client
            .call("steam_set_profile", json!({ "input": input }))
            .await
        {
            Err(error) if error.code != "profile_not_found" => return Err(error),
            _ => {}
        }
        lists.steam_id = None;
        save(dir, server, Some(lists))?;
    }
    Ok(())
}

async fn add_entry(client: &Client, entry: &WatchEntry) -> Result<WatchEntry, ClientError> {
    let new = NewWatchEntry {
        side: entry.side,
        name: entry.item.name.clone(),
        quantity: entry.quantity,
        target_cents: entry.target_cents,
    };
    ask(client, "add_entry", json!({ "entry": new })).await
}

async fn finish_entry(
    client: &Client,
    there: &WatchEntry,
    entry: &WatchEntry,
) -> Result<(), ClientError> {
    let as_added = there.quantity == entry.quantity
        && there.target_cents == entry.target_cents
        && there.alert_enabled
        && there.in_plan;
    if !as_added || (entry.alert_enabled && entry.in_plan) {
        return Ok(());
    }
    let wanted = WatchEntry {
        alert_enabled: entry.alert_enabled,
        in_plan: entry.in_plan,
        ..there.clone()
    };
    match client
        .call("update_entry", json!({ "entry": wanted }))
        .await
    {
        Err(error) if error.code != "not_found" => Err(error),
        _ => Ok(()),
    }
}

async fn knows_skins(client: &Client) -> Result<bool, ClientError> {
    let args = json!({ "query": "AK-47", "limit": 1 });
    let found: Vec<Value> = ask(client, "search_items", args).await?;
    Ok(!found.is_empty())
}

#[cfg(test)]
mod tests {
    use std::net::{Ipv4Addr, SocketAddr};
    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex, MutexGuard as Guard};

    use futures::future::{BoxFuture, FutureExt};
    use skinwatch_core::types::{CatalogItem, Side};
    use skinwatch_server::{Backend, Server, ServerConfig};
    use tempfile::TempDir;
    use tokio::sync::broadcast;

    use super::*;

    #[derive(Default)]
    struct Lists {
        entries: Vec<WatchEntry>,
        loadouts: Vec<Loadout>,
        steam_id: Option<String>,
        onboarding_done: bool,
        knows_nothing: bool,
        knows_no_loadouts: bool,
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
                "list_loadouts" if !lists.knows_no_loadouts => json!(lists.loadouts),
                "save_loadout" => {
                    let new: LoadoutDraft = serde_json::from_value(args["loadout"].take()).unwrap();
                    assert_eq!(new.id, None);
                    if new.name.is_empty() {
                        return Err(EngineError::new("invalid_input", "Kein Name."));
                    }
                    let id = 1 + i64::try_from(lists.loadouts.len()).unwrap();
                    lists.loadouts.push(loadout(id, &new.name));
                    json!(lists.loadouts.last())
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

    fn loadout(id: i64, name: &str) -> Loadout {
        let slot = json!({ "team": "ct", "group": "knife", "weapon": null, "skin": "Messer" });
        serde_json::from_value(json!({
            "id": id, "name": name, "budgetCents": 5_000, "slots": [slot], "skins": [],
        }))
        .unwrap()
    }

    fn names(loadouts: &[Loadout]) -> Vec<&str> {
        loadouts.iter().map(|loadout| &*loadout.name).collect()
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
            login: None,
        };
        let server = Server::start(config, fake.clone(), broadcast::Sender::new(1))
            .await
            .unwrap();
        let link = server.create_pairing().unwrap().url;
        let connection = skinwatch_client::pair(&link, "Test").await.unwrap();
        let lists = super::Lists {
            entries,
            steam_id: Some("76561198000000000".into()),
            loadouts: ["Rot", "Blau"].map(|name| draft(loadout(7, name))).into(),
            ..super::Lists::default()
        };
        save(dir.path(), &connection.server, Some(&lists)).unwrap();
        Setup {
            client: Client::new(connection).unwrap(),
            dir,
            fake,
            _server: server,
        }
    }

    impl Setup {
        async fn copy(&self) -> Result<bool, ClientError> {
            copy_lists(self.dir.path(), &self.client).await
        }

        fn is_finished(&self) -> bool {
            Stored::load(self.dir.path()).unwrap().copy.is_none()
        }
    }

    #[tokio::test]
    async fn all_fields_the_profile_and_the_finished_onboarding_are_copied_once() {
        let setup = setup(local()).await;
        assert!(setup.copy().await.unwrap());
        assert!(setup.is_finished());
        {
            let lists = setup.fake.lists();
            assert_eq!(fields(&lists.entries), fields(&local()));
            assert_eq!(names(&lists.loadouts), ["Rot", "Blau"]);
            assert_eq!(lists.steam_id.as_deref(), Some("76561198000000000"));
            assert!(lists.onboarding_done);
        }
        let calls = setup.fake.lists().log.len();
        assert!(!setup.copy().await.unwrap());
        assert_eq!(setup.fake.lists().log.len(), calls);
        let copied = Copied {
            entries: 3,
            loadouts: 2,
            missed: 0,
        };
        assert_eq!(take_copied_from(setup.dir.path()).unwrap(), Some(copied));
        assert_eq!(take_copied_from(setup.dir.path()).unwrap(), None);
        assert!(Stored::load(setup.dir.path()).is_some());
    }

    #[tokio::test]
    async fn a_failure_at_any_moment_neither_loses_nor_doubles_anything() {
        for working_calls in 0..13 {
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
            assert_eq!(names(&lists.loadouts), ["Rot", "Blau"], "{working_calls}");
            assert!(lists.steam_id.is_some() && lists.onboarding_done);
            let copied = take_copied_from(setup.dir.path()).unwrap().unwrap();
            assert_eq!((copied.entries, copied.loadouts), (3, 2), "{working_calls}");
        }
    }

    #[tokio::test]
    async fn a_resumed_copy_never_touches_what_the_phone_changed_since() {
        for working_calls in 4..10 {
            let setup = setup(local()).await;
            setup.fake.lists().calls_until_failure = Some(working_calls);
            setup.copy().await.unwrap_err();
            let changed = {
                let mut lists = setup.fake.lists();
                lists.calls_until_failure = None;
                for entry in &mut lists.entries {
                    entry.quantity = 9;
                    entry.target_cents = Some(7_777);
                }
                fields(&lists.entries)
            };
            assert!(!changed.is_empty());
            setup.copy().await.unwrap();
            assert!(setup.is_finished());
            let lists = setup.fake.lists();
            let mut expected = changed.clone();
            expected.extend_from_slice(&fields(&local())[changed.len()..]);
            assert_eq!(fields(&lists.entries), expected, "{working_calls}");
        }
    }

    #[tokio::test]
    async fn an_entry_the_phone_added_meanwhile_is_not_taken_for_a_copied_one() {
        let setup = setup(local()).await;
        setup.fake.lists().knows_nothing = true;
        setup.copy().await.unwrap_err();
        let from_the_phone = WatchEntry {
            alert_enabled: true,
            in_plan: true,
            ..local()[1].clone()
        };
        {
            let mut lists = setup.fake.lists();
            lists.knows_nothing = false;
            lists.entries = vec![from_the_phone.clone()];
        }
        setup.copy().await.unwrap();
        let lists = setup.fake.lists();
        assert_eq!(
            fields(&lists.entries),
            fields(&[from_the_phone, local()[0].clone(), local()[2].clone()])
        );
    }

    #[derive(Default)]
    struct Memory(Mutex<Option<String>>);

    impl Secrets for Memory {
        fn get(&self, _: &str) -> Result<Option<String>, EngineError> {
            Ok(self.0.lock().unwrap().clone())
        }

        fn set(&self, _: &str, value: &str) -> Result<(), EngineError> {
            *self.0.lock().unwrap() = Some(value.into());
            Ok(())
        }

        fn delete(&self, _: &str) -> Result<(), EngineError> {
            *self.0.lock().unwrap() = None;
            Ok(())
        }
    }

    fn connection(server: &str, token: &str) -> Connection {
        Connection {
            server: Url::parse(server).unwrap(),
            token: token.into(),
        }
    }

    #[test]
    fn a_connection_that_cannot_be_saved_leaves_the_old_one_working() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = Memory::default();
        let blocked = dir.path().join("connection.tmp");
        fs::create_dir(&blocked).unwrap();
        let new = || connection("https://b.example", "new");
        assert!(remember(dir.path(), &secrets, new(), None).is_err());
        assert_eq!(secrets.get(TOKEN).unwrap(), None);

        fs::remove_dir(&blocked).unwrap();
        let old = connection("https://a.example", "old");
        remember(dir.path(), &secrets, old.clone(), None).unwrap();
        fs::create_dir(&blocked).unwrap();
        assert!(remember(dir.path(), &secrets, new(), None).is_err());
        assert_eq!(secrets.get(TOKEN).unwrap(), Some(old.token));
        assert_eq!(Stored::load(dir.path()).unwrap().server, old.server);
    }

    #[tokio::test]
    async fn another_server_gets_no_lists_and_the_same_one_its_unfinished_copy() {
        let service = Service::Remote {
            client: Arc::new(Client::new(connection("https://a.example", "a")).unwrap()),
            online: AtomicBool::new(true),
        };
        assert_eq!(local_lists(&service).await.unwrap(), None);

        let dir = tempfile::tempdir().unwrap();
        let secrets = Memory::default();
        let unfinished = || super::Lists {
            begun: true,
            entries: local(),
            ..super::Lists::default()
        };
        let first = connection("https://a.example", "a");
        remember(dir.path(), &secrets, first, Some(unfinished())).unwrap();
        let again = connection("https://a.example", "b");
        remember(dir.path(), &secrets, again, None).unwrap();
        assert_eq!(Stored::load(dir.path()).unwrap().copy, Some(unfinished()));
        let other = connection("https://b.example", "c");
        remember(dir.path(), &secrets, other, None).unwrap();
        assert_eq!(Stored::load(dir.path()).unwrap().copy, None);
    }

    #[tokio::test]
    async fn lists_on_the_server_stay_as_they_are() {
        let setup = setup(local()).await;
        setup.fake.lists().entries = vec![entry("Z")];
        setup.fake.lists().loadouts = vec![loadout(1, "Grün")];
        assert!(!setup.copy().await.unwrap());
        assert!(setup.is_finished());
        let lists = setup.fake.lists();
        assert_eq!(fields(&lists.entries), fields(&[entry("Z")]));
        assert_eq!(names(&lists.loadouts), ["Grün"]);
        assert_eq!(lists.log, ["list_entries", "list_loadouts"]);
    }

    #[tokio::test]
    async fn entries_and_loadouts_are_copied_independently() {
        let with_entries = setup(local()).await;
        with_entries.fake.lists().entries = vec![entry("Z")];
        assert!(with_entries.copy().await.unwrap());
        assert_eq!(names(&with_entries.fake.lists().loadouts), ["Rot", "Blau"]);
        assert_eq!(with_entries.fake.lists().entries.len(), 1);

        let with_loadouts = setup(local()).await;
        with_loadouts.fake.lists().loadouts = vec![loadout(1, "Grün")];
        assert!(with_loadouts.copy().await.unwrap());
        assert_eq!(names(&with_loadouts.fake.lists().loadouts), ["Grün"]);
        assert_eq!(with_loadouts.fake.lists().entries.len(), 3);
    }

    #[tokio::test]
    async fn an_older_server_without_loadouts_is_told_to_the_user() {
        let setup = setup(local()).await;
        setup.fake.lists().knows_no_loadouts = true;
        assert!(setup.copy().await.unwrap());
        let copied = take_copied_from(setup.dir.path()).unwrap().unwrap();
        assert_eq!((copied.entries, copied.loadouts, copied.missed), (3, 0, 2));
    }

    #[tokio::test]
    async fn a_loadout_the_server_refuses_does_not_hold_up_the_rest() {
        let setup = setup(Vec::new()).await;
        let mut stored = Stored::load(setup.dir.path()).unwrap();
        let lists = stored.copy.as_mut().unwrap();
        lists.loadouts.insert(0, draft(loadout(7, "")));
        save(setup.dir.path(), &stored.server, stored.copy.as_ref()).unwrap();
        assert!(setup.copy().await.unwrap());
        assert!(setup.is_finished());
        assert_eq!(names(&setup.fake.lists().loadouts), ["Rot", "Blau"]);
        let copied = take_copied_from(setup.dir.path()).unwrap().unwrap();
        assert_eq!((copied.loadouts, copied.missed), (2, 1));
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
        let copied = take_copied_from(setup.dir.path()).unwrap().unwrap();
        assert_eq!((copied.entries, copied.missed), (3, 1));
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
