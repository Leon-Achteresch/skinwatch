mod account;
mod archive;
mod commands;
mod contribute;
mod depot;
mod faults;
mod floats;
mod guests;
mod insight;
mod loadouts;
mod login;
mod looks;
mod matches;
mod prices;
mod profile;
mod skins;
mod soak;
mod steam_prices;
mod storage;
mod trade_ups;
mod watching;

use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use skinwatch_core::http::HttpError;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    FeeProfile, MarketAccess, MarketHealth, MarketInfo, MarketKind, MarketStatus, NewWatchEntry,
    Side, UnixMs, WatchEntry,
};
use skinwatch_markets::{
    Coverage, FetchContext, Fetched, Market, MarketError, MarketQuote, SharedMarket, Trigger,
    market_info, unknown_fees,
};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
use tokio::time::Instant;

use crate::schedule::{DAY, Schedule};
use crate::state::StoredRates;
use crate::{Engine, EngineConfig, EngineError, EngineEvent, Secrets};

const START: UnixMs = 1_798_400_000_000;
const REDLINE: &str = "AK-47 | Redline (Field-Tested)";
const ASIIMOV: &str = "AWP | Asiimov (Field-Tested)";

type Answer = Result<Fetched, MarketError>;

#[derive(Debug, Clone, PartialEq)]
struct Call {
    at: Duration,
    wanted: Vec<String>,
    key: Option<String>,
}

struct Fake {
    info: MarketInfo,
    fees: FeeProfile,
    coverage: Coverage,
    trigger: Trigger,
    key_id: String,
    interval: Duration,
    delay: Duration,
    merges_phases: bool,
    answers: Mutex<VecDeque<Answer>>,
    default: Mutex<Vec<MarketQuote>>,
    panics: bool,
    started: Mutex<Option<Instant>>,
    calls: Mutex<Vec<Call>>,
}

fn fake(id: &str, prices: &[(&str, i64)]) -> Fake {
    let homepage = format!("https://{id}.example");
    Fake {
        info: market_info(
            id,
            &id.to_uppercase(),
            &homepage,
            MarketKind::PeerToPeer,
            MarketAccess::Public,
        ),
        fees: unknown_fees(),
        coverage: Coverage::Everything,
        trigger: Trigger::Automatic,
        key_id: id.into(),
        interval: Duration::from_secs(300),
        delay: Duration::ZERO,
        merges_phases: false,
        answers: Mutex::default(),
        default: Mutex::new(asks(prices)),
        panics: false,
        started: Mutex::default(),
        calls: Mutex::default(),
    }
}

fn asks(prices: &[(&str, i64)]) -> Vec<MarketQuote> {
    prices
        .iter()
        .map(|(name, cents)| MarketQuote::ask(*name, *cents, Some(20)))
        .collect()
}

impl Fake {
    fn set(&self, prices: &[(&str, i64)]) {
        *self.default.lock().unwrap() = asks(prices);
    }

    fn answer(&self, answer: Answer) {
        self.answers.lock().unwrap().push_back(answer);
    }

    fn calls(&self) -> Vec<Call> {
        self.calls.lock().unwrap().clone()
    }

    fn call_seconds(&self) -> Vec<u64> {
        self.calls().iter().map(|call| call.at.as_secs()).collect()
    }
}

#[async_trait]
impl Market for Fake {
    fn info(&self) -> MarketInfo {
        self.info.clone()
    }

    fn fees(&self) -> FeeProfile {
        self.fees.clone()
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "{}/item/{}",
            self.info.homepage,
            skinwatch_markets::encode(name)
        )
    }

    fn coverage(&self) -> Coverage {
        self.coverage
    }

    fn min_interval(&self) -> Duration {
        self.interval
    }

    fn trigger(&self) -> Trigger {
        self.trigger
    }

    fn key_id(&self) -> String {
        self.key_id.clone()
    }

    fn merges_phases(&self) -> bool {
        self.merges_phases
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Answer {
        let started = *self
            .started
            .lock()
            .unwrap()
            .get_or_insert_with(Instant::now);
        self.calls.lock().unwrap().push(Call {
            at: started.elapsed(),
            wanted: context.wanted.to_vec(),
            key: context.key.map(str::to_owned),
        });
        assert!(!self.panics, "kaputter Marktplatz");
        tokio::time::sleep(self.delay).await;
        if let Some(answer) = self.answers.lock().unwrap().pop_front() {
            return answer;
        }
        let mut quotes = self.default.lock().unwrap().clone();
        if self.coverage != Coverage::Everything {
            quotes.retain(|quote| context.wanted.contains(&quote.name));
        }
        Ok(quotes.into())
    }
}

#[derive(Default)]
struct Vault(Mutex<HashMap<String, String>>);

impl Secrets for Vault {
    fn get(&self, id: &str) -> Result<Option<String>, EngineError> {
        Ok(self.0.lock().unwrap().get(id).cloned())
    }

    fn set(&self, id: &str, value: &str) -> Result<(), EngineError> {
        self.0.lock().unwrap().insert(id.into(), value.into());
        Ok(())
    }

    fn delete(&self, id: &str) -> Result<(), EngineError> {
        self.0.lock().unwrap().remove(id);
        Ok(())
    }
}

struct App {
    engine: Arc<Engine>,
    clock_error: Arc<AtomicI64>,
    events: UnboundedReceiver<EngineEvent>,
}

fn config(dir: &Path, markets: &[&Arc<Fake>]) -> EngineConfig {
    EngineConfig {
        data_dir: dir.to_owned(),
        rates_url: "http://127.0.0.1:9/".into(),
        steam_url: "http://127.0.0.1:9".into(),
        csfloat_url: "http://127.0.0.1:9".into(),
        averages_url: "http://127.0.0.1:9".into(),
        markets: markets
            .iter()
            .map(|market| (*market).clone() as SharedMarket)
            .collect(),
        archive: None,
        accounts: None,
        main: None,
    }
}

fn open_at(config: EngineConfig, vault: Arc<Vault>, start: UnixMs) -> Result<App, EngineError> {
    let (sender, events) = unbounded_channel();
    let opened = Instant::now();
    let clock_error = Arc::new(AtomicI64::new(0));
    let error = clock_error.clone();
    let clock = Box::new(move || {
        let elapsed = i64::try_from(opened.elapsed().as_millis()).unwrap();
        start + elapsed + error.load(Ordering::Relaxed)
    });
    let engine = Engine::open_with_clock(config, vault, sender, clock)?;
    {
        let mut state = engine.state();
        let rates = Rates {
            date: "2026-12-24".into(),
            per_eur: [("USD".into(), 1.25)].into(),
        };
        state.rates = Some(StoredRates {
            fetched_at: start,
            rates: Arc::new(rates),
        });
        state.rates_schedule = Schedule::success(start, 400 * DAY);
        state.catalog_schedule = Schedule::success(start, 400 * DAY);
    }
    Ok(App {
        engine,
        clock_error,
        events,
    })
}

fn open(dir: &Path, markets: &[&Arc<Fake>]) -> App {
    open_at(config(dir, markets), Arc::default(), START).unwrap()
}

fn running(dir: &Path, markets: &[&Arc<Fake>]) -> App {
    let app = open(dir, markets);
    app.run();
    app
}

impl App {
    fn run(&self) {
        let engine = self.engine.clone();
        tokio::spawn(async move { engine.run().await });
    }

    async fn settle(&self) {
        loop {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if !self.engine.get_state().await.unwrap().refreshing {
                return;
            }
        }
    }

    async fn advance(&self, seconds: u64) {
        tokio::time::sleep(Duration::from_secs(seconds)).await;
        self.settle().await;
    }

    async fn stop(self) {
        self.engine.shutdown();
        self.engine.run().await;
    }

    fn drain(&mut self) -> Vec<EngineEvent> {
        std::iter::from_fn(|| self.events.try_recv().ok()).collect()
    }

    async fn market(&self, id: &str) -> MarketStatus {
        let state = self.engine.get_state().await.unwrap();
        state
            .markets
            .into_iter()
            .find(|market| market.info.id == id)
            .unwrap()
    }

    async fn health(&self, id: &str) -> MarketHealth {
        self.market(id).await.health
    }

    async fn open(&self, name: &str) -> Vec<(String, i64)> {
        self.engine.open_item(name).await.unwrap();
        self.sellers(name).await
    }

    async fn sellers(&self, name: &str) -> Vec<(String, i64)> {
        let comparison = self.engine.compare_item(name, 1).await.unwrap();
        comparison
            .buy
            .into_iter()
            .map(|offer| (offer.market_id, offer.price_cents))
            .collect()
    }

    async fn add(&self, side: Side, name: &str, target_cents: Option<i64>) -> WatchEntry {
        let entry = NewWatchEntry {
            side,
            name: name.into(),
            quantity: 1,
            target_cents,
        };
        self.engine.add_entry(entry).await.unwrap()
    }
}

fn offline() -> MarketError {
    MarketError::Http(HttpError::Network("keine Route".into()))
}

fn broken() -> MarketError {
    MarketError::Http(HttpError::Status(500))
}
