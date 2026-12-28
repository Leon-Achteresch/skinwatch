mod account;
mod alerts;
mod api;
mod archive;
mod commands;
mod db;
mod loadouts;
mod login;
mod refresh;
mod schedule;
mod state;
#[cfg(test)]
mod tests;
mod urls;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use alerts::PlanCache;
pub use api::COMMANDS;
pub use archive::{ARCHIVE_REFUSED, ArchivedPrices, PriceArchive};
use db::Db;
use login::Login;
use schedule::Schedule;
use serde::Serialize;
use skinwatch_core::http::Http;
use skinwatch_core::rates::RATES_URL;
use skinwatch_core::types::{AlertEvent, AppState, UnixMs, WidgetSnapshot};
use skinwatch_markets::{SharedMarket, all_markets};
use skinwatch_steam::catalog::Catalog;
use skinwatch_steam::profile::COMMUNITY_URL;
use state::{MarketState, State};
pub use state::{Price, Prices};
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::{Notify, Semaphore, watch};

const PARALLEL_REQUESTS: usize = 6;

pub struct EngineConfig {
    pub data_dir: PathBuf,
    pub rates_url: String,
    pub steam_url: String,
    pub markets: Vec<SharedMarket>,
    pub archive: Option<Arc<dyn PriceArchive>>,
}

impl EngineConfig {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            rates_url: RATES_URL.into(),
            steam_url: COMMUNITY_URL.into(),
            markets: all_markets(),
            archive: None,
        }
    }
}

pub trait Secrets: Send + Sync {
    fn get(&self, id: &str) -> Result<Option<String>, EngineError>;
    fn set(&self, id: &str, value: &str) -> Result<(), EngineError>;
    fn delete(&self, id: &str) -> Result<(), EngineError>;
}

#[derive(Debug, Clone, PartialEq)]
pub enum EngineEvent {
    StateChanged(AppState),
    PricesUpdated,
    InventoryUpdated,
    EntriesUpdated,
    LoadoutsUpdated,
    Alert(AlertEvent),
    Widget(WidgetSnapshot),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[error("{message}")]
pub struct EngineError {
    pub code: &'static str,
    pub message: String,
}

impl EngineError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn invalid(message: &str) -> Self {
        Self::new("invalid_input", message)
    }

    fn internal() -> Self {
        Self::new("internal", "Unerwarteter Fehler in Skinwatch.")
    }
}

type Clock = Box<dyn Fn() -> UnixMs + Send + Sync>;

pub struct Engine {
    rates_url: String,
    steam_url: String,
    catalog_file: PathBuf,
    http: Http,
    secrets: Arc<dyn Secrets>,
    events: UnboundedSender<EngineEvent>,
    clock: Clock,
    db: Db,
    notice: Option<String>,
    hosts: HashSet<String>,
    state: Mutex<State>,
    write: tokio::sync::Mutex<()>,
    plans: tokio::sync::Mutex<PlanCache>,
    requests: Semaphore,
    inventory_slot: Semaphore,
    rates_loading: watch::Sender<bool>,
    login: watch::Sender<Login>,
    stopped: watch::Sender<bool>,
    archive: Option<Arc<dyn PriceArchive>>,
    archive_lost: AtomicBool,
    archive_wanted: Notify,
    wake: Notify,
    widget: Notify,
    inventory_wanted: Notify,
}

pub(crate) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, EngineError> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| EngineError::internal())
}

impl Engine {
    pub fn open(
        config: EngineConfig,
        secrets: Arc<dyn Secrets>,
        events: UnboundedSender<EngineEvent>,
    ) -> Result<Arc<Self>, EngineError> {
        Self::open_with_clock(config, secrets, events, Box::new(skinwatch_core::now_ms))
    }

    fn open_with_clock(
        config: EngineConfig,
        secrets: Arc<dyn Secrets>,
        events: UnboundedSender<EngineEvent>,
        clock: Clock,
    ) -> Result<Arc<Self>, EngineError> {
        let (db, notice) = Db::open(&config.data_dir, clock())?;
        let hosts = urls::known_hosts(&config.markets);
        let mut state = State {
            markets: config.markets.into_iter().map(MarketState::new).collect(),
            ..State::default()
        };
        for market in state.markets.iter_mut().filter(|market| market.takes_key()) {
            market.has_key = secrets.get(&market.key_id).is_ok_and(|key| key.is_some());
        }
        refresh::load_all(&db, &mut state)?;
        state.follow_clock(clock());
        let catalog_file = config.data_dir.join("catalog.json");
        state.catalog = Arc::new(Catalog::load(&catalog_file).unwrap_or_default());
        if !state.catalog.has_details() {
            state.catalog_schedule = Schedule::default();
        }
        Ok(Arc::new(Self {
            rates_url: config.rates_url,
            steam_url: config.steam_url,
            catalog_file,
            http: Http::default(),
            secrets,
            events,
            clock,
            db,
            notice,
            hosts,
            state: Mutex::new(state),
            write: tokio::sync::Mutex::default(),
            plans: tokio::sync::Mutex::default(),
            requests: Semaphore::new(PARALLEL_REQUESTS),
            inventory_slot: Semaphore::new(1),
            rates_loading: watch::Sender::new(false),
            login: watch::Sender::default(),
            stopped: watch::Sender::new(false),
            archive: config.archive,
            archive_lost: AtomicBool::new(false),
            archive_wanted: Notify::new(),
            wake: Notify::new(),
            widget: Notify::new(),
            inventory_wanted: Notify::new(),
        }))
    }

    pub fn startup_notice(&self) -> Option<&str> {
        self.notice.as_deref()
    }

    pub async fn run(&self) {
        let mut stopped = self.stopped.subscribe();
        let work = async {
            tokio::join!(
                self.price_loop(),
                self.daily_loop(),
                self.inventory_loop(),
                self.widget_loop(),
                self.archive_loop()
            );
        };
        let stop = async {
            let _ = stopped.wait_for(|stopped| *stopped).await;
        };
        tokio::select! {
            biased;
            () = stop => {}
            () = work => {}
        }
        self.save_all().await;
    }

    pub fn shutdown(&self) {
        self.stopped.send_replace(true);
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn now(&self) -> UnixMs {
        (self.clock)()
    }

    fn emit(&self, event: EngineEvent) {
        let _ = self.events.send(event);
    }
}
