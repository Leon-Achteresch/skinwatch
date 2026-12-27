use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use serde_json::{Value, json};
use skinwatch_client::{Client, ClientError};
use skinwatch_engine::{Engine, EngineConfig, EngineError};
use tauri::AppHandle;
use tauri::async_runtime::{self, JoinHandle};
use tokio::sync::mpsc::unbounded_channel;

use crate::commands::arg;
use crate::events::Events;
use crate::phone::{Phone, assets};
use crate::secrets::Keychain;

const DEVICE: &str = if cfg!(target_os = "macos") {
    "mac"
} else if cfg!(windows) {
    "windows"
} else {
    "linux"
};
const SLEEP_CHECK: Duration = Duration::from_secs(10);

pub enum Service {
    Local {
        engine: Arc<Engine>,
        running: Mutex<Option<JoinHandle<()>>>,
        phone: Phone,
    },
    Remote {
        client: Arc<Client>,
        online: AtomicBool,
    },
}

pub fn failure(error: EngineError) -> ClientError {
    ClientError::new(error.code, error.message)
}

pub fn status(mode: &str, server: Option<&str>, online: bool) -> Value {
    json!({ "device": DEVICE, "mode": mode, "server": server, "online": online })
}

impl Service {
    pub fn local(
        app: &AppHandle,
        data_dir: &Path,
        keychain: Keychain,
    ) -> Result<(Self, Events), EngineError> {
        let (sender, receiver) = unbounded_channel();
        let engine = Engine::open(
            EngineConfig::new(data_dir.into()),
            Arc::new(keychain),
            sender,
        )?;
        let work = Arc::clone(&engine);
        let service = Self::Local {
            running: Mutex::new(Some(async_runtime::spawn(async move { work.run().await }))),
            phone: Phone::new(assets(app.clone()), data_dir.into(), Arc::clone(&engine)),
            engine,
        };
        Ok((service, Events::Engine(receiver)))
    }

    pub fn remote(client: Client) -> (Self, Events) {
        let client = Arc::new(client);
        let (sender, receiver) = unbounded_channel();
        async_runtime::spawn({
            let client = Arc::clone(&client);
            async move {
                tokio::select! {
                    () = client.run(sender) => {}
                    () = reconnect_after_sleep(&client) => {}
                }
            }
        });
        let service = Self::Remote {
            client,
            online: AtomicBool::new(false),
        };
        (service, Events::Server(receiver))
    }

    pub async fn resume_phone(&self) {
        if let Self::Local { phone, .. } = self {
            phone.resume().await;
        }
    }

    pub async fn call(&self, name: &str, args: Value) -> Result<Value, ClientError> {
        let (engine, phone) = match self {
            Self::Remote { client, .. } => return client.call(name, args).await,
            Self::Local { engine, phone, .. } => (engine, phone),
        };
        match name {
            "phone_status" => Ok(phone.status().await),
            "phone_set_enabled" => phone.switch(arg(&args, "enabled")?).await,
            "phone_create_pairing" => phone.create_pairing().await,
            "phone_revoke" => phone.revoke(&arg::<String>(&args, "id")?).await,
            _ => engine.dispatch(name, args).await,
        }
        .map_err(failure)
    }

    pub async fn steam_login(
        &self,
        open: impl Fn(&str) -> Result<(), ClientError> + Send,
    ) -> Result<Value, ClientError> {
        match self {
            Self::Local { engine, .. } => engine
                .steam_login(move |url| {
                    open(url).map_err(|error| EngineError::new("browser", error.message))
                })
                .await
                .map(|account| json!(account))
                .map_err(failure),
            Self::Remote { client, .. } => client.steam_login(open).await,
        }
    }

    pub fn status(&self) -> Value {
        let (mode, server, online) = match self {
            Self::Local { .. } => ("local", None, true),
            Self::Remote { client, online } => (
                "remote",
                client.server().host_str(),
                online.load(Ordering::Relaxed),
            ),
        };
        status(mode, server, online)
    }

    pub fn set_online(&self, now: bool) {
        if let Self::Remote { online, .. } = self {
            online.store(now, Ordering::Relaxed);
        }
    }

    pub fn wake(&self) {
        if let Self::Remote { client, online } = self
            && !online.load(Ordering::Relaxed)
        {
            client.reconnect();
        }
    }

    pub async fn stop(&self) {
        let Self::Local {
            engine,
            running,
            phone,
        } = self
        else {
            return;
        };
        engine.shutdown();
        let running = running
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        phone.stop().await;
        if let Some(running) = running {
            let _ = running.await;
        }
    }
}

async fn reconnect_after_sleep(client: &Client) {
    loop {
        let (awake, clock) = (Instant::now(), SystemTime::now());
        tokio::time::sleep(SLEEP_CHECK).await;
        if clock
            .elapsed()
            .is_ok_and(|passed| passed > awake.elapsed() + SLEEP_CHECK)
        {
            client.reconnect();
        }
    }
}
