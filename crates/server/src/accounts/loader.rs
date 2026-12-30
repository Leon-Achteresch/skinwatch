use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, PoisonError};
use std::time::Duration;
use std::{fs, path::PathBuf};

use futures::future::BoxFuture;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use skinwatch_core::now_ms;
use skinwatch_core::types::UnixMs;
use skinwatch_engine::{EngineError, MatchDraft};
use skinwatch_steam::sharing::{Refusal, find_code, is_access};
use tokio::sync::{Mutex, Notify};
use tokio::time::sleep;

use super::{Accounts, Room};
use crate::ServerEvent;
use crate::files::write_private;
use crate::login::Limit;

const FILE: &str = "match-loading.json";
const EVENT: &str = "match-loading";
const TICK: Duration = Duration::from_secs(60);
const PAUSE_WHEN_DOWN: Duration = Duration::from_secs(5 * 60);
const MINUTE: UnixMs = 60 * 1000;
const LOOK_EVERY: UnixMs = 30 * MINUTE;
const ASK_AGAIN: UnixMs = 5 * MINUTE;
const REFUSED_FOR: UnixMs = 24 * 60 * MINUTE;
const TRIES_PER_MATCH: u8 = 3;
const TRY_WINDOW: UnixMs = 15 * MINUTE;
const TRIES_TO_START: usize = 5;
const TRIES_FOR_ALL: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Missed {
    Early,
    Gone,
    Broken,
    Unavailable,
}

pub trait MatchSource: Send + Sync + 'static {
    fn next(
        &self,
        steam_id: String,
        access: String,
        known: String,
    ) -> BoxFuture<'_, Result<Option<String>, Refusal>>;
    fn load(&self, code: String) -> BoxFuture<'_, Result<MatchDraft, Missed>>;
    fn rest(&self) {}
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Problem {
    Access,
    Steam,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Order {
    steam_id: String,
    access: String,
    code: String,
    is_open: bool,
    since: UnixMs,
    looked_at: Option<UnixMs>,
    due_at: UnixMs,
    loaded: u32,
    tries: u8,
    problem: Option<Problem>,
}

impl Order {
    fn finish(&mut self, code: String) {
        self.code = code;
        self.is_open = false;
        self.tries = 0;
    }

    fn try_later(&mut self, code: String, now: UnixMs) {
        self.tries += 1;
        match self.tries < TRIES_PER_MATCH {
            true => self.due_at = now + LOOK_EVERY * UnixMs::from(self.tries),
            false => self.finish(code),
        }
    }
}

#[derive(Deserialize)]
struct Wish {
    access: String,
    code: String,
    agreed: bool,
}

pub struct Loader {
    source: Option<Arc<dyn MatchSource>>,
    turn: Mutex<()>,
    wanted: Notify,
    busy: std::sync::Mutex<Option<PathBuf>>,
    is_down: AtomicBool,
    tries: Limit<PathBuf>,
}

fn storage(error: &io::Error) -> EngineError {
    eprintln!("Das automatische Laden ist nicht gespeichert: {error}");
    EngineError::new("storage", "Das ließ sich auf dem Server nicht speichern.")
}

fn refused(refusal: Refusal) -> EngineError {
    match refusal {
        Refusal::Access => EngineError::new(
            "invalid_access",
            "Steam nimmt diesen Zugangscode nicht an. Er muss zu deinem verbundenen Steam-Konto gehören.",
        ),
        Refusal::Code => EngineError::new(
            "invalid_code",
            "Dieser Match-Code gehört nicht zu deinem Steam-Konto. Nimm den von derselben Seite.",
        ),
        Refusal::Unavailable => EngineError::new(
            "steam_unavailable",
            "Steam antwortet gerade nicht. Versuch es in ein paar Minuten noch einmal.",
        ),
    }
}

impl Loader {
    pub fn new(source: Option<Arc<dyn MatchSource>>) -> Self {
        Self {
            source,
            turn: Mutex::default(),
            wanted: Notify::new(),
            busy: std::sync::Mutex::default(),
            is_down: AtomicBool::default(),
            tries: Limit::new(TRY_WINDOW, TRIES_TO_START, TRIES_FOR_ALL),
        }
    }

    pub async fn rest(&self) {
        drop(self.turn.lock().await);
    }

    fn set_busy(&self, room: Option<&Room>) {
        let folder = room.map(|room| room.folder.clone());
        *self.busy.lock().unwrap_or_else(PoisonError::into_inner) = folder;
    }

    fn status(&self, room: &Room) -> Value {
        let order = room.order();
        let busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        let is_down = self.is_down.load(Ordering::Relaxed);
        let problem = order
            .as_ref()
            .and_then(|order| order.problem.or(is_down.then_some(Problem::Steam)));
        let (matches, replays) = room.engine.match_limits();
        json!({
            "available": self.source.is_some(),
            "active": order.is_some(),
            "loading": order.is_some() && busy.as_ref() == Some(&room.folder),
            "since": order.as_ref().map(|order| order.since),
            "lookedAt": order.as_ref().and_then(|order| order.looked_at),
            "loaded": order.map_or(0, |order| order.loaded),
            "problem": problem,
            "matches": matches,
            "replays": replays,
        })
    }

    fn tell(&self, room: &Room) {
        let _ = room.events.send(ServerEvent {
            name: EVENT.into(),
            payload: self.status(room),
        });
    }
}

impl Room {
    fn order(&self) -> Option<Order> {
        let order = fs::read(self.folder.join(FILE)).ok()?;
        let order: Order = serde_json::from_slice(&order).ok()?;
        Some(order).filter(|order| self.engine.steam_id().as_ref() == Some(&order.steam_id))
    }

    fn keep(&self, order: &Order) -> Result<(), EngineError> {
        serde_json::to_vec(order)
            .map_err(io::Error::from)
            .and_then(|order| write_private(&self.folder.join(FILE), &order))
            .map_err(|error| storage(&error))
    }

    fn forget_order(&self) -> Result<(), EngineError> {
        match fs::remove_file(self.folder.join(FILE)) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(storage(&error)),
            _ => Ok(()),
        }
    }
}

impl Accounts {
    pub(super) async fn run_loader(
        &self,
        room: &Room,
        command: &str,
        args: &Value,
    ) -> Option<Result<Value, EngineError>> {
        let done = match command {
            "match_loading" => Ok(()),
            "start_match_loading" => self.start_loading(room, args).await,
            "stop_match_loading" => self.stop_loading(room).await,
            _ => return None,
        };
        Some(done.map(|()| self.loader.status(room)))
    }

    pub(super) async fn after(
        &self,
        room: &Room,
        command: &str,
        answer: &mut Result<Value, EngineError>,
    ) {
        match (command, answer) {
            ("steam_logout" | "steam_set_profile", _) => {
                self.follow_steam(room).await;
            }
            ("export_account", Ok(Value::Object(data))) => {
                data.insert("matchLoading".into(), self.loader.status(room));
            }
            _ => {}
        }
    }

    pub(super) async fn follow_steam(&self, room: &Room) {
        let _turn = self.loader.turn.lock().await;
        if room.folder.join(FILE).exists() && room.order().is_none() {
            let _ = room.forget_order();
            self.loader.tell(room);
        }
    }

    async fn start_loading(&self, room: &Room, args: &Value) -> Result<(), EngineError> {
        let source = self.loader.source.as_ref().ok_or_else(|| {
            EngineError::new(
                "unsupported",
                "Das ist auf diesem Server nicht eingerichtet. Frag den Betreiber.",
            )
        })?;
        let invalid = |message: &str| EngineError::new("invalid_input", message);
        let wish = Wish::deserialize(args).map_err(|_| invalid("Es fehlt eine Angabe."))?;
        if !wish.agreed {
            return Err(invalid("Stimm zuerst dem Hinweis zu."));
        }
        let access = wish.access.trim();
        if !is_access(access) {
            return Err(EngineError::new(
                "invalid_access",
                "Der Zugangscode hat die Form ABCD-12345-EFGH.",
            ));
        }
        let code = find_code(&wish.code).ok_or_else(|| {
            EngineError::new(
                "invalid_code",
                "Der Match-Code beginnt mit CSGO- und hat danach fünf Gruppen.",
            )
        })?;
        let steam_id = room
            .engine
            .steam_id()
            .ok_or_else(|| EngineError::new("no_account", "Verbinde zuerst dein Steam-Konto."))?;
        if !self.loader.tries.take(room.folder.clone(), now_ms()) {
            return Err(EngineError::new(
                "too_many_tries",
                "Zu viele Versuche. Warte 15 Minuten.",
            ));
        }
        let known = source.next(steam_id.clone(), access.into(), code.into());
        known.await.map_err(refused)?;
        {
            let _turn = self.loader.turn.lock().await;
            if !self.is_open(room).await || room.engine.steam_id().as_ref() != Some(&steam_id) {
                return Err(EngineError::new(
                    "busy",
                    "Dein Konto hat sich gerade geändert. Versuch es noch einmal.",
                ));
            }
            room.keep(&Order {
                steam_id,
                access: access.into(),
                code: code.into(),
                is_open: true,
                since: now_ms(),
                looked_at: None,
                due_at: 0,
                loaded: 0,
                tries: 0,
                problem: None,
            })?;
        }
        self.loader.tell(room);
        self.loader.wanted.notify_one();
        Ok(())
    }

    async fn stop_loading(&self, room: &Room) -> Result<(), EngineError> {
        let _turn = self.loader.turn.lock().await;
        room.forget_order()?;
        self.loader.tell(room);
        Ok(())
    }

    async fn is_open(&self, room: &Room) -> bool {
        let rooms = self.rooms().await;
        let mut engines = rooms.iter().map(|room| &room.engine);
        engines.any(|engine| Arc::ptr_eq(engine, &room.engine))
    }

    pub async fn load_matches(self: Arc<Self>) {
        let Some(source) = self.loader.source.clone() else {
            return;
        };
        loop {
            let pause = match self.look(&*source, now_ms()).await {
                Ok(true) => continue,
                Ok(false) => TICK,
                Err(_) => PAUSE_WHEN_DOWN,
            };
            source.rest();
            tokio::select! {
                () = sleep(pause) => {}
                () = self.loader.wanted.notified() => {}
            }
        }
    }

    pub(crate) async fn look(&self, source: &dyn MatchSource, now: UnixMs) -> Result<bool, Missed> {
        let looked = self.look_at_all(source, now).await;
        let is_down = looked.is_err();
        if self.loader.is_down.swap(is_down, Ordering::Relaxed) != is_down {
            for room in self.rooms().await {
                self.loader.tell(&room);
            }
        }
        looked
    }

    async fn look_at_all(&self, source: &dyn MatchSource, now: UnixMs) -> Result<bool, Missed> {
        let mut has_more = false;
        for room in self.rooms().await {
            if let Some(order) = room.order().filter(|order| order.due_at <= now) {
                has_more |= self.load_one(source, &room, order, now).await?;
            }
        }
        Ok(has_more)
    }

    async fn load_one(
        &self,
        source: &dyn MatchSource,
        room: &Room,
        order: Order,
        now: UnixMs,
    ) -> Result<bool, Missed> {
        let next = match order.is_open {
            true => Ok(Some(order.code.clone())),
            false => {
                let Order {
                    steam_id,
                    access,
                    code,
                    ..
                } = order.clone();
                source.next(steam_id, access, code).await
            }
        };
        let code = match next {
            Ok(Some(code)) => code,
            refused => {
                self.change(room, &order, |order| match refused {
                    Err(Refusal::Unavailable) => {
                        order.problem = Some(Problem::Steam);
                        order.due_at = now + ASK_AGAIN;
                    }
                    Err(_) => {
                        order.problem = Some(Problem::Access);
                        order.due_at = now + REFUSED_FOR;
                    }
                    Ok(_) => {
                        order.problem = None;
                        order.looked_at = Some(now);
                        order.due_at = now + LOOK_EVERY;
                    }
                })
                .await;
                return Ok(false);
            }
        };
        self.loader.set_busy(Some(room));
        self.loader.tell(room);
        let loaded = source.load(code.clone()).await;
        self.loader.set_busy(None);
        if matches!(loaded, Err(Missed::Unavailable)) {
            self.loader.tell(room);
            return Err(Missed::Unavailable);
        }
        let _turn = self.loader.turn.lock().await;
        let Some(mut order) = self.unchanged(room, &order).await else {
            self.loader.tell(room);
            return Ok(false);
        };
        order.problem = None;
        order.looked_at = Some(now);
        match loaded {
            Ok(mut draft) => {
                draft.makes_room = true;
                match room.engine.save_match(draft).await {
                    Ok(_) => {
                        order.loaded += 1;
                        order.finish(code);
                    }
                    Err(error) if error.code == "invalid_input" => order.finish(code),
                    Err(error) => {
                        eprintln!("Ein Match ist nicht gespeichert: {}", error.message);
                        match error.code {
                            "storage" => order.due_at = now + LOOK_EVERY,
                            _ => order.try_later(code, now),
                        }
                    }
                }
            }
            Err(Missed::Gone) => order.finish(code),
            Err(Missed::Early) => order.due_at = now + LOOK_EVERY,
            Err(Missed::Broken | Missed::Unavailable) => order.try_later(code, now),
        }
        let has_more = order.due_at <= now;
        let kept = room.keep(&order);
        self.loader.tell(room);
        kept.map(|()| has_more).map_err(|_| Missed::Unavailable)
    }

    async fn unchanged(&self, room: &Room, before: &Order) -> Option<Order> {
        let order = room.order().filter(|order| order.since == before.since);
        match self.is_open(room).await {
            true => order,
            false => None,
        }
    }

    async fn change(&self, room: &Room, before: &Order, change: impl FnOnce(&mut Order)) {
        let _turn = self.loader.turn.lock().await;
        if let Some(mut order) = self.unchanged(room, before).await {
            change(&mut order);
            let _ = room.keep(&order);
        }
        self.loader.tell(room);
    }
}
