use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use skinwatch_core::types::UnixMs;
use skinwatch_steam::SteamError;
use skinwatch_steam::catalog::Catalog;
use skinwatch_steam::inventory::{self, OwnedItems};
use tokio::sync::{Semaphore, SemaphorePermit};
use tokio::time::{sleep, timeout};

use crate::pricing::StoredAverages;
use crate::schedule::MINUTE;
use crate::state::{Host, MarketState, State, StoredRates, StoredSales};
use crate::{Engine, EngineError, blocking};

pub const MOST_ENTRIES: usize = 300;
pub const MOST_PURCHASES: usize = 2_000;
pub const LARGEST_INVENTORY: usize = 3 * 512 * 1024;
pub const CACHE_KILOBYTES: i64 = 256;
pub const INVENTORY_PAUSE: i64 = 10 * MINUTE;
const BUNDLE: Duration = Duration::from_secs(2);
const WINDOW: i64 = 10 * MINUTE;
const OWN_REQUESTS: usize = 15;
const ALL_REQUESTS: usize = 60;
const OWN_LOOKS: usize = 40;
const ALL_LOOKS: usize = 120;
const OWN_PICTURES: usize = 100;
const ALL_PICTURES: usize = 600;
const BETWEEN_INVENTORIES: i64 = 3_000;
const LONGEST_LINE: Duration = Duration::from_secs(30);
const PAUSE_AFTER_LIMIT: i64 = 10 * MINUTE;
const GUESTS_AT_WORK: usize = 3;

pub(crate) struct Guest {
    pub main: Arc<Engine>,
    id: u64,
    account: PathBuf,
    turn: Semaphore,
}

type Requests = Mutex<Vec<(UnixMs, PathBuf)>>;

pub(crate) struct Visits {
    next: AtomicU64,
    outside: Requests,
    looks: Requests,
    pictures: Requests,
    pub inventory_at: tokio::sync::Mutex<UnixMs>,
    turns: Semaphore,
    background: Semaphore,
    pub saves: Semaphore,
}

impl Default for Visits {
    fn default() -> Self {
        Self {
            next: AtomicU64::default(),
            outside: Mutex::default(),
            looks: Mutex::default(),
            pictures: Mutex::default(),
            inventory_at: tokio::sync::Mutex::default(),
            turns: Semaphore::new(GUESTS_AT_WORK),
            background: Semaphore::new(1),
            saves: Semaphore::new(1),
        }
    }
}

struct Offer {
    host: Host,
    markets: Vec<MarketState>,
    catalog: Arc<Catalog>,
    sales: StoredSales,
    averages: StoredAverages,
    rates: Option<StoredRates>,
    names: Arc<HashSet<Arc<str>>>,
}

impl Guest {
    pub fn new(main: Arc<Engine>, account: PathBuf) -> Self {
        let id = main.visits.next.fetch_add(1, Ordering::Relaxed);
        Self {
            main,
            id,
            account,
            turn: Semaphore::new(1),
        }
    }

    fn leave(&self) {
        self.main.state().guests.remove(&self.id);
    }
}

impl Drop for Guest {
    fn drop(&mut self) {
        self.leave();
    }
}

impl State {
    fn offer(&self, wishes: &HashMap<String, UnixMs>) -> Offer {
        let markets = self.markets.iter();
        let markets = markets.filter(|market| self.is_enabled(market) && !market.is_closed());
        let markets = markets.map(|market| {
            let mut shown = market.shown();
            if market.asks_per_item() {
                shown.prices = Arc::new(market.prices_since(wishes));
            }
            shown
        });
        Offer {
            host: Host {
                refresh_minutes: self.settings.refresh_minutes,
                rotation: self.wanted().len() + self.wanted_by_guests().len(),
                revision: self.revision,
            },
            markets: markets.collect(),
            catalog: self.catalog.clone(),
            sales: self.sales.clone(),
            averages: self.averages.clone(),
            rates: self.rates.clone(),
            names: self.names.clone(),
        }
    }

    fn accept(&mut self, offer: Offer) {
        let known = self.host.replace(offer.host);
        if known.is_none_or(|known| known.revision != offer.host.revision) {
            self.prices_changed();
        }
        self.markets = offer.markets;
        self.catalog = offer.catalog;
        self.sales = offer.sales;
        self.averages = offer.averages;
        self.rates = offer.rates;
        self.names = offer.names;
        self.dirty.state = true;
    }
}

impl Engine {
    pub(crate) fn prices(&self) -> &Self {
        self.guest.as_ref().map_or(self, |guest| &guest.main)
    }

    pub(crate) fn only_owner(&self) -> Result<(), EngineError> {
        match self.guest {
            None => Ok(()),
            Some(_) => Err(EngineError::new(
                "owner_only",
                "Das kann nur der Betreiber von Skinwatch.",
            )),
        }
    }

    pub(crate) fn mirror(&self) {
        let Some(guest) = &self.guest else {
            return;
        };
        self.pass_wishes();
        let wishes = self.state().wishes(self.now());
        let offer = guest.main.state().offer(&wishes);
        self.state().accept(offer);
    }

    pub(crate) fn pass_wishes(&self) {
        if let Some(guest) = &self.guest {
            let wanted = self.state().wanted();
            guest.main.hear(guest.id, wanted);
        }
    }

    fn hear(&self, guest: u64, mut names: Vec<String>) {
        {
            let mut state = self.state();
            names.retain(|name| state.knows(name));
            if state.guests.get(&guest) == Some(&names) {
                return;
            }
            state.guests.insert(guest, names);
        }
        self.wake.notify_one();
    }

    pub(crate) fn ask_main(&self, names: &[String]) {
        if let Some(guest) = &self.guest {
            let main = &guest.main;
            main.state().queue_for_guest(names, main.now());
            main.wake.notify_one();
        }
    }

    pub(crate) async fn mirror_loop(&self, guest: &Guest) {
        let mut offered = guest.main.offered.subscribe();
        loop {
            self.mirror();
            self.publish().await;
            if offered.changed().await.is_err() {
                return;
            }
            sleep(BUNDLE).await;
        }
    }

    pub(crate) fn leave(&self) {
        if let Some(guest) = &self.guest {
            guest.leave();
        }
    }

    pub(crate) async fn compute<T: Send + 'static>(
        &self,
        work: impl FnOnce() -> T + Send + 'static,
    ) -> Result<T, EngineError> {
        let Some(guest) = &self.guest else {
            return blocking(work).await;
        };
        let _own = guest.turn.acquire().await;
        let _shared = guest.main.visits.turns.acquire().await;
        blocking(work).await
    }

    pub(crate) async fn background(&self) -> Option<SemaphorePermit<'_>> {
        let visits = &self.guest.as_ref()?.main.visits;
        visits.background.acquire().await.ok()
    }

    pub(crate) fn may_ask_outside(&self) -> Result<(), EngineError> {
        self.may_ask(|visits| &visits.outside, OWN_REQUESTS, ALL_REQUESTS)
    }

    pub(crate) fn may_ask_csfloat(&self) -> Result<(), EngineError> {
        self.may_ask(|visits| &visits.looks, OWN_LOOKS, ALL_LOOKS)
    }

    pub(crate) fn may_ask_pictures(&self) -> Result<(), EngineError> {
        self.may_ask(|visits| &visits.pictures, OWN_PICTURES, ALL_PICTURES)
    }

    fn may_ask(
        &self,
        requests: fn(&Visits) -> &Requests,
        most_own: usize,
        most: usize,
    ) -> Result<(), EngineError> {
        let Some(guest) = &self.guest else {
            return Ok(());
        };
        let now = self.now();
        let recent = requests(&guest.main.visits).lock();
        let mut recent = recent.unwrap_or_else(PoisonError::into_inner);
        recent.retain(|(at, _)| (0..WINDOW).contains(&(now - at)));
        let own = recent.iter().filter(|(_, from)| *from == guest.account);
        if own.count() >= most_own || recent.len() >= most {
            return Err(EngineError::new(
                "rate_limited",
                "Das waren gerade viele Anfragen. Versuch es in 10 Minuten noch einmal.",
            ));
        }
        recent.push((now, guest.account.clone()));
        Ok(())
    }

    pub(crate) async fn fetch_inventory(
        &self,
        steam_id: &str,
        catalog: &Catalog,
    ) -> Result<OwnedItems, SteamError> {
        let Some(guest) = &self.guest else {
            return inventory::fetch(&self.http, steam_id, catalog).await;
        };
        let line = guest.main.visits.inventory_at.lock();
        let Ok(mut free_at) = timeout(LONGEST_LINE, line).await else {
            return Err(SteamError::RateLimited);
        };
        let wait = Some(*free_at - self.now()).filter(|wait| *wait <= PAUSE_AFTER_LIMIT);
        let wait = wait.and_then(|wait| u64::try_from(wait).ok());
        let wait = Duration::from_millis(wait.unwrap_or_default());
        if wait > LONGEST_LINE {
            return Err(SteamError::RateLimited);
        }
        sleep(wait).await;
        let result = inventory::fetch(&self.http, steam_id, catalog).await;
        let pause = match result {
            Err(SteamError::RateLimited) => PAUSE_AFTER_LIMIT,
            _ => BETWEEN_INVENTORIES,
        };
        *free_at = self.now() + pause;
        result
    }
}
