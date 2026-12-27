use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use skinwatch_core::names::{PHASES, split_phase, with_phase};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    AppState, CatalogItem, Cents, Comparison, FeeProfile, MarketAccess, MarketHealth, MarketInfo,
    MarketLink, MarketStatus, Offer, Plan, PlanOptions, Quote, SalesWindow, Settings, Side,
    SteamAccount, UnixMs, WatchEntry,
};
use skinwatch_markets::{Coverage, MarketQuote, SharedMarket, Trigger};
pub use skinwatch_planner::best_offer;
use skinwatch_planner::{ItemPrices, MarketTerms, PlanEntry, PricedQuote};
use skinwatch_steam::catalog::Catalog;
use skinwatch_steam::inventory::OwnedItems;

use crate::schedule::{DAY, Failure, HOUR, MINUTE, Schedule};

const ITEM_PAUSE: i64 = 3_000;
const PAUSE_AFTER_ITEM_ERROR: i64 = 5 * MINUTE;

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

#[derive(Debug, Clone, PartialEq, Eq)]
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

#[derive(Debug, Clone, Serialize, Deserialize)]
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
    pub has_key: bool,
    pub prices: Arc<Prices>,
    pub updated_at: Option<UnixMs>,
    pub failure: Option<Failure>,
    pub schedule: Schedule,
    pub started_at: UnixMs,
    pub finished_at: UnixMs,
    pub fetching: bool,
    pub asked: HashMap<String, UnixMs>,
    pub queue: Vec<String>,
    pub saved_at: UnixMs,
}

impl MarketState {
    pub fn new(market: SharedMarket) -> Self {
        Self {
            info: market.info(),
            built_in_fees: market.fees(),
            coverage: market.coverage(),
            trigger: market.trigger(),
            key_id: market.key_id(),
            min_interval: i64::try_from(market.min_interval().as_millis()).unwrap_or(DAY),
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
            queue: Vec::new(),
            saved_at: 0,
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

    pub fn asks_per_item(&self) -> bool {
        self.coverage != Coverage::Everything
    }

    fn max_items(&self) -> usize {
        match self.coverage {
            Coverage::Everything => 0,
            Coverage::WantedOnly { max_items } => max_items,
        }
    }

    fn item_due(&self, name: &str, pause: i64, now: UnixMs) -> bool {
        let pause = pause.max(self.min_interval);
        self.asked
            .get(name)
            .is_none_or(|asked| now >= asked + pause || *asked > now)
    }

    pub fn pause(&self) -> i64 {
        if self.asks_per_item() {
            PAUSE_AFTER_ITEM_ERROR
        } else {
            self.min_interval
        }
    }

    fn max_age(&self, refresh: i64) -> i64 {
        refresh.max(self.min_interval) + HOUR
    }

    fn items_left(&self, now: UnixMs) -> usize {
        let recent = |asked: &&UnixMs| (0..self.min_interval).contains(&(now - **asked));
        let used = self.asked.values().filter(recent).count() + self.queue.len();
        self.max_items().saturating_sub(used)
    }

    fn health(&self, enabled: bool, refresh: i64, wanted: bool, now: UnixMs) -> MarketHealth {
        let outdated =
            |at: UnixMs| self.trigger == Trigger::Automatic && now - at > self.max_age(refresh);
        match (&self.failure, self.updated_at) {
            _ if !enabled => MarketHealth::Disabled,
            _ if self.info.access == MarketAccess::LinkOnly => MarketHealth::LinkOnly,
            _ if self.lacks_key() => MarketHealth::MissingKey,
            (Some(failure), Some(_)) if !failure.key_refused => MarketHealth::Stale,
            (Some(_), _) => MarketHealth::Failed,
            (None, Some(at)) if outdated(at) && (wanted || !self.asks_per_item()) => {
                MarketHealth::Stale
            }
            (None, None)
                if self.fetching
                    || self.trigger == Trigger::Automatic && (wanted || !self.asks_per_item()) =>
            {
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
    pub not_before: UnixMs,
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
    pub sales: Arc<Sales>,
    pub sales_schedule: Schedule,
    pub sales_saved_at: UnixMs,
    pub rates: Option<StoredRates>,
    pub rates_schedule: Schedule,
    pub inventory: Option<StoredInventory>,
    pub inventory_schedule: Schedule,
    pub names: HashSet<Arc<str>>,
    pub open_item: Option<String>,
    pub manual_refresh: bool,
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

    fn wanted(&self) -> Vec<String> {
        let mut seen = HashSet::new();
        let entries = self.entries.iter().map(|entry| &entry.name);
        self.open_item
            .iter()
            .chain(entries)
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
                && market.schedule.ready(now)
                && market.item_due(name, 0, now)
                && !market.queue.iter().any(|queued| queued == name);
            if asks {
                self.markets[index].queue.insert(0, name.to_owned());
            }
        }
    }

    pub fn claim(&mut self, now: UnixMs) -> Vec<Job> {
        let manual = std::mem::take(&mut self.manual_refresh);
        self.dirty.state |= manual;
        let refresh = i64::from(self.settings.refresh_minutes) * MINUTE;
        let wanted = self.wanted();
        let mut jobs = Vec::new();
        for index in 0..self.markets.len() {
            let market = &self.markets[index];
            if !self.is_live(market) || !market.schedule.ready(now) {
                self.markets[index].queue.clear();
                continue;
            }
            let mut names = Vec::new();
            if market.asks_per_item() {
                let automatic = market.trigger == Trigger::Automatic;
                let pause = if manual { 0 } else { refresh };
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
                let round_is_over = now >= market.started_at + refresh || market.started_at > now;
                let automatic = market.trigger == Trigger::Automatic
                    && (market.schedule.failures > 0 || round_is_over);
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
                not_before: if market.asks_per_item() {
                    market.finished_at + ITEM_PAUSE
                } else {
                    0
                },
            });
        }
        jobs
    }

    pub fn store_prices(&mut self, job: &Job, quotes: &[MarketQuote], now: UnixMs) {
        let market = &mut self.markets[job.index];
        let fresh = quotes.iter().filter_map(|quote| {
            let price = Price::new(quote, now)?;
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
            let prices = Arc::make_mut(&mut market.prices);
            prices.retain(|name, price| {
                now - price.fetched_at < 7 * DAY
                    && !job.wanted.iter().any(|asked| **asked == **name)
            });
            prices.extend(fresh);
            market.asked.retain(|_, asked| now - *asked < 7 * DAY);
            market
                .asked
                .extend(job.wanted.iter().map(|name| (name.clone(), now)));
        } else {
            market.prices = Arc::new(fresh.collect());
        }
        market.updated_at = Some(now);
        market.failure = None;
        self.prices_changed();
    }

    pub fn app_state(&self, now: UnixMs) -> AppState {
        let refresh = i64::from(self.settings.refresh_minutes) * MINUTE;
        let wanted = self.open_item.is_some() || !self.entries.is_empty();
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
                    .failure
                    .as_ref()
                    .filter(|_| matches!(health, MarketHealth::Failed | MarketHealth::Stale))
                    .map(|failure| failure.message.clone()),
                health,
                item_count: u32::try_from(market.prices.len()).unwrap_or(u32::MAX),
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
        let refresh = i64::from(self.settings.refresh_minutes) * MINUTE;
        let enabled = self.markets.iter().filter(|market| self.is_enabled(market));
        let (links, priced): (Vec<_>, Vec<_>) =
            enabled.partition(|market| market.info.access == MarketAccess::LinkOnly);
        let priced = priced.into_iter().filter(|market| !market.lacks_key());
        View {
            markets: priced
                .clone()
                .map(|market| ViewMarket {
                    id: market.info.id.clone(),
                    market: market.market.clone(),
                    prices: market.prices.clone(),
                    max_age: market.max_age(refresh),
                    failed: market.failure.is_some(),
                    everything: !market.asks_per_item(),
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
            sales: self.sales.clone(),
        }
    }
}

struct ViewMarket {
    id: String,
    market: SharedMarket,
    prices: Arc<Prices>,
    max_age: i64,
    failed: bool,
    everything: bool,
}

pub struct View {
    markets: Vec<ViewMarket>,
    terms: Vec<MarketTerms>,
    links: Vec<(String, String, SharedMarket)>,
    catalog: Arc<Catalog>,
    sales: Arc<Sales>,
}

type FetchTimes = HashMap<String, UnixMs>;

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

    fn prices(&self, name: &str, now: UnixMs) -> (ItemPrices, FetchTimes) {
        let (plain, phase) = split_phase(name);
        let siblings: Vec<_> = phase
            .iter()
            .flat_map(|_| PHASES)
            .map(|phase| with_phase(&plain, Some(phase)))
            .collect();
        let mut quotes = Vec::new();
        let mut times = FetchTimes::new();
        for market in &self.markets {
            let merges_phases = || {
                market.everything
                    && !siblings.is_empty()
                    && !siblings
                        .iter()
                        .any(|name| market.prices.contains_key(name.as_str()))
            };
            let exact = market.prices.get(name).map(|price| (price, name));
            let found = exact.or_else(|| {
                market
                    .prices
                    .get(plain.as_str())
                    .filter(|_| merges_phases())
                    .map(|price| (price, plain.as_str()))
            });
            let Some((price, listed_name)) = found else {
                continue;
            };
            let stale = market.failed || now - price.fetched_at > market.max_age;
            quotes.push(PricedQuote {
                quote: Quote {
                    market_id: market.id.clone(),
                    ask_cents: price.ask_cents,
                    ask_count: price.ask_count,
                    bid_cents: price.bid_cents,
                    bid_count: price.bid_count,
                    fetched_at: if stale { 0 } else { now },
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

    pub fn compare(&self, name: &str, quantity: u32, now: UnixMs) -> Comparison {
        let (prices, times) = self.prices(name, now);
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
                let (prices, entry_times) = self.prices(&entry.name, now);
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
