use std::io::ErrorKind;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::{fs, io};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use skinwatch_engine::{Engine, EngineError};
use skinwatch_server::{Asset, Assets, Server, ServerConfig, ServerError, ServerEvent};
use tauri::AppHandle;
use tokio::sync::{Mutex, broadcast};

const DEFAULT_PORT: u16 = 48_730;
const WAITING_EVENTS: usize = 64;

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
struct PhoneSettings {
    enabled: bool,
    port: u16,
}

impl Default for PhoneSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_PORT,
        }
    }
}

impl PhoneSettings {
    fn load(file: &Path) -> Self {
        fs::read(file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .filter(|settings: &Self| settings.port != 0)
            .unwrap_or_default()
    }

    fn save(&self, file: &Path) -> io::Result<()> {
        let temporary = file.with_extension("tmp");
        fs::write(&temporary, serde_json::to_vec(self)?)?;
        fs::rename(temporary, file)
    }
}

pub struct Phone {
    data_dir: PathBuf,
    engine: Arc<Engine>,
    assets: Assets,
    pub events: broadcast::Sender<ServerEvent>,
    server: Mutex<Option<Server>>,
}

impl Phone {
    pub fn new(assets: Assets, data_dir: PathBuf, engine: Arc<Engine>) -> Self {
        Self {
            data_dir,
            engine,
            assets,
            events: broadcast::Sender::new(WAITING_EVENTS),
            server: Mutex::default(),
        }
    }

    fn file(&self) -> PathBuf {
        self.data_dir.join("phone.json")
    }

    pub async fn resume(&self) {
        let mut server = self.server.lock().await;
        let settings = PhoneSettings::load(&self.file());
        if !settings.enabled || server.is_some() {
            return;
        }
        match self.start(settings.port).await {
            Ok(started) => *server = Some(started),
            Err(error) => eprintln!("phone access: {error}"),
        }
    }

    pub async fn switch(&self, enabled: bool) -> Result<Value, EngineError> {
        let mut server = self.server.lock().await;
        let port = PhoneSettings::load(&self.file()).port;
        if enabled && server.is_none() {
            let started = self.start(port).await.map_err(failed)?;
            let port = started.address().port();
            self.remember(PhoneSettings { enabled, port })?;
            *server = Some(started);
        } else if !enabled {
            if let Some(running) = server.take() {
                running.stop().await;
            }
            self.remember(PhoneSettings { enabled, port })?;
        }
        Ok(status(server.as_ref()))
    }

    fn remember(&self, settings: PhoneSettings) -> Result<(), EngineError> {
        settings.save(&self.file()).map_err(|_| {
            EngineError::new(
                "storage",
                "Die Einstellung für das Handy konnte nicht gespeichert werden.",
            )
        })
    }

    async fn start(&self, port: u16) -> Result<Server, ServerError> {
        let start = |port| {
            let config = ServerConfig {
                bind: SocketAddr::from((Ipv4Addr::UNSPECIFIED, port)),
                data_dir: self.data_dir.clone(),
                public_url: None,
                assets: Arc::clone(&self.assets),
                login: None,
            };
            Server::start(config, Arc::clone(&self.engine), self.events.clone())
        };
        match start(port).await {
            Err(ServerError::Bind(_, reason)) if reason.kind() == ErrorKind::AddrInUse => {
                start(0).await
            }
            started => started,
        }
    }

    pub async fn status(&self) -> Value {
        status(self.server.lock().await.as_ref())
    }

    pub async fn create_pairing(&self) -> Result<Value, EngineError> {
        let server = self.server.lock().await;
        let pairing = running(&server)?.create_pairing().map_err(failed)?;
        Ok(json!(pairing))
    }

    pub async fn revoke(&self, id: &str) -> Result<Value, EngineError> {
        let server = self.server.lock().await;
        running(&server)?.revoke(id).map_err(failed)?;
        Ok(status(server.as_ref()))
    }

    pub async fn stop(&self) {
        if let Some(server) = self.server.lock().await.take() {
            server.stop().await;
        }
    }
}

fn failed(error: ServerError) -> EngineError {
    EngineError::new("phone", error.to_string())
}

fn running(server: &Option<Server>) -> Result<&Server, EngineError> {
    server
        .as_ref()
        .ok_or_else(|| EngineError::new("phone", "Schalte zuerst die Verbindung zum Handy ein."))
}

fn status(server: Option<&Server>) -> Value {
    json!({
        "enabled": server.is_some(),
        "url": server.and_then(Server::url),
        "devices": server.map(Server::devices).unwrap_or_default(),
    })
}

pub fn assets(app: AppHandle) -> Assets {
    Arc::new(move |path| {
        let asset = app.asset_resolver().get(path.to_owned())?;
        let is_fallback_page = asset.csp_header.is_some() && path != "index.html";
        (!is_fallback_page).then_some(Asset {
            bytes: asset.bytes,
            mime: asset.mime_type,
        })
    })
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;

    use skinwatch_engine::EngineConfig;
    use tokio::sync::mpsc::unbounded_channel;

    use super::*;
    use crate::secrets::Keychain;

    #[tokio::test]
    async fn a_port_that_is_busy_once_is_used_again_after_the_next_start() {
        let dir = tempfile::tempdir().unwrap();
        let other = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)).unwrap();
        let port = other.local_addr().unwrap().port();
        let config = EngineConfig {
            markets: vec![],
            ..EngineConfig::new(dir.path().into())
        };
        let keychain = Keychain {
            service: "dev.skinwatch.app.test",
        };
        let engine = Engine::open(config, Arc::new(keychain), unbounded_channel().0).unwrap();
        let phone = Phone::new(Arc::new(|_| None), dir.path().into(), engine);
        let settings = PhoneSettings {
            enabled: true,
            port,
        };
        settings.save(&phone.file()).unwrap();
        let used = async || {
            let server = phone.server.lock().await;
            server.as_ref().map(|server| server.address().port())
        };

        phone.resume().await;
        assert!(used().await.is_some_and(|used| used != port));
        assert_eq!(PhoneSettings::load(&phone.file()), settings);

        phone.stop().await;
        drop(other);
        phone.resume().await;
        assert_eq!(used().await, Some(port));
        phone.stop().await;
    }

    #[test]
    fn phone_access_is_off_until_it_was_switched_on() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("phone.json");
        let off = PhoneSettings {
            enabled: false,
            port: 48_730,
        };
        assert_eq!(PhoneSettings::load(&file), off);
        for broken in [
            "",
            "{",
            r#"{"enabled":true}"#,
            r#"{"enabled":true,"port":0}"#,
            r#"{"enabled":true,"port":70000}"#,
        ] {
            fs::write(&file, broken).unwrap();
            assert_eq!(PhoneSettings::load(&file), off, "{broken}");
        }
    }

    #[test]
    fn state_and_port_are_remembered() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("phone.json");
        let on = PhoneSettings {
            enabled: true,
            port: 50_123,
        };
        on.save(&file).unwrap();
        assert_eq!(PhoneSettings::load(&file), on);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
