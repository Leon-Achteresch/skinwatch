use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use skinwatch_client::{Client, ClientError, Connection};
use skinwatch_engine::{Adopted, EngineError, Secrets, read_account};
use tauri::async_runtime::{self, JoinHandle};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc::unbounded_channel;
use tokio::time::{sleep, timeout};
use url::Url;

use crate::collector::Collector;
use crate::secrets::Keychain;
use crate::{events, steam_window, tray, windows};

const FILE: &str = "connection.json";
const TOKEN: &str = "server-token";
const DEVICE: &str = if cfg!(target_os = "macos") {
    "mac"
} else if cfg!(windows) {
    "windows"
} else {
    "linux"
};
const TAKE_OVER_LIMIT: Duration = Duration::from_secs(20);
const LOGOUT_LIMIT: Duration = Duration::from_secs(5);
const SLEEP_CHECK: Duration = Duration::from_secs(10);

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Stored {
    server: Option<Url>,
    taken: Option<bool>,
    copied: Adopted,
    #[serde(skip_serializing)]
    copy: Option<Value>,
}

impl Stored {
    fn load(dir: &Path) -> Self {
        let stored = fs::read(dir.join(FILE)).ok();
        let stored = stored.and_then(|bytes| serde_json::from_slice::<Self>(&bytes).ok());
        let mut stored = stored.unwrap_or_default();
        let unfinished = stored.copy.take().is_some();
        let arrived = stored.server.is_some() && !unfinished;
        stored.taken.get_or_insert(arrived);
        stored
    }

    fn save(&self, dir: &Path) -> Result<(), ClientError> {
        let file = dir.join(FILE);
        let temporary = file.with_extension("tmp");
        fs::write(&temporary, json!(self).to_string())
            .and_then(|()| fs::rename(&temporary, &file))
            .map_err(|_| {
                ClientError::new(
                    "storage",
                    "Die Anmeldung konnte nicht gespeichert werden. Ist noch Platz auf der Festplatte?",
                )
            })
    }
}

pub fn failure(error: EngineError) -> ClientError {
    ClientError::new(error.code, error.message)
}

struct Session {
    client: Arc<Client>,
    online: Arc<AtomicBool>,
    work: JoinHandle<()>,
}

pub struct Shell {
    pub data_dir: PathBuf,
    keychain: Keychain,
    session: Mutex<Option<Session>>,
    changing: tokio::sync::Mutex<()>,
    pub collector: Collector,
}

impl Shell {
    pub fn new(data_dir: PathBuf, keychain: Keychain, collector: Collector) -> Self {
        Self {
            data_dir,
            keychain,
            session: Mutex::default(),
            changing: tokio::sync::Mutex::default(),
            collector,
        }
    }

    fn session(&self) -> MutexGuard<'_, Option<Session>> {
        self.session.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn client(&self) -> Result<Arc<Client>, ClientError> {
        let session = self.session();
        let client = session.as_ref().map(|session| Arc::clone(&session.client));
        client.ok_or_else(|| ClientError::new("unpaired", "Du bist nicht angemeldet."))
    }

    pub async fn call(&self, name: &str, args: Value) -> Result<Value, ClientError> {
        self.client()?.call(name, args).await
    }

    pub fn status(&self) -> Value {
        let session = self.session();
        let session = session.as_ref();
        json!({
            "device": DEVICE,
            "mode": if session.is_some() { "remote" } else { "none" },
            "online": session.is_some_and(|session| session.online.load(Ordering::Relaxed)),
        })
    }

    pub fn wake(&self) {
        if let Some(session) = &*self.session()
            && !session.online.load(Ordering::Relaxed)
        {
            session.client.reconnect();
        }
    }

    pub async fn take_copied(&self) -> Result<Option<Adopted>, ClientError> {
        let _changing = self.changing.lock().await;
        take_copied(&self.data_dir)
    }

    pub async fn take_over(&self, client: &Client) -> bool {
        let Ok(_changing) = self.changing.try_lock() else {
            return false;
        };
        take_over(&self.data_dir, client)
            .await
            .unwrap_or_else(|error| {
                eprintln!("the local data is taken over later: {}", error.code);
                false
            })
    }
}

fn take_copied(dir: &Path) -> Result<Option<Adopted>, ClientError> {
    let mut stored = Stored::load(dir);
    let copied = std::mem::take(&mut stored.copied);
    if copied == Adopted::default() {
        return Ok(None);
    }
    stored.save(dir)?;
    Ok(Some(copied))
}

async fn take_over(dir: &Path, client: &Client) -> Result<bool, ClientError> {
    let mut stored = Stored::load(dir);
    if stored.taken == Some(true) {
        return Ok(false);
    }
    let folder = dir.to_owned();
    let local = async_runtime::spawn_blocking(move || read_account(&folder)).await;
    let local = local.map_err(|_| ClientError::new("internal", "Unerwarteter Fehler."))?;
    if let Some(data) = local.map_err(failure)? {
        if client.call("get_state", json!({})).await?["isOwner"] == false {
            return Ok(false);
        }
        let copied = client.call("import_account", json!({ "data": data }));
        stored.copied = serde_json::from_value(copied.await?).map_err(|_| {
            ClientError::new(
                "unexpected_answer",
                "Der Server antwortet anders als erwartet.",
            )
        })?;
    }
    stored.taken = Some(true);
    stored.save(dir)?;
    Ok(stored.copied != Adopted::default())
}

fn remember(dir: &Path, secrets: &impl Secrets, connection: Connection) -> Result<(), ClientError> {
    let old = secrets.get(TOKEN).map_err(failure)?;
    secrets.set(TOKEN, &connection.token).map_err(failure)?;
    let stored = Stored {
        server: Some(connection.server),
        ..Stored::load(dir)
    };
    stored.save(dir).inspect_err(|_| {
        let restored = match old {
            Some(old) => secrets.set(TOKEN, &old),
            None => secrets.delete(TOKEN),
        };
        if let Err(error) = restored {
            eprintln!("the old token could not be restored: {}", error.code);
        }
    })
}

fn forget(dir: &Path, secrets: &impl Secrets) -> Result<(), ClientError> {
    let stored = Stored {
        server: None,
        ..Stored::load(dir)
    };
    stored.save(dir)?;
    if let Err(error) = secrets.delete(TOKEN) {
        eprintln!("the old token stays in the keychain: {}", error.code);
    }
    Ok(())
}

fn known(dir: &Path, secrets: &impl Secrets) -> Result<Option<Client>, EngineError> {
    let Some(server) = Stored::load(dir).server else {
        return Ok(None);
    };
    let Some(token) = secrets.get(TOKEN)? else {
        return Ok(None);
    };
    Ok(Client::new(Connection { server, token }).ok())
}

pub fn restore(app: &AppHandle) -> Result<(), EngineError> {
    let shell = app.state::<Shell>();
    if let Some(client) = known(&shell.data_dir, &shell.keychain)? {
        shell.session().replace(connect(app, client));
    } else {
        steam_window::forget_soon(app);
    }
    Ok(())
}

pub async fn open(
    app: &AppHandle,
    entering: impl Future<Output = Result<Connection, ClientError>>,
) -> Result<Value, ClientError> {
    let shell = app.state::<Shell>();
    let _changing = shell.changing.lock().await;
    let connection = entering.await?;
    let client = Client::new(connection.clone())?;
    if let Err(error) = remember(&shell.data_dir, &shell.keychain, connection) {
        let _ = timeout(LOGOUT_LIMIT, client.logout()).await;
        return Err(error);
    }
    if let Ok(Err(error)) = timeout(TAKE_OVER_LIMIT, take_over(&shell.data_dir, &client)).await {
        eprintln!("the local data is taken over later: {}", error.code);
    }
    let previous = shell.session().take();
    if let Some(previous) = previous {
        leave(&shell, previous).await;
    }
    shell.session().replace(connect(app, client));
    Ok(tell(app))
}

pub async fn close(app: &AppHandle) -> Result<Value, ClientError> {
    let shell = app.state::<Shell>();
    let _changing = shell.changing.lock().await;
    forget(&shell.data_dir, &shell.keychain)?;
    let session = shell.session().take();
    if let Some(session) = session {
        leave(&shell, session).await;
    }
    Ok(tell(app))
}

fn tell(app: &AppHandle) -> Value {
    let status = app.state::<Shell>().status();
    if status["mode"] == "none" {
        tray::show_net(app, None);
        windows::show_unseen(app, &Value::Null);
        steam_window::forget_soon(app);
    }
    let _ = app.emit("session", &status);
    status
}

async fn leave(shell: &Shell, session: Session) {
    session.work.abort();
    shell.collector.rest();
    let _ = timeout(LOGOUT_LIMIT, session.client.logout()).await;
}

pub fn signed_out(app: &AppHandle, client: &Arc<Client>) {
    let shell = app.state::<Shell>();
    let mut session = shell.session();
    if session
        .as_ref()
        .is_some_and(|current| Arc::ptr_eq(&current.client, client))
    {
        *session = None;
        drop(session);
        if let Err(error) = forget(&shell.data_dir, &shell.keychain) {
            eprintln!("the ended session is not forgotten: {}", error.code);
        }
        tell(app);
    }
}

fn connect(app: &AppHandle, client: Client) -> Session {
    let client = Arc::new(client);
    let online = Arc::new(AtomicBool::new(true));
    let work = async_runtime::spawn(work(app.clone(), Arc::clone(&client), Arc::clone(&online)));
    Session {
        client,
        online,
        work,
    }
}

async fn work(app: AppHandle, client: Arc<Client>, online: Arc<AtomicBool>) {
    let (sender, received) = unbounded_channel();
    let shell = app.state::<Shell>();
    let listening = async {
        tokio::join!(
            client.run(sender),
            events::forward(&app, &client, &online, received)
        );
    };
    tokio::select! {
        () = listening => {}
        () = reconnect_after_sleep(&client) => {}
        () = shell.collector.supply(&client) => {}
    }
    shell.collector.rest();
}

async fn reconnect_after_sleep(client: &Client) {
    loop {
        let (awake, clock) = (Instant::now(), SystemTime::now());
        sleep(SLEEP_CHECK).await;
        if clock
            .elapsed()
            .is_ok_and(|passed| passed > awake.elapsed() + SLEEP_CHECK)
        {
            client.reconnect();
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use skinwatch_engine::{Engine, EngineConfig};
    use tempfile::TempDir;
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const SERVER: &str = "https://skins.example.org";

    #[derive(Default)]
    struct Vault(Mutex<HashMap<String, String>>);

    impl Secrets for Vault {
        fn get(&self, id: &str) -> Result<Option<String>, EngineError> {
            Ok(self.0.lock().unwrap().get(id).cloned())
        }

        fn set(&self, id: &str, value: &str) -> Result<(), EngineError> {
            self.0.lock().unwrap().insert(id.into(), value.into());
            Ok(())
        }

        fn delete(&self, id: &str) -> Result<(), EngineError> {
            self.0.lock().unwrap().remove(id);
            Ok(())
        }
    }

    fn connection(server: &str, token: &str) -> Connection {
        Connection {
            server: Url::parse(server).unwrap(),
            token: token.into(),
        }
    }

    fn write(dir: &TempDir, content: &str) {
        fs::write(dir.path().join(FILE), content).unwrap();
    }

    #[test]
    fn files_of_older_versions_say_whether_the_lists_have_arrived() {
        let dir = TempDir::new().unwrap();
        for (content, server, taken, entries) in [
            (
                r#"{"server":"https://a.example/","copy":null}"#,
                true,
                true,
                0,
            ),
            (
                r#"{"server":"https://a.example/","copied":{"entries":2,"loadouts":0}}"#,
                true,
                true,
                2,
            ),
            (
                r#"{"server":"https://a.example/","copy":{"begun":true,"entries":[]}}"#,
                true,
                false,
                0,
            ),
            (r#"{"server":null,"taken":true}"#, false, true, 0),
            ("kaputt", false, false, 0),
        ] {
            write(&dir, content);
            let stored = Stored::load(dir.path());
            assert_eq!(stored.server.is_some(), server, "{content}");
            assert_eq!(stored.taken, Some(taken), "{content}");
            assert_eq!(stored.copied.entries, entries, "{content}");
            stored.save(dir.path()).unwrap();
            assert_eq!(Stored::load(dir.path()), stored, "{content}");
        }
    }

    #[test]
    fn an_existing_login_goes_on_and_a_logout_forgets_only_the_login() {
        let dir = TempDir::new().unwrap();
        let vault = Vault::default();
        assert!(known(dir.path(), &vault).unwrap().is_none());
        write(&dir, r#"{"server":"https://a.example/","copy":null}"#);
        assert!(known(dir.path(), &vault).unwrap().is_none());
        vault.set(TOKEN, "abc").unwrap();
        let client = known(dir.path(), &vault).unwrap().unwrap();
        assert_eq!(client.server().as_str(), "https://a.example/");

        remember(dir.path(), &vault, connection(SERVER, "neu")).unwrap();
        assert_eq!(vault.get(TOKEN).unwrap().unwrap(), "neu");
        forget(dir.path(), &vault).unwrap();
        assert!(known(dir.path(), &vault).unwrap().is_none());
        assert_eq!(vault.get(TOKEN).unwrap(), None);
        assert_eq!(Stored::load(dir.path()).taken, Some(true));
    }

    #[test]
    fn a_login_that_cannot_be_stored_keeps_the_old_token() {
        let dir = TempDir::new().unwrap();
        let vault = Vault::default();
        vault.set(TOKEN, "alt").unwrap();
        let missing = dir.path().join("fehlt");
        let refused = remember(&missing, &vault, connection(SERVER, "neu"));
        assert_eq!(refused.unwrap_err().code, "storage");
        assert_eq!(vault.get(TOKEN).unwrap().unwrap(), "alt");
    }

    async fn fill(dir: &TempDir) {
        let (sender, _events) = unbounded_channel();
        let mut config = EngineConfig::new(dir.path().into());
        config.markets.clear();
        let engine = Engine::open(config, Arc::new(Vault::default()), sender).unwrap();
        let settings = engine.get_state().await.unwrap().settings;
        engine.update_settings(settings).await.unwrap();
    }

    async fn answering(is_owner: bool, answer: ResponseTemplate) -> (MockServer, Client) {
        let server = MockServer::start().await;
        let state = ResponseTemplate::new(200).set_body_json(json!({ "isOwner": is_owner }));
        Mock::given(path("/api/get_state"))
            .respond_with(state)
            .mount(&server)
            .await;
        Mock::given(path("/api/import_account"))
            .respond_with(answer)
            .mount(&server)
            .await;
        let client = Client::new(connection(&server.uri(), "abc")).unwrap();
        (server, client)
    }

    #[tokio::test]
    async fn local_data_is_taken_over_once_and_reported_once() {
        let dir = TempDir::new().unwrap();
        fill(&dir).await;
        let (_server, broken) = answering(true, ResponseTemplate::new(500)).await;
        assert!(take_over(dir.path(), &broken).await.is_err());
        assert_eq!(Stored::load(dir.path()).taken, Some(false));

        let copied = json!({ "entries": 3, "loadouts": 1, "missed": 0, "inventory": true });
        let answer = ResponseTemplate::new(200).set_body_json(&copied);
        let (server, guest) = answering(false, answer.clone()).await;
        assert!(!take_over(dir.path(), &guest).await.unwrap());
        assert_eq!(server.received_requests().await.unwrap().len(), 1);
        assert_eq!(Stored::load(dir.path()).taken, Some(false));

        let (server, client) = answering(true, answer).await;
        assert!(take_over(dir.path(), &client).await.unwrap());
        assert!(!take_over(dir.path(), &client).await.unwrap());
        let sent = server.received_requests().await.unwrap();
        assert_eq!(sent.len(), 2);
        let sent: Value = sent[1].body_json().unwrap();
        assert!(sent["data"]["settings"].is_object());

        assert_eq!(json!(take_copied(dir.path()).unwrap()), copied);
        assert_eq!(take_copied(dir.path()).unwrap(), None);
        assert_eq!(Stored::load(dir.path()).taken, Some(true));
    }

    #[tokio::test]
    async fn without_local_data_nothing_is_sent() {
        let dir = TempDir::new().unwrap();
        let (server, client) = answering(true, ResponseTemplate::new(500)).await;
        assert!(!take_over(dir.path(), &client).await.unwrap());
        assert_eq!(Stored::load(dir.path()).taken, Some(true));
        assert!(server.received_requests().await.unwrap().is_empty());
        assert!(!dir.path().join("skinwatch.db").exists());
    }
}
