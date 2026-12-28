use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use skinwatch_core::names::{market_hash_name, split_phase};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    AppState, CatalogItem, Cents, Comparison, FeeProfile, MarketAccess, MarketHealth, MarketInfo,
    MarketLink, MarketStatus, Offer, Plan, PlanOptions, PriceRange, Quote, SalesWindow, Settings,
    Side, Skin, SkinHit, SkinVariant, SteamAccount, UnixMs, WatchEntry,
};
use skinwatch_markets::{Coverage, Fetched, MarketQuote, SharedMarket, Trigger};
use skinwatch_planner::{ItemPrices, MarketTerms, PlanEntry, PricedQuote};
pub use skinwatch_planner::{best_offer, trustworthy_offers};
use skinwatch_steam::catalog::Catalog;
use skinwatch_steam::inventory::OwnedItems;

use crate::schedule::{DAY, Failure, HOUR, MINUTE, Schedule};

const ITEM_PAUSE: i64 = 3_000;
const PAUSE_AFTER_ITEM_ERROR: i64 = 5 * MINUTE;
const SALES_LIFETIME: i64 = 3 * DAY;
const OUTAGE_REMEMBERED: i64 = DAY;
const HEAD_START: i64 = 3 * MINUTE;
const COMPARABLE: usize = 100;
const MAX_OPENED: usize = 10;

fn is_current(at: UnixMs, now: UnixMs, max_age: i64) -> bool {
    (-MINUTE..=max_age).contains(&(now - at))
}

fn count(length: usize) -> u32 {
    u32::try_from(length).unwrap_or(u32::MAX)
}

pub type Sales = HashMap<String, Vec<SalesWindow>>;
pub type Prices = HashMap<Arc<str>, Price>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Price {
    pub ask_cents: Option<Cents>,
    pub ask_count: Option<u32>,
    pub bid_cents: Option<Cents>,
    pub bid_count: Option<u32>,
    pub fetched_at: UnixMs,
}

impl Price {
    pub fn new(quote: &MarketQuote, fetched_at: UnixMs) -> Option<Self> {
        let positive = |cents: Option<Cents>| cents.filter(|cents| *cents > 0);
        let (ask_cents, bid_cents) = (positive(quote.ask_cents), positive(quote.bid_cents));
        (ask_cents.is_some() || bid_cents.is_some()).then_some(Self {
            ask_cents,
            ask_count: quote.ask_count,
            bid_cents,
            bid_count: quote.bid_count,
            fetched_at,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub id: i64,
    pub side: Side,
    pub name: String,
    pub quantity: u32,
    pub target_cents: Option<Cents>,
    pub alert_enabled: bool,
    pub armed: bool,
    pub in_plan: bool,
    pub created_at: UnixMs,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredRates {
    pub fetched_at: UnixMs,
    pub rates: Arc<Rates>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StoredSales {
    pub fetched_at: UnixMs,
    pub sales: Arc<Sales>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredInventory {
    pub steam_id: String,
    pub fetched_at: UnixMs,
    pub owned: Arc<OwnedItems>,
}

pub struct MarketState {
    pub market: SharedMarket,
    pub info: MarketInfo,
    pub built_in_fees: FeeProfile,
    pub coverage: Coverage,
    pub trigger: Trigger,
    pub key_id: String,
    pub min_interval: i64,
    pub source_delay: i64,
    pub merges_phases: bool,
    pub has_key: bool,
    pub prices: Arc<Prices>,
    pub updated_at: Option<UnixMs>,
    pub failure: Option<Failure>,
    pub schedule: Schedule,
    pub started_at: UnixMs,
    pub finished_at: UnixMs,
    pub fetching: bool,
    pub asked: HashMap<String, UnixMs>,
    pub answered: HashMap<String, UnixMs>,
    pub queue: Vec<String>,
    pub opened: Vec<String>,
    pub wished_at: UnixMs,
    pub source: Option<String>,
    pub saved_at: UnixMs,
    pub fetched_at: UnixMs,
    pub archived_at: UnixMs,
}

impl MarketState {
    pub fn new(market: SharedMarket) -> Self {
        let millis = |time: Duration| i64::try_from(time.as_millis()).unwrap_or(DAY);
        Self {
            info: market.info(),
            built_in_fees: market.fees(),
            coverage: market.coverage(),
            trigger: market.trigger(),
            key_id: market.key_id(),
            min_interval: millis(market.min_interval()),
            source_delay: millis(market.source_delay()),
            merges_phases: market.merges_phases(),
            market,
            has_key: false,
            prices: Arc::default(),
            updated_at: None,
            failure: None,
            schedule: Schedule::default(),
            started_at: 0,
            finished_at: 0,
            fetching: false,
            asked: HashMap::new(),
            answered: HashMap::new(),
            queue: Vec::new(),
            opened: Vec::new(),
            wished_at: 0,
            source: None,
            saved_at: 0,
            fetched_at: 0,
            archived_at: 0,
        }
    }

    pub fn takes_key(&self) -> bool {
        matches!(
            self.info.access,
            MarketAccess::RequiresKey | MarketAccess::OptionalKey
        )
    }

    fn lacks_key(&self) -> bool {
        self.info.access == MarketAccess::RequiresKey && !self.has_key
    }

    fn is_closed(&self) -> bool {
        self.lacks_key() && self.source.is_none()
    }

    pub fn is_partial(&self, prices: usize, now: UnixMs) -> bool {
        let known = self.prices.len();
        !self.asks_per_item()
            && known >= COMPARABLE
            && prices < known / 2
            && self
                .updated_at
                .is_some_and(|at| is_current(at, now, self.source_delay + DAY))
    }

    pub fn leave_open(&mut self, name: &str) {
        self.opened.retain(|opened| opened != name);
        self.opened.insert(0, name.to_owned());
        self.opened.truncate(MAX_OPENED);
    }

    pub fn asks_per_item(&self) -> bool {
        self.coverage != Coverage::Everything
    }

    fn max_items(&self) -> usize {
        match self.coverage {
            Coverage::Everything => 0,
            Coverage::WantedOnly { max_items } => max_items,
        }
    }

    pub fn item_due(&self, name: &str, pause: i64, now: UnixMs) -> bool {
        let pause = pause.max(self.min_interval);
        self.asked
            .get(name)
            .is_none_or(|asked| now >= asked + pause)
    }

    pub fn pause(&self) -> i64 {
        if self.asks_per_item() {
            PAUSE_AFTER_ITEM_ERROR
        } else {
            self.min_interval
        }
    }

    fn max_age(&self, refresh: i64, wanted: usize) -> i64 {
        let rounds = match self.coverage {
            Coverage::Everything => 1,
            Coverage::WantedOnly { max_items } => wanted.div_ceil(max_items.max(1)).max(1),
        };
        let rounds = i64::try_from(rounds).unwrap_or(i64::MAX);
        let last_answer = refresh.max(self.min_interval.saturating_mul(rounds));
        last_answer.saturating_add(self.source_delay + HOUR)
    }

    fn error(&self, now: UnixMs) -> Option<String> {
        let failure = self.failure.as_ref()?;
        if failure.key_refused {
            return Some(failure.message.clone());
        }
        let minutes = (self.schedule.next_at - now + MINUTE - 1) / MINUTE;
        let waits_for_user = self.trigger == Trigger::UserOnly;
        let retry = match minutes {
            _ if self.fetching => "neuer Versuch läuft".into(),
            ..=0 if waits_for_user => "neuer Versuch beim nächsten Aktualisieren".into(),
            ..=0 => "neuer Versuch gleich".into(),
            1..=90 => format!("neuer Versuch in {minutes} Min."),
            _ => format!("neuer Versuch in {} Std.", (minutes + 59) / 60),
        };
        Some(format!("{}, {retry}", failure.message))
    }

    fn items_left(&self, now: UnixMs) -> usize {
        let recent = |asked: &&UnixMs| (0..self.min_interval).contains(&(now - **asked));
        let used = self.asked.values().filter(recent).count() + self.queue.len();
        self.max_items().saturating_sub(used)
    }

    fn health(&self, enabled: bool, refresh: i64, wanted: usize, now: UnixMs) -> MarketHealth {
        let asks_itself =
            self.trigger == Trigger::Automatic && (wanted > 0 || !self.asks_per_item());
        let max_age = self.max_age(refresh, wanted);
        match (&self.failure, self.updated_at) {
            _ if !enabled => MarketHealth::Disabled,
            _ if self.info.access == MarketAccess::LinkOnly => MarketHealth::LinkOnly,
            _ if self.is_closed() => MarketHealth::MissingKey,
            (Some(failure), Some(_)) if !failure.key_refused => MarketHealth::Stale,
            (Some(_), _) => MarketHealth::Failed,
            (None, Some(at)) if asks_itself && !is_current(at, now, max_age) => MarketHealth::Stale,
            (None, None) if self.fetching || asks_itself && self.schedule.ready(now) => {
                MarketHealth::Loading
            }
            _ => MarketHealth::Ok,
        }
    }
}

#[derive(Default)]
pub struct Dirty {
    pub state: bool,
    pub prices: bool,
    pub inventory: bool,
    pub entries: bool,
}

pub struct Job {
    pub index: usize,
    pub market: SharedMarket,
    pub access: MarketAccess,
    pub key_id: Option<String>,
    pub wanted: Vec<String>,
    pub wait: Duration,
}

#[derive(Default)]
pub struct State {
    pub settings: Settings,
    pub account: Option<SteamAccount>,
    pub entries: Vec<Entry>,
    pub markets: Vec<MarketState>,
    pub choices: BTreeMap<String, bool>,
    pub fees: BTreeMap<String, FeeProfile>,
    pub catalog: Arc<Catalog>,
    pub catalog_schedule: Schedule,
    pub sales: StoredSales,
    pub sales_schedule: Schedule,
    pub sales_saved_at: UnixMs,
    pub rates: Option<StoredRates>,
    pub rates_schedule: Schedule,
    pub inventory: Option<StoredInventory>,
    pub inventory_schedule: Schedule,
    pub names: HashSet<Arc<str>>,
    pub open_item: Option<String>,
    pub manual_refresh: bool,
    pub helped_at: UnixMs,
    pub follows: bool,
    pub paused: bool,
    pub wished: Vec<String>,
    pub unseen_alerts: u32,
    pub thinned_at: UnixMs,
    pub revision: u64,
    pub dirty: Dirty,
}

impl State {
    pub fn prices_changed(&mut self) {
        self.revision += 1;
        self.dirty.prices = true;
        self.dirty.state = true;
    }

    pub fn entries_changed(&mut self) {
        self.revision += 1;
        self.dirty.entries = true;
    }

    pub fn follow_clock(&mut self, now: UnixMs) {
        for market in &mut self.markets {
            market.schedule.follow_clock(now);
            let times = [
                &mut market.started_at,
                &mut market.finished_at,
                &mut market.saved_at,
                &mut market.fetched_at,
                &mut market.archived_at,
                &mut market.wished_at,
            ];
            let names = market
                .asked
                .values_mut()
                .chain(market.answered.values_mut());
            for at in names.chain(times) {
                *at = now.min(*at);
            }
        }
        for schedule in [
            &mut self.catalog_schedule,
            &mut self.sales_schedule,
            &mut self.rates_schedule,
            &mut self.inventory_schedule,
        ] {
            schedule.follow_clock(now);
        }
        for at in [
            &mut self.sales.fetched_at,
            &mut self.sales_saved_at,
            &mut self.thinned_at,
            &mut self.helped_at,
        ] {
            *at = now.min(*at);
        }
        if let Some(rates) = &mut self.rates {
            rates.fetched_at = now.min(rates.fetched_at);
        }
        if !self.sales.sales.is_empty() && now - self.sales.fetched_at > SALES_LIFETIME {
            self.sales = StoredSales::default();
            self.prices_changed();
        }
    }

    pub fn is_enabled(&self, market: &MarketState) -> bool {
        self.choices
            .get(&market.info.id)
            .copied()
            .unwrap_or(market.info.usable_in_germany != Some(false))
    }

    fn is_live(&self, market: &MarketState) -> bool {
        self.is_enabled(market)
            && market.info.access != MarketAccess::LinkOnly
            && !market.lacks_key()
    }

    pub fn knows(&self, name: &str) -> bool {
        self.names.contains(name) || self.catalog.get(name).is_some()
    }

    pub fn wanted(&self) -> Vec<String> {
        let mut seen = HashSet::new();
        let entries = self.entries.iter().map(|entry| &entry.name);
        self.open_item
            .iter()
            .chain(entries)
            .chain(&self.wished)
            .filter(|name| seen.insert(*name))
            .cloned()
            .collect()
    }

    pub fn tracked(&self) -> HashSet<&str> {
        let owned = self
            .inventory
            .iter()
            .flat_map(|inventory| &inventory.owned.items);
        let owned = owned
            .filter(|item| item.marketable)
            .map(|item| item.name.as_str());
        self.entries
            .iter()
            .map(|entry| entry.name.as_str())
            .chain(owned)
            .collect()
    }

    pub fn queue_open_item(&mut self, name: &str, now: UnixMs) {
        for index in 0..self.markets.len() {
            let market = &self.markets[index];
            let asks = market.trigger == Trigger::UserOnly
                && market.asks_per_item()
                && self.is_live(market)
                && market.item_due(name, 0, now)
                && !market.queue.iter().any(|queued| queued == name);
            let market = &mut self.markets[index];
            if asks && market.schedule.ready(now) {
                market.queue.insert(0, name.to_owned());
            } else if asks {
                market.leave_open(name);
            }
        }
    }

    pub fn claim(&mut self, now: UnixMs) -> Vec<Job> {
        self.follow_clock(now);
        let manual = std::mem::take(&mut self.manual_refresh);
        self.dirty.state |= manual;
        let refresh = i64::from(self.settings.refresh_minutes) * MINUTE;
        let wanted = self.wanted();
        let helped = is_current(self.helped_at, now, HEAD_START);
        let head_start = if helped { HEAD_START } else { 0 };
        let mut jobs = Vec::new();
        if self.paused {
            return jobs;
        }
        for index in 0..self.markets.len() {
            let market = &mut self.markets[index];
            let left_to_helper = helped && market.source.is_some();
            if manual && left_to_helper {
                market.wished_at = now;
            }
            let wished = market.wished_at > market.started_at;
            let manual = !left_to_helper && (manual || wished);
            let rhythm = refresh.max(market.min_interval) + head_start;
            let market = &self.markets[index];
            if !self.is_live(market) || !market.schedule.ready(now) {
                self.markets[index].queue.clear();
                continue;
            }
            let mut names = Vec::new();
            if market.asks_per_item() {
                let automatic = market.trigger == Trigger::Automatic;
                let pause = if manual { 0 } else { rhythm };
                let mut due: Vec<_> = wanted
                    .iter()
                    .filter(|name| (manual || automatic) && market.item_due(name, pause, now))
                    .filter(|name| !market.queue.contains(name))
                    .cloned()
                    .collect();
                due.sort_by_key(|name| {
                    let asked = market.asked.get(name).copied().unwrap_or_default();
                    (Some(name) != self.open_item.as_ref(), asked)
                });
                due.truncate(market.items_left(now));
                let market = &mut self.markets[index];
                market.queue.extend(due);
                if market.fetching {
                    continue;
                }
                let mut queue = std::mem::take(&mut market.queue);
                queue.retain(|name| market.item_due(name, 0, now));
                market.queue = queue.split_off(queue.len().min(market.max_items()));
                names = queue;
                if names.is_empty() {
                    continue;
                }
            } else {
                let round_is_over = now >= market.started_at + rhythm;
                let failed =
                    market.schedule.failures > 0 && market.started_at <= market.finished_at;
                let automatic = market.trigger == Trigger::Automatic && (failed || round_is_over);
                if market.fetching || !(manual || automatic) {
                    continue;
                }
            }
            let market = &mut self.markets[index];
            market.fetching = true;
            market.started_at = now;
            self.dirty.state = true;
            jobs.push(Job {
                index,
                market: market.market.clone(),
                access: market.info.access,
                key_id: (market.takes_key() && market.has_key).then(|| market.key_id.clone()),
                wanted: names,
                wait: if market.asks_per_item() {
                    let left = market.finished_at + ITEM_PAUSE - now;
                    Duration::from_millis(u64::try_from(left).unwrap_or_default())
                } else {
                    Duration::ZERO
                },
            });
        }
        jobs
    }

    pub fn store_prices(&mut self, job: &Job, fetched: &Fetched, now: UnixMs) -> UnixMs {
        let at = fetched.priced_at.map_or(now, |at| now.min(at));
        let market = &mut self.markets[job.index];
        let fresh = fetched.quotes.iter().filter_map(|quote| {
            let price = Price::new(quote, at)?;
            let name = self
                .names
                .get(quote.name.as_str())
                .cloned()
                .unwrap_or_else(|| {
                    let name: Arc<str> = quote.name.as_str().into();
                    self.names.insert(name.clone());
                    name
                });
            Some((name, price))
        });
        if market.asks_per_item() {
            let asked = job.wanted.iter();
            let asked: Vec<_> = asked
                .filter(|name| !fetched.not_asked.contains(name))
                .collect();
            let answered: Vec<_> = asked
                .iter()
                .filter(|name| !fetched.failed.contains(name))
                .map(|name| name.to_string())
                .collect();
            market.opened.retain(|name| !answered.contains(name));
            market.answered.retain(|_, at| now - *at < 7 * DAY);
            let answers = answered.iter().map(|name| (name.clone(), now));
            market.answered.extend(answers);
            let answered: HashSet<_> = answered
                .iter()
                .map(|name| {
                    if market.merges_phases {
                        market_hash_name(name)
                    } else {
                        name.to_string()
                    }
                })
                .collect();
            let prices = Arc::make_mut(&mut market.prices);
            prices.retain(|name, price| {
                (now - price.fetched_at).abs() < 7 * DAY && !answered.contains(&**name)
            });
            prices.extend(fresh);
            market.asked.retain(|_, asked| now - *asked < 7 * DAY);
            market
                .asked
                .extend(asked.into_iter().map(|name| (name.clone(), now)));
        } else {
            market.prices = Arc::new(fresh.collect());
        }
        market.updated_at = Some(at);
        market.source = None;
        at
    }

    pub fn app_state(&self, now: UnixMs) -> AppState {
        let refresh = i64::from(self.settings.refresh_minutes) * MINUTE;
        let wanted = self.wanted().len();
        let markets = self.markets.iter().map(|market| {
            let enabled = self.is_enabled(market);
            let health = market.health(enabled, refresh, wanted, now);
            let custom = self.fees.get(&market.info.id);
            MarketStatus {
                info: market.info.clone(),
                fees: custom.unwrap_or(&market.built_in_fees).clone(),
                fees_customized: custom.is_some(),
                enabled,
                has_key: market.has_key,
                error: market
                    .error(now)
                    .filter(|_| matches!(health, MarketHealth::Failed | MarketHealth::Stale)),
                health,
                item_count: count(market.prices.len()),
                updated_at: market.updated_at,
            }
        });
        AppState {
            account: self.account.clone(),
            settings: self.settings.clone(),
            markets: markets.collect(),
            refreshing: self.manual_refresh || self.markets.iter().any(|market| market.fetching),
            last_refresh_at: self
                .markets
                .iter()
                .filter_map(|market| market.updated_at)
                .max(),
            unseen_alerts: self.unseen_alerts,
        }
    }

    pub fn view(&self) -> View {
        let wanted = self.wanted().len();
        let refresh = i64::from(self.settings.refresh_minutes) * MINUTE;
        let enabled = self.markets.iter().filter(|market| self.is_enabled(market));
        let (links, priced): (Vec<_>, Vec<_>) =
            enabled.partition(|market| market.info.access == MarketAccess::LinkOnly);
        let priced = priced.into_iter().filter(|market| !market.is_closed());
        View {
            markets: priced
                .clone()
                .map(|market| ViewMarket {
                    id: market.info.id.clone(),
                    market: market.market.clone(),
                    prices: market.prices.clone(),
                    max_age: market.max_age(refresh, wanted),
                    failed_at: market.failure.as_ref().map(|_| market.schedule.since),
                    merges_phases: market.merges_phases,
                })
                .collect(),
            terms: priced
                .map(|market| MarketTerms {
                    id: market.info.id.clone(),
                    name: market.info.name.clone(),
                    fees: self
                        .fees
                        .get(&market.info.id)
                        .unwrap_or(&market.built_in_fees)
                        .clone(),
                    can_sell: market.info.can_sell,
                    can_buy: market.info.can_buy,
                    trade_value: market.info.trade_value,
                    day_old_bids: market.market.day_old_bids(),
                })
                .collect(),
            links: links
                .into_iter()
                .map(|market| {
                    (
                        market.info.id.clone(),
                        market.info.name.clone(),
                        market.market.clone(),
                    )
                })
                .collect(),
            catalog: self.catalog.clone(),
            sales: self.sales.sales.clone(),
        }
    }
}

struct ViewMarket {
    id: String,
    market: SharedMarket,
    prices: Arc<Prices>,
    max_age: i64,
    failed_at: Option<UnixMs>,
    merges_phases: bool,
}

pub struct View {
    markets: Vec<ViewMarket>,
    pub(crate) terms: Vec<MarketTerms>,
    links: Vec<(String, String, SharedMarket)>,
    pub catalog: Arc<Catalog>,
    pub(crate) sales: Arc<Sales>,
}

pub(crate) struct TradeOffer {
    pub url: String,
    pub price: Option<Cents>,
    pub accepted: Option<Cents>,
    pub accepts: u32,
}

impl ViewMarket {
    fn is_stale(&self, fetched_at: UnixMs, now: UnixMs) -> bool {
        self.failed_at.is_some_and(|at| fetched_at < at)
            || !is_current(fetched_at, now, self.max_age)
    }

    fn is_forgotten(&self, fetched_at: UnixMs, now: UnixMs) -> bool {
        now - fetched_at > self.max_age.saturating_add(OUTAGE_REMEMBERED)
    }
}

pub(crate) type FetchTimes = HashMap<String, UnixMs>;
type Outdated = fn(&ViewMarket, UnixMs, UnixMs) -> bool;

fn show_fetch_time(offer: &mut Offer, times: &FetchTimes) {
    if let Some(at) = times.get(&offer.market_id) {
        offer.fetched_at = *at;
    }
}

impl View {
    pub fn item(&self, name: &str) -> CatalogItem {
        self.catalog.get(name).unwrap_or_else(|| CatalogItem {
            name: name.to_owned(),
            image_url: None,
            category: None,
            rarity_color: None,
        })
    }

    pub fn entry(&self, entry: &Entry) -> WatchEntry {
        WatchEntry {
            id: entry.id,
            side: entry.side,
            item: self.item(&entry.name),
            quantity: entry.quantity,
            target_cents: entry.target_cents,
            alert_enabled: entry.alert_enabled,
            in_plan: entry.in_plan,
            created_at: entry.created_at,
        }
    }

    fn prices(&self, name: &str, now: UnixMs, outdated: Outdated) -> (ItemPrices, FetchTimes) {
        let plain = market_hash_name(name);
        let mut quotes = Vec::new();
        let mut times = FetchTimes::new();
        for market in &self.markets {
            let exact = market.prices.get(name).map(|price| (price, name));
            let found = exact.or_else(|| {
                let price = market.prices.get(plain.as_str());
                let price = price.filter(|_| market.merges_phases);
                price.map(|price| (price, plain.as_str()))
            });
            let Some((price, listed_name)) = found else {
                continue;
            };
            quotes.push(PricedQuote {
                quote: Quote {
                    market_id: market.id.clone(),
                    ask_cents: price.ask_cents,
                    ask_count: price.ask_count,
                    bid_cents: price.bid_cents,
                    bid_count: price.bid_count,
                    fetched_at: if outdated(market, price.fetched_at, now) {
                        0
                    } else {
                        now
                    },
                },
                url: market.market.item_url(listed_name),
                any_phase: listed_name != name,
            });
            times.insert(market.id.clone(), price.fetched_at);
        }
        let skinport_sales = self.sales.get(name).cloned().unwrap_or_default();
        (
            ItemPrices {
                item: self.item(name),
                quotes,
                skinport_sales,
            },
            times,
        )
    }

    pub(crate) fn prices_now(&self, name: &str, now: UnixMs) -> (ItemPrices, FetchTimes) {
        self.prices(name, now, ViewMarket::is_stale)
    }

    pub(crate) fn sales_of(&self, name: &str) -> &[SalesWindow] {
        self.sales.get(name).map_or(&[], Vec::as_slice)
    }

    pub(crate) fn trade_offer(
        &self,
        name: &str,
        market_id: &str,
        now: UnixMs,
    ) -> Option<TradeOffer> {
        let market = self.markets.iter().find(|market| market.id == market_id)?;
        let price = market.prices.get(name)?;
        (!market.is_stale(price.fetched_at, now)).then(|| TradeOffer {
            url: market.market.item_url(name),
            price: price.ask_cents.filter(|_| price.ask_count != Some(0)),
            accepted: price.bid_cents,
            accepts: price.bid_count.unwrap_or_default(),
        })
    }

    pub fn compare(&self, name: &str, quantity: u32, now: UnixMs) -> Comparison {
        self.compared(name, quantity, now, ViewMarket::is_stale)
    }

    pub fn buy_range(&self, name: &str, now: UnixMs) -> Option<PriceRange> {
        let comparison = self.compare(name, 1, now);
        let offers = trustworthy_offers(Side::Buy, &comparison, 1);
        let (low, high) = (offers.first()?, offers.last()?);
        Some(PriceRange {
            low_cents: low.total_cents,
            low_market_id: low.market_id.clone(),
            low_market_name: low.market_name.clone(),
            high_cents: high.total_cents,
            high_market_id: high.market_id.clone(),
            high_market_name: high.market_name.clone(),
            offers: count(offers.len()),
        })
    }

    pub fn skin(&self, name: &str, now: UnixMs) -> Skin {
        let item = self.item(name);
        let mut variants = self.catalog.variants(&item);
        for variant in &mut variants {
            variant.buy = self.buy_range(&variant.item.name, now);
        }
        Skin {
            item,
            variants,
            details: self.catalog.details(name),
        }
    }

    pub fn search_skins(&self, query: &str, limit: usize, now: UnixMs) -> Vec<SkinHit> {
        let found = self.catalog.search_skins(query, limit).into_iter();
        found
            .map(|(matched, variants)| self.skin_hit(&matched, variants, now))
            .collect()
    }

    pub fn skin_hit(
        &self,
        matched: &[CatalogItem],
        mut variants: Vec<SkinVariant>,
        now: UnixMs,
    ) -> SkinHit {
        let wears: HashSet<_> = variants.iter().map(|variant| &variant.wear).collect();
        let wears = count(wears.len());
        let phase = split_phase(&matched[0].name).1;
        let any_phase = phase.is_none() && variants.iter().any(|variant| variant.phase.is_some());
        variants.retain(|variant| phase.is_none() || variant.phase.as_deref() == phase);
        for variant in &mut variants {
            variant.buy = self.buy_range(&variant.item.name, now);
        }
        let ranges = variants.iter().filter_map(|variant| variant.buy.as_ref());
        let highest = ranges.clone().map(|range| match variants.len() {
            1 => range.high_cents,
            _ => range.low_cents,
        });
        let is_priced = |item: &&CatalogItem| {
            let mut variants = variants.iter();
            variants.any(|variant| variant.item == **item && variant.buy.is_some())
        };
        SkinHit {
            item: matched
                .iter()
                .find(is_priced)
                .unwrap_or(&matched[0])
                .clone(),
            variants: wears,
            any_phase,
            low_cents: ranges.clone().map(|range| range.low_cents).min(),
            high_cents: highest.max(),
        }
    }

    pub fn compare_through_outages(&self, name: &str, quantity: u32, now: UnixMs) -> Comparison {
        self.compared(name, quantity, now, ViewMarket::is_forgotten)
    }

    fn compared(&self, name: &str, quantity: u32, now: UnixMs, outdated: Outdated) -> Comparison {
        let (prices, times) = self.prices(name, now, outdated);
        let links = self.links.iter().map(|(id, title, market)| MarketLink {
            market_id: id.clone(),
            market_name: title.clone(),
            url: market.item_url(name),
        });
        let mut comparison =
            skinwatch_planner::compare(&prices, links.collect(), &self.terms, quantity, now);
        for offer in [
            &mut comparison.sell,
            &mut comparison.sell_now,
            &mut comparison.buy,
        ]
        .into_iter()
        .flatten()
        .chain(&mut comparison.best_sell)
        .chain(&mut comparison.best_buy)
        {
            show_fetch_time(offer, &times);
        }
        comparison
    }

    pub fn plan(&self, entries: &[Entry], options: &PlanOptions, now: UnixMs) -> Plan {
        let mut times = HashMap::new();
        let entries: Vec<_> = entries
            .iter()
            .filter(|entry| entry.in_plan)
            .map(|entry| {
                let (prices, entry_times) = self.prices(&entry.name, now, ViewMarket::is_stale);
                times.insert(entry.id, entry_times);
                PlanEntry {
                    id: entry.id,
                    side: entry.side,
                    quantity: entry.quantity,
                    target_cents: entry.target_cents,
                    prices,
                }
            })
            .collect();
        let mut plan = skinwatch_planner::plan(&entries, options, &self.terms, now);
        for step in &mut plan.steps {
            show_fetch_time(&mut step.offer, &times[&step.entry_id]);
        }
        plan
    }
}

pub fn reaches(side: Side, total: Cents, target: Cents) -> bool {
    match side {
        Side::Sell => total >= target,
        Side::Buy => total <= target,
    }
}

pub fn moved_back(side: Side, total: Cents, target: Cents) -> bool {
    match side {
        Side::Sell => total * 100 <= target * 99,
        Side::Buy => total * 100 >= target * 101,
    }
}
