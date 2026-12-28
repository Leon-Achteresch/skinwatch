use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};
use skinwatch_client::{Client, ClientError, ClientEvent, Connection};
use tauri::async_runtime::{self, JoinHandle};
use tauri::{AppHandle, Emitter, Manager, Url};
use tokio::sync::Notify;
use tokio::sync::mpsc::unbounded_channel;
use tokio::time::timeout;

use crate::keychain;

const LOGOUT_LIMIT: Duration = Duration::from_secs(5);

struct Session {
    client: Arc<Client>,
    online: Arc<AtomicBool>,
    stream: JoinHandle<()>,
}

impl Session {
    async fn end(self) {
        self.stream.abort();
        let _ = timeout(LOGOUT_LIMIT, self.client.logout()).await;
    }
}

#[derive(Default)]
pub struct Shell {
    session: Mutex<Option<Session>>,
    pub cancel_login: Notify,
}

impl Shell {
    fn session(&self) -> MutexGuard<'_, Option<Session>> {
        self.session.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn client(&self) -> Result<Arc<Client>, ClientError> {
        self.session()
            .as_ref()
            .map(|session| Arc::clone(&session.client))
            .ok_or_else(|| ClientError::new("unpaired", "Du bist nicht angemeldet."))
    }

    pub fn may_show(&self, url: &Url) -> bool {
        self.client()
            .is_ok_and(|client| is_viewer(client.server(), url))
    }

    pub fn status(&self) -> Value {
        let session = self.session();
        let session = session.as_ref();
        json!({
            "device": "ios",
            "mode": if session.is_some() { "remote" } else { "none" },
            "online": session.is_some_and(|session| session.online.load(Ordering::Relaxed)),
        })
    }

    #[cfg(mobile)]
    pub fn resume(&self) {
        if let Some(session) = &*self.session() {
            session.client.reconnect();
        }
    }
}

pub fn restore(app: &AppHandle) {
    if let Ok(Some(connection)) = keychain::load()
        && let Ok(client) = Client::new(connection)
    {
        app.state::<Shell>().session().replace(connect(app, client));
    }
}

pub async fn open(
    app: &AppHandle,
    entering: impl Future<Output = Result<Connection, ClientError>>,
) -> Result<(), ClientError> {
    let connection = entering.await?;
    let client = Client::new(connection.clone())?;
    if let Err(error) = keychain::store(&connection) {
        let _ = timeout(LOGOUT_LIMIT, client.logout()).await;
        return Err(error);
    }
    let previous = app.state::<Shell>().session().replace(connect(app, client));
    if let Some(previous) = previous {
        previous.end().await;
    }
    Ok(())
}

pub async fn close(app: &AppHandle) -> Result<(), ClientError> {
    keychain::delete()?;
    let session = app.state::<Shell>().session().take();
    if let Some(session) = session {
        session.end().await;
    }
    Ok(())
}

fn connect(app: &AppHandle, client: Client) -> Session {
    let client = Arc::new(client);
    let online = Arc::new(AtomicBool::new(true));
    let stream = async_runtime::spawn(forward(
        app.clone(),
        Arc::clone(&client),
        Arc::clone(&online),
    ));
    Session {
        client,
        online,
        stream,
    }
}

async fn forward(app: AppHandle, client: Arc<Client>, online: Arc<AtomicBool>) {
    let (sender, mut events) = unbounded_channel();
    let emitting = async {
        while let Some(event) = events.recv().await {
            let _ = match event {
                ClientEvent::Server { name, payload } => app.emit(&name, payload),
                ClientEvent::Connection(up) => {
                    online.store(up, Ordering::Relaxed);
                    app.emit("connection", up)
                }
                ClientEvent::Unpaired => {
                    forget(&app, &client);
                    app.emit("session", app.state::<Shell>().status())
                }
            };
        }
    };
    tokio::join!(client.run(sender), emitting);
}

fn forget(app: &AppHandle, client: &Arc<Client>) {
    let shell = app.state::<Shell>();
    let mut session = shell.session();
    if session
        .as_ref()
        .is_some_and(|current| Arc::ptr_eq(&current.client, client))
    {
        *session = None;
        let _ = keychain::delete();
    }
}

fn is_viewer(server: &Url, url: &Url) -> bool {
    url.origin() == server.origin() && url.path().starts_with("/3d/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_own_server_may_show_its_viewer() {
        let server = Url::parse("https://skins.example.org/").unwrap();
        let shows = |url| is_viewer(&server, &Url::parse(url).unwrap());
        assert!(shows("https://skins.example.org/3d/token/index.html"));
        for other in [
            "https://skins.example.org/",
            "https://skins.example.org/api/3d/",
            "https://evil.example.org/3d/token/index.html",
            "http://skins.example.org/3d/token/index.html",
            "https://skins.example.org.evil.org/3d/token/index.html",
        ] {
            assert!(!shows(other), "{other}");
        }
    }
}
