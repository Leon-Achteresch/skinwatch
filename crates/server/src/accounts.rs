mod loader;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, MutexGuard, PoisonError};
use std::time::Duration;

use futures::future::{BoxFuture, FutureExt, join_all};
use loader::Loader;
pub use loader::{MatchSource, Missed};
use serde_json::Value;
use skinwatch_core::message::Message;
use skinwatch_core::now_ms;
use skinwatch_core::types::UnixMs;
use skinwatch_engine::{AccountArchive, Engine, EngineConfig, EngineError, EngineEvent, Secrets};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
use tokio::sync::{Mutex, broadcast};
use tokio::task::{JoinHandle, spawn_blocking};
use tokio::time::timeout;

use crate::login::{Limit, is_uuid};
use crate::{Addressed, Answer, Backend, Device, ServerEvent, create_private_dir};

const FOLDER: &str = "accounts";
const MOST_ACCOUNTS: usize = 100;
const EVENTS_FOR_OWNER: usize = 256;
const EVENTS_PER_GUEST: usize = 64;
const MESSAGES: usize = 1_024;
const MESSAGE_WINDOW: UnixMs = 10 * 60 * 1000;
const MOST_MESSAGES: usize = 60;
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
    folder: PathBuf,
    events: broadcast::Sender<ServerEvent>,
}

type Guests = HashMap<String, (Room, JoinHandle<()>)>;

pub struct Accounts {
    owner: Room,
    guests: Mutex<Guests>,
    leaving: std::sync::Mutex<HashSet<String>>,
    folder: PathBuf,
    archives: Option<Archives>,
    messages: broadcast::Sender<Addressed>,
    loader: Loader,
}

fn message(event: &EngineEvent) -> Option<Message> {
    match event {
        EngineEvent::Alert(alert) => Some(alert.into()),
        EngineEvent::Notice(notice) => Some(notice.into()),
        _ => None,
    }
}

fn forward(
    mut received: UnboundedReceiver<EngineEvent>,
    kept: usize,
    guest: Option<String>,
    messages: broadcast::Sender<Addressed>,
) -> broadcast::Sender<ServerEvent> {
    let events = broadcast::Sender::new(kept);
    let forwarded = events.clone();
    let letters = Limit::new(MESSAGE_WINDOW, MOST_MESSAGES, MOST_MESSAGES);
    tokio::spawn(async move {
        while let Some(event) = received.recv().await {
            if let Some(message) = message(&event)
                && letters.take((), now_ms())
            {
                let _ = messages.send((guest.clone(), message));
            }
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
        source: Option<Arc<dyn MatchSource>>,
    ) -> Self {
        let messages = broadcast::Sender::new(MESSAGES);
        Self {
            owner: Room {
                engine: owner,
                folder: data_dir.into(),
                events: forward(events, EVENTS_FOR_OWNER, None, messages.clone()),
            },
            guests: Mutex::default(),
            leaving: std::sync::Mutex::default(),
            folder: data_dir.join(FOLDER),
            archives,
            messages,
            loader: Loader::new(source),
        }
    }

    fn leaving(&self) -> MutexGuard<'_, HashSet<String>> {
        self.leaving.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_full(&self) -> bool {
        fs::read_dir(&self.folder).is_ok_and(|known| known.count() >= MOST_ACCOUNTS)
    }

    async fn room(&self, guest: Option<&str>) -> Result<Room, EngineError> {
        let Some(id) = guest else {
            return Ok(self.owner.clone());
        };
        let mut guests = self.guests.lock().await;
        if self.leaving().contains(id) {
            return Err(EngineError::new(
                "busy",
                "Dieses Konto wird gerade gelöscht.",
            ));
        }
        let is_new = !guests.contains_key(id) && !self.folder.join(id).exists();
        if is_new && self.is_full() {
            return Err(EngineError::new(
                "registration_closed",
                "Gerade sind keine neuen Konten möglich.",
            ));
        }
        self.open(&mut guests, id).await
    }

    async fn open(&self, guests: &mut Guests, id: &str) -> Result<Room, EngineError> {
        if let Some((room, _)) = guests.get(id).filter(|(_, running)| !running.is_finished()) {
            return Ok(room.clone());
        }
        let folder = self.folder.join(id);
        let own = folder.clone();
        let archive = self.archives.as_ref().map(|open| open(id));
        let main = Arc::clone(&self.owner.engine);
        let (sender, received) = unbounded_channel();
        let engine = spawn_blocking(move || {
            create_private_dir(&own).map_err(|_| unavailable())?;
            let config = EngineConfig::guest(own, main, archive);
            Engine::open(config, Arc::new(NoKeys), sender)
        });
        let engine = engine.await.map_err(|_| unavailable())??;
        let room = Room {
            engine: Arc::clone(&engine),
            folder,
            events: forward(
                received,
                EVENTS_PER_GUEST,
                Some(id.into()),
                self.messages.clone(),
            ),
        };
        let running = tokio::spawn(async move { engine.run().await });
        guests.insert(id.into(), (room.clone(), running));
        Ok(room)
    }

    async fn rooms(&self) -> Vec<Room> {
        let guests = self.guests.lock().await;
        let leaving = self.leaving();
        let staying = guests.iter().filter(|(id, _)| !leaving.contains(*id));
        let staying = staying.map(|(_, (room, _))| room.clone());
        [self.owner.clone()].into_iter().chain(staying).collect()
    }

    pub async fn wake(&self, devices: &[Device]) {
        for id in devices.iter().filter_map(Device::guest) {
            if let Err(error) = self.room(Some(id)).await {
                eprintln!("Konto {id} ist nicht geöffnet: {}", error.message);
            }
        }
    }

    async fn shut(&self, guest: &str) {
        let mut guests = self.guests.lock().await;
        if let Some((room, running)) = guests.remove(guest) {
            room.engine.shutdown();
            let _ = running.await;
        }
    }

    async fn empty(&self, guest: &str) -> Result<(), EngineError> {
        let engine = {
            let mut guests = self.guests.lock().await;
            self.leaving().insert(guest.into());
            self.open(&mut guests, guest).await?.engine
        };
        self.loader.rest().await;
        let erased = engine.erase_account().await;
        self.shut(guest).await;
        erased?;
        let folder = self.folder.join(guest);
        let removed = spawn_blocking(move || fs::remove_dir_all(folder)).await;
        removed
            .map_err(|_| unavailable())?
            .map_err(|error| EngineError::new("storage", error.to_string()))
    }

    pub async fn stop(&self) {
        let guests = std::mem::take(&mut *self.guests.lock().await);
        for (room, _) in guests.values() {
            room.engine.shutdown();
        }
        join_all(guests.into_values().map(|(_, running)| running)).await;
    }

    async fn awaiting(&self, query: &str) -> Room {
        let guests = self.guests.lock().await;
        let mut rooms = guests.values().map(|(room, _)| room);
        let waits = rooms.find(|room| room.engine.expects_login(query));
        waits.unwrap_or(&self.owner).clone()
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

    fn messages(&self) -> broadcast::Receiver<Addressed> {
        self.messages.subscribe()
    }

    fn dispatch(&self, guest: Option<String>, command: String, args: Value) -> Answer<Value> {
        let accounts = Arc::clone(self);
        async move {
            let room = accounts.room(guest.as_deref()).await?;
            if let Some(answer) = accounts.run_loader(&room, &command, &args).await {
                return answer;
            }
            let mut answer = room.engine.dispatch(&command, args).await;
            accounts.after(&room, &command, &mut answer).await;
            answer
        }
        .boxed()
    }

    fn contribute(&self, from: String, packed: Vec<u8>) -> Answer<bool> {
        let engine = Arc::clone(&self.owner.engine);
        async move { engine.contribute(&from, packed).await }.boxed()
    }

    fn picture(&self, guest: Option<String>, name: String) -> Answer<Vec<u8>> {
        let accounts = Arc::clone(self);
        async move {
            let room = accounts.room(guest.as_deref()).await?;
            room.engine.catalog_picture(&name).await
        }
        .boxed()
    }

    fn finish_steam_login(&self, query: String) -> Answer<()> {
        let accounts = Arc::clone(self);
        async move {
            let room = accounts.awaiting(&query).await;
            let answer = room.engine.steam_finish_login(&query).await;
            accounts.follow_steam(&room).await;
            answer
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
            accounts.shut(&guest).await;
        }
        .boxed()
    }

    fn erase(&self, guest: String) -> Answer<()> {
        let accounts = Arc::clone(self);
        async move {
            if !is_uuid(&guest) {
                return Err(unavailable());
            }
            accounts.empty(&guest).await.map_err(|error| {
                eprintln!("Konto löschen: {}", error.message);
                accounts.reopen(&guest);
                EngineError::new(
                    "storage",
                    "Dein Konto ließ sich gerade nicht löschen. Versuch es gleich noch einmal.",
                )
            })
        }
        .boxed()
    }

    fn reopen(&self, guest: &str) {
        self.leaving().remove(guest);
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::types::{Notice, NoticeKind};

    use super::*;

    #[tokio::test]
    async fn a_flood_of_messages_ends_early_while_every_event_still_arrives() {
        let (sender, received) = unbounded_channel();
        let messages = broadcast::Sender::new(MESSAGES);
        let mut letters = messages.subscribe();
        let events = forward(received, MESSAGES, None, messages);
        let mut shown = events.subscribe();
        drop(events);
        let sent = 2 * MOST_MESSAGES;
        for number in 0..sent {
            let notice = Notice {
                key: number.to_string(),
                kind: NoticeKind::Bargain,
                title: String::new(),
                text: String::new(),
                item: None,
                at: 0,
                seen: false,
            };
            sender.send(EngineEvent::Notice(notice)).unwrap();
        }
        drop(sender);
        for _ in 0..sent {
            shown.recv().await.unwrap();
        }
        assert!(shown.recv().await.is_err());
        for _ in 0..MOST_MESSAGES {
            letters.recv().await.unwrap();
        }
        assert!(letters.recv().await.is_err());
    }
}
