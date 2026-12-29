mod account;
mod account_data;
mod alerts;
mod api;
mod archive;
mod colors;
mod commands;
mod contribute;
mod db;
mod depot;
mod floats;
mod guest;
mod insight;
mod loadouts;
mod login;
mod looks;
mod matches;
mod one_site;
mod pricing;
mod profile;
mod refresh;
mod schedule;
mod specimen;
mod state;
#[cfg(test)]
mod tests;
mod trade_ups;
mod urls;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

pub use account_data::{AccountArchive, AccountData, Adopted, StoredAlert, read_account};
use alerts::PlanCache;
pub use api::COMMANDS;
pub use archive::{ARCHIVE_REFUSED, ArchivedPrices, PriceArchive};
pub use contribute::{Contribution, Demand};
use db::Db;
pub use depot::{StoredNotice, StoredPurchase};
pub use floats::kind_of_picture;
use floats::{CSFLOAT_URL, FloatMemory, PICTURES_AT_ONCE};
use guest::{Guest, Visits};
use insight::BargainCache;
pub use loadouts::has_weapon;
use login::Login;
pub use looks::{StoredLook, StoredPick};
pub use matches::MatchDraft;
pub use profile::StoredProfile;
use schedule::Schedule;
use serde::Serialize;
use skinwatch_core::http::Http;
use skinwatch_core::rates::RATES_URL;
use skinwatch_core::types::{AlertEvent, AppState, Notice, PriceSource, UnixMs, WidgetSnapshot};
use skinwatch_markets::priority::steam::AVERAGES_URL;
use skinwatch_markets::{SharedMarket, all_markets};
use skinwatch_steam::catalog::Catalog;
use skinwatch_steam::profile::COMMUNITY_URL;
pub use state::{Entry, Price, Prices, StoredInventory};
use state::{MarketState, State};
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::{Notify, Semaphore, watch};
use trade_ups::IdeaCache;

const PARALLEL_REQUESTS: usize = 6;

pub struct EngineConfig {
    pub data_dir: PathBuf,
    pub rates_url: String,
    pub steam_url: String,
    pub csfloat_url: String,
    pub averages_url: String,
    pub markets: Vec<SharedMarket>,
    pub archive: Option<Arc<dyn PriceArchive>>,
    pub accounts: Option<Arc<dyn AccountArchive>>,
    pub main: Option<Arc<Engine>>,
}

impl EngineConfig {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            rates_url: RATES_URL.into(),
            steam_url: COMMUNITY_URL.into(),
            csfloat_url: CSFLOAT_URL.into(),
            averages_url: AVERAGES_URL.into(),
            markets: all_markets(),
            archive: None,
            accounts: None,
            main: None,
        }
    }

    pub fn guest(
        data_dir: PathBuf,
        main: Arc<Engine>,
        accounts: Option<Arc<dyn AccountArchive>>,
    ) -> Self {
        Self {
            data_dir,
            rates_url: main.rates_url.clone(),
            steam_url: main.steam_url.clone(),
            csfloat_url: main.csfloat_url.clone(),
            averages_url: main.averages_url.clone(),
            markets: Vec::new(),
            archive: None,
            accounts,
            main: Some(main),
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
    ProfileUpdated,
    TradeUpsUpdated,
    LooksUpdated,
    MatchesUpdated,
    Alert(AlertEvent),
    Notice(Notice),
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
    csfloat_url: String,
    averages_url: String,
    data_dir: PathBuf,
    matches: tokio::sync::Mutex<()>,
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
    bargains: tokio::sync::Mutex<BargainCache>,
    ideas: tokio::sync::Mutex<HashMap<PriceSource, IdeaCache>>,
    floats: tokio::sync::Mutex<FloatMemory>,
    requests: Semaphore,
    pictures: tokio::sync::Mutex<HashMap<String, Vec<u8>>>,
    picture_turns: Semaphore,
    inventory_slot: Semaphore,
    rates_loading: watch::Sender<bool>,
    login: watch::Sender<Login>,
    stopped: watch::Sender<bool>,
    archive: Option<Arc<dyn PriceArchive>>,
    archive_lost: AtomicBool,
    archive_wanted: Notify,
    accounts: Option<Arc<dyn AccountArchive>>,
    account_wanted: Notify,
    erased: AtomicBool,
    guest: Option<Guest>,
    visits: Visits,
    offered: watch::Sender<()>,
    contributions: tokio::sync::Mutex<()>,
    wake: Notify,
    widget: Notify,
    inventory_wanted: Notify,
    depot_wanted: Notify,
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
        if config.main.is_some() {
            db.now(|connection| {
                connection.pragma_update(None, "cache_size", -guest::CACHE_KILOBYTES)
            })?;
        }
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
        if !state.catalog.has_details() || !state.catalog.has_contents() {
            state.catalog_schedule = Schedule::default();
        }
        let engine = Arc::new(Self {
            rates_url: config.rates_url,
            steam_url: config.steam_url,
            csfloat_url: config.csfloat_url,
            averages_url: config.averages_url,
            data_dir: config.data_dir.clone(),
            matches: tokio::sync::Mutex::default(),
            catalog_file,
            http: match &config.main {
                Some(main) => main.http.clone(),
                None => Http::default(),
            },
            secrets,
            events,
            clock,
            db,
            notice,
            hosts,
            state: Mutex::new(state),
            write: tokio::sync::Mutex::default(),
            plans: tokio::sync::Mutex::default(),
            bargains: tokio::sync::Mutex::default(),
            ideas: tokio::sync::Mutex::default(),
            floats: tokio::sync::Mutex::default(),
            requests: Semaphore::new(PARALLEL_REQUESTS),
            pictures: tokio::sync::Mutex::default(),
            picture_turns: Semaphore::new(PICTURES_AT_ONCE),
            inventory_slot: Semaphore::new(1),
            rates_loading: watch::Sender::new(false),
            login: watch::Sender::default(),
            stopped: watch::Sender::new(false),
            archive: config.archive,
            archive_lost: AtomicBool::new(false),
            archive_wanted: Notify::new(),
            accounts: config.accounts,
            account_wanted: Notify::new(),
            erased: AtomicBool::new(false),
            guest: config.main.map(|main| Guest::new(main, config.data_dir)),
            visits: Visits::default(),
            offered: watch::Sender::new(()),
            contributions: tokio::sync::Mutex::default(),
            wake: Notify::new(),
            widget: Notify::new(),
            inventory_wanted: Notify::new(),
            depot_wanted: Notify::new(),
        });
        engine.mirror();
        Ok(engine)
    }

    pub fn startup_notice(&self) -> Option<&str> {
        self.notice.as_deref()
    }

    pub async fn run(&self) {
        if let Some(guest) = &self.guest {
            self.until_stopped(async {
                tokio::join!(
                    self.mirror_loop(guest),
                    self.inventory_loop(),
                    self.widget_loop(),
                    self.depot_loop(),
                    self.account_loop()
                );
            })
            .await;
            return self.leave();
        }
        self.until_stopped(async {
            tokio::join!(
                self.price_loop(),
                self.daily_loop(),
                self.inventory_loop(),
                self.widget_loop(),
                self.depot_loop(),
                self.archive_loop(),
                self.account_loop()
            );
        })
        .await;
    }

    pub async fn collect(&self) {
        let waits = !self.state().follows;
        if waits {
            self.follow(None);
        }
        self.until_stopped(async {
            tokio::join!(self.price_loop(), self.archive_loop());
        })
        .await;
    }

    async fn until_stopped(&self, work: impl Future<Output = ()>) {
        let mut stopped = self.stopped.subscribe();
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
        if !matches!(event, EngineEvent::PricesUpdated | EngineEvent::Widget(_)) {
            self.account_wanted.notify_one();
        }
        let _ = self.events.send(event);
    }
}
