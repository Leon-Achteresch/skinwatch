use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use futures::future::{BoxFuture, FutureExt, join_all};
use serde_json::Value;
use skinwatch_engine::{AccountArchive, Engine, EngineConfig, EngineError, EngineEvent, Secrets};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
use tokio::sync::{Mutex, broadcast};
use tokio::task::{JoinHandle, spawn_blocking};
use tokio::time::timeout;

use crate::{Answer, Backend, Device, ServerEvent, create_private_dir};

const FOLDER: &str = "accounts";
const MOST_ACCOUNTS: usize = 100;
const EVENTS_FOR_OWNER: usize = 256;
const EVENTS_PER_GUEST: usize = 64;
const LAST_SAVE: Duration = Duration::from_secs(5);

pub type Archives = Box<dyn Fn(&str) -> Arc<dyn AccountArchive> + Send + Sync>;

struct NoKeys;

impl Secrets for NoKeys {
    fn get(&self, _id: &str) -> Result<Option<String>, EngineError> {
        Ok(None)
    }

    fn set(&self, _id: &str, _value: &str) -> Result<(), EngineError> {
        Ok(())
    }

    fn delete(&self, _id: &str) -> Result<(), EngineError> {
        Ok(())
    }
}

#[derive(Clone)]
struct Room {
    engine: Arc<Engine>,
    events: broadcast::Sender<ServerEvent>,
}

pub struct Accounts {
    owner: Room,
    guests: Mutex<HashMap<String, (Room, JoinHandle<()>)>>,
    folder: PathBuf,
    archives: Option<Archives>,
}

fn forward(
    mut received: UnboundedReceiver<EngineEvent>,
    kept: usize,
) -> broadcast::Sender<ServerEvent> {
    let events = broadcast::Sender::new(kept);
    let forwarded = events.clone();
    tokio::spawn(async move {
        while let Some(event) = received.recv().await {
            if let Some(name) = event.name() {
                let _ = forwarded.send(ServerEvent {
                    name: name.into(),
                    payload: event.payload(),
                });
            }
        }
    });
    events
}

fn unavailable() -> EngineError {
    EngineError::new("internal", "Dein Konto lässt sich gerade nicht öffnen.")
}

impl Accounts {
    pub fn new(
        owner: Arc<Engine>,
        events: UnboundedReceiver<EngineEvent>,
        data_dir: &Path,
        archives: Option<Archives>,
    ) -> Self {
        Self {
            owner: Room {
                engine: owner,
                events: forward(events, EVENTS_FOR_OWNER),
            },
            guests: Mutex::default(),
            folder: data_dir.join(FOLDER),
            archives,
        }
    }

    fn is_full(&self) -> bool {
        fs::read_dir(&self.folder).is_ok_and(|known| known.count() >= MOST_ACCOUNTS)
    }

    async fn room(&self, guest: Option<&str>) -> Result<Room, EngineError> {
        let Some(id) = guest else {
            return Ok(self.owner.clone());
        };
        let mut guests = self.guests.lock().await;
        if let Some((room, _)) = guests.get(id).filter(|(_, running)| !running.is_finished()) {
            return Ok(room.clone());
        }
        let folder = self.folder.join(id);
        if !folder.exists() && self.is_full() {
            return Err(EngineError::new(
                "registration_closed",
                "Gerade sind keine neuen Konten möglich.",
            ));
        }
        let archive = self.archives.as_ref().map(|open| open(id));
        let main = Arc::clone(&self.owner.engine);
        let (sender, received) = unbounded_channel();
        let engine = spawn_blocking(move || {
            create_private_dir(&folder).map_err(|_| unavailable())?;
            let config = EngineConfig::guest(folder, main, archive);
            Engine::open(config, Arc::new(NoKeys), sender)
        });
        let engine = engine.await.map_err(|_| unavailable())??;
        let room = Room {
            engine: Arc::clone(&engine),
            events: forward(received, EVENTS_PER_GUEST),
        };
        let running = tokio::spawn(async move { engine.run().await });
        guests.insert(id.into(), (room.clone(), running));
        Ok(room)
    }

    pub async fn wake(&self, devices: &[Device]) {
        for id in devices.iter().filter_map(Device::guest) {
            if let Err(error) = self.room(Some(id)).await {
                eprintln!("Konto {id} ist nicht geöffnet: {}", error.message);
            }
        }
    }

    pub async fn stop(&self) {
        let guests = std::mem::take(&mut *self.guests.lock().await);
        for (room, _) in guests.values() {
            room.engine.shutdown();
        }
        join_all(guests.into_values().map(|(_, running)| running)).await;
    }

    async fn awaiting(&self, query: &str) -> Arc<Engine> {
        let guests = self.guests.lock().await;
        let rooms = guests.values().map(|(room, _)| room);
        let waits = rooms
            .map(|room| &room.engine)
            .find(|engine| engine.expects_login(query));
        Arc::clone(waits.unwrap_or(&self.owner.engine))
    }
}

impl Backend for Arc<Accounts> {
    fn has_room(&self) -> bool {
        !self.is_full()
    }

    fn listen(&self, guest: Option<String>) -> Answer<broadcast::Receiver<ServerEvent>> {
        let accounts = Arc::clone(self);
        async move { Ok(accounts.room(guest.as_deref()).await?.events.subscribe()) }.boxed()
    }

    fn dispatch(&self, guest: Option<String>, command: String, args: Value) -> Answer<Value> {
        let accounts = Arc::clone(self);
        async move {
            let room = accounts.room(guest.as_deref()).await?;
            room.engine.dispatch(&command, args).await
        }
        .boxed()
    }

    fn contribute(&self, from: String, packed: Vec<u8>) -> Answer<bool> {
        let engine = Arc::clone(&self.owner.engine);
        async move { engine.contribute(&from, packed).await }.boxed()
    }

    fn finish_steam_login(&self, query: String) -> Answer<()> {
        let accounts = Arc::clone(self);
        async move {
            let engine = accounts.awaiting(&query).await;
            engine.steam_finish_login(&query).await
        }
        .boxed()
    }

    fn close(&self, guest: String) -> BoxFuture<'static, ()> {
        let accounts = Arc::clone(self);
        async move {
            let guests = accounts.guests.lock().await;
            let engine = guests.get(&guest).map(|(room, _)| room.engine.clone());
            drop(guests);
            if let Some(engine) = engine {
                let _ = timeout(LAST_SAVE, engine.save_account()).await;
            }
            let mut guests = accounts.guests.lock().await;
            if let Some((room, running)) = guests.remove(&guest) {
                room.engine.shutdown();
                let _ = running.await;
            }
        }
        .boxed()
    }
}
