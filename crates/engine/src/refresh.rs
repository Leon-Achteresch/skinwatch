use std::collections::HashMap;
use std::panic::AssertUnwindSafe;
use std::sync::Arc;
use std::time::Duration;

use futures::stream::FuturesUnordered;
use futures::{FutureExt, StreamExt};
use serde::{Deserialize, Serialize};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Cents, MarketAccess, UnixMs};
use skinwatch_markets::native::skinport;
use skinwatch_markets::{FetchContext, MarketError, MarketQuote};
use skinwatch_steam::catalog::Catalog;
use tokio::time::{sleep, timeout};

use crate::db::{self, Db, Point};
use crate::schedule::{DAY, Failure, HOUR, MINUTE, Schedule};
use crate::state::{Job, MarketState, Price, Prices, State, StoredRates};
use crate::{Engine, EngineError};

const TICK: Duration = Duration::from_secs(15);
const BUNDLE: Duration = Duration::from_secs(1);
const FETCH_LIMIT: Duration = Duration::from_secs(5 * 60);
const RATES_LIMIT: Duration = Duration::from_secs(20);
const RATES_INTERVAL: i64 = 6 * HOUR;
const RATES_LIFETIME: i64 = 3 * DAY;
const SALES_INTERVAL: i64 = 30 * MINUTE;
const SALES_SAVE_INTERVAL: i64 = 6 * HOUR;
const PRICES_SAVE_INTERVAL: i64 = HOUR;
const SALES_MARKET: &str = "skinport";

type Row = (
    String,
    Option<Cents>,
    Option<u32>,
    Option<Cents>,
    Option<u32>,
    i64,
);

#[derive(Serialize, Deserialize)]
struct StoredPrices {
    updated_at: UnixMs,
    rows: Vec<Row>,
    asked: HashMap<String, UnixMs>,
}

struct Unsaved {
    id: String,
    updated_at: UnixMs,
    prices: Arc<Prices>,
    asked: HashMap<String, UnixMs>,
}

impl Unsaved {
    fn take(market: &mut MarketState) -> Option<Self> {
        let updated_at = market.updated_at.filter(|at| *at > market.saved_at)?;
        market.saved_at = updated_at;
        Some(Self {
            id: market.info.id.clone(),
            updated_at,
            prices: market.prices.clone(),
            asked: market.asked.clone(),
        })
    }

    fn save(self, connection: &rusqlite::Connection) -> rusqlite::Result<()> {
        let rows = self.prices.iter().map(|(name, price)| {
            let age = self.updated_at - price.fetched_at;
            let Price {
                ask_cents,
                ask_count,
                bid_cents,
                bid_count,
                ..
            } = *price;
            (
                name.to_string(),
                ask_cents,
                ask_count,
                bid_cents,
                bid_count,
                age,
            )
        });
        let stored = StoredPrices {
            updated_at: self.updated_at,
            rows: rows.collect(),
            asked: self.asked,
        };
        db::put(
            connection,
            &format!("quotes:{}", self.id),
            &db::json(&stored),
        )
    }
}

pub fn load_market(
    connection: &rusqlite::Connection,
    state: &mut State,
    index: usize,
) -> rusqlite::Result<()> {
    let market = &mut state.markets[index];
    let id = &market.info.id;
    market.schedule = db::get(connection, &format!("next:{id}"))?.unwrap_or_default();
    let Some(stored) = db::get::<StoredPrices>(connection, &format!("quotes:{id}"))? else {
        return Ok(());
    };
    let updated_at = stored.updated_at;
    let prices =
        stored
            .rows
            .into_iter()
            .map(|(name, ask_cents, ask_count, bid_cents, bid_count, age)| {
                let name = state.names.get(name.as_str()).cloned().unwrap_or_else(|| {
                    let name: Arc<str> = name.into();
                    state.names.insert(name.clone());
                    name
                });
                (
                    name,
                    Price {
                        ask_cents,
                        ask_count,
                        bid_cents,
                        bid_count,
                        fetched_at: updated_at - age,
                    },
                )
            });
    market.prices = Arc::new(prices.collect());
    market.updated_at = Some(updated_at);
    market.started_at = updated_at;
    market.saved_at = updated_at;
    market.asked = stored.asked;
    Ok(())
}

async fn guarded<T>(
    work: impl Future<Output = Result<T, MarketError>>,
) -> Result<Result<T, MarketError>, Failure> {
    match timeout(FETCH_LIMIT, AssertUnwindSafe(work).catch_unwind()).await {
        Ok(Ok(result)) => Ok(result),
        Ok(Err(_)) => Err(Failure::new("Unerwarteter Fehler beim Lesen der Preise")),
        Err(_) => Err(Failure::new("Zeitüberschreitung")),
    }
}

impl Engine {
    pub(crate) async fn price_loop(&self) {
        let mut rounds = FuturesUnordered::new();
        loop {
            let jobs = self.state().claim(self.now());
            if jobs.is_empty() {
                self.publish().await;
            } else {
                rounds.push(self.round(jobs));
            }
            tokio::select! {
                Some(()) = rounds.next() => {}
                () = self.wake.notified() => {}
                () = sleep(TICK) => {}
            }
        }
    }

    async fn round(&self, jobs: Vec<Job>) {
        self.publish().await;
        let rates = self.rates().await;
        let mut running: FuturesUnordered<_> = jobs
            .into_iter()
            .map(|job| self.fetch(job, &rates))
            .collect();
        let mut bundle = tokio::time::interval(BUNDLE);
        loop {
            tokio::select! {
                finished = running.next() => {
                    if finished.is_none() {
                        break;
                    }
                }
                _ = bundle.tick() => self.publish().await,
            }
        }
        self.publish().await;
    }

    pub(crate) async fn rates(&self) -> Arc<Rates> {
        let mut loading = self.rates_loading.subscribe();
        if self
            .rates_loading
            .send_if_modified(|loading| !std::mem::replace(loading, true))
        {
            self.load_rates().await;
            self.rates_loading.send_replace(false);
        } else {
            let _ = loading.wait_for(|loading| !loading).await;
        }
        let now = self.now();
        let state = self.state();
        let usable = state
            .rates
            .as_ref()
            .filter(|stored| now - stored.fetched_at <= RATES_LIFETIME);
        usable
            .map(|stored| stored.rates.clone())
            .unwrap_or_else(|| {
                Arc::new(Rates {
                    date: String::new(),
                    per_eur: Default::default(),
                })
            })
    }

    async fn load_rates(&self) {
        let now = self.now();
        let schedule = self.state().rates_schedule;
        if !schedule.ready(now) {
            return;
        }
        let result = timeout(RATES_LIMIT, Rates::fetch(&self.http, &self.rates_url)).await;
        let now = self.now();
        let saved = {
            let mut state = self.state();
            match result {
                Ok(Ok(rates)) => {
                    state.rates_schedule = Schedule::success(now, RATES_INTERVAL);
                    let stored = StoredRates {
                        fetched_at: now,
                        rates: Arc::new(rates),
                    };
                    state.rates.insert(stored).clone()
                }
                Ok(Err(error)) => {
                    state.rates_schedule = schedule.failure(now, MINUTE, &Failure::from(&error));
                    return;
                }
                Err(_) => {
                    state.rates_schedule = schedule.failure(now, MINUTE, &Failure::default());
                    return;
                }
            }
        };
        let _ = self
            .db
            .call(move |connection| db::put(connection, "rates", &db::json(&saved)))
            .await;
    }

    async fn fetch(&self, job: Job, rates: &Rates) {
        let result = self.request(&job, rates).await;
        let now = self.now();
        let succeeded = result.is_ok();
        let (id, schedule, unsaved, points) = {
            let mut state = self.state();
            match &result {
                Ok(quotes) => state.store_prices(&job, quotes, now),
                Err(_) => state.dirty.state = true,
            }
            let tracked = state.tracked();
            let prices = &state.markets[job.index].prices;
            let points: Vec<_> = tracked
                .into_iter()
                .filter_map(|name| {
                    Some((
                        name,
                        prices.get(name).filter(|price| price.fetched_at == now)?,
                    ))
                })
                .map(|(name, price)| Point {
                    name: name.to_owned(),
                    ask_cents: price.ask_cents,
                    bid_cents: price.bid_cents,
                })
                .collect();
            let market = &mut state.markets[job.index];
            market.fetching = false;
            market.finished_at = now;
            let interval = market.pause();
            market.schedule = match result {
                Ok(_) if market.asks_per_item() => Schedule::success(now, 0),
                Ok(_) => Schedule::success(now, interval),
                Err(failure) => {
                    let schedule = market.schedule.failure(now, interval, &failure);
                    market.queue.clear();
                    market.failure = Some(failure);
                    schedule
                }
            };
            let save = succeeded
                && (market.asks_per_item() || now - market.saved_at >= PRICES_SAVE_INTERVAL);
            let unsaved = if save { Unsaved::take(market) } else { None };
            (market.info.id.clone(), market.schedule, unsaved, points)
        };
        let is_sales_market = id == SALES_MARKET;
        let _ = self
            .db
            .call(move |connection| {
                let transaction = connection.transaction()?;
                db::put(&transaction, &format!("next:{id}"), &db::json(&schedule))?;
                if let Some(unsaved) = unsaved {
                    unsaved.save(&transaction)?;
                }
                db::insert_points(&transaction, &id, now, &points)?;
                transaction.commit()
            })
            .await;
        if succeeded && is_sales_market {
            self.load_sales(job.index, rates).await;
        }
    }

    async fn request(&self, job: &Job, rates: &Rates) -> Result<Vec<MarketQuote>, Failure> {
        let wait = job.not_before - self.now();
        if let Ok(wait @ 1..) = u64::try_from(wait) {
            sleep(Duration::from_millis(wait)).await;
        }
        let _permit = self.requests.acquire().await;
        let key = match job.key_id.clone() {
            Some(key_id) => self
                .secret(key_id)
                .await
                .map_err(|error| Failure::new(error.message))?,
            None => None,
        };
        if job.access == MarketAccess::RequiresKey && key.is_none() {
            self.state().markets[job.index].has_key = false;
            return Err(Failure::of_market(
                &MarketError::MissingKey,
                job.access,
                None,
            ));
        }
        let context = FetchContext {
            http: &self.http,
            rates,
            key: key.as_deref(),
            wanted: &job.wanted,
        };
        match guarded(job.market.fetch(&context)).await? {
            Ok(quotes) if quotes.is_empty() && job.wanted.is_empty() => {
                Err(Failure::new(MarketError::Empty.to_string()))
            }
            Err(MarketError::Empty) if !job.wanted.is_empty() => Ok(Vec::new()),
            Ok(quotes) => Ok(quotes),
            Err(error) => Err(Failure::of_market(&error, job.access, key.as_deref())),
        }
    }

    async fn secret(&self, key_id: String) -> Result<Option<String>, EngineError> {
        let secrets = self.secrets.clone();
        crate::blocking(move || secrets.get(&key_id)).await?
    }

    async fn load_sales(&self, market: usize, rates: &Rates) {
        if !self.state().sales_schedule.ready(self.now()) {
            return;
        }
        let result = {
            let _permit = self.requests.acquire().await;
            let context = FetchContext {
                http: &self.http,
                rates,
                key: None,
                wanted: &[],
            };
            match guarded(skinport::fetch_sales(&context)).await {
                Ok(result) => {
                    result.map_err(|error| Failure::of_market(&error, MarketAccess::Public, None))
                }
                Err(failure) => Err(failure),
            }
        };
        let now = self.now();
        let save = {
            let mut state = self.state();
            match result {
                Ok(sales) => {
                    state.sales = Arc::new(sales);
                    state.sales_schedule = Schedule::success(now, SALES_INTERVAL);
                    state.prices_changed();
                }
                Err(failure) => {
                    state.sales_schedule =
                        state.sales_schedule.failure(now, SALES_INTERVAL, &failure);
                    if failure.retry_after.is_some() {
                        let schedule = &mut state.markets[market].schedule;
                        schedule.next_at = schedule
                            .next_at
                            .max(now + failure.demanded_pause().max(5 * MINUTE));
                    }
                }
            }
            let due = state.sales_schedule.failures == 0
                && now - state.sales_saved_at >= SALES_SAVE_INTERVAL;
            if due {
                state.sales_saved_at = now;
            }
            due.then(|| state.sales.clone())
        };
        if let Some(sales) = save {
            let stored = move |connection: &mut rusqlite::Connection| {
                db::put(connection, "sales", &db::json(&*sales))
            };
            let _ = self.db.call(stored).await;
        }
    }

    pub(crate) async fn daily_loop(&self) {
        loop {
            self.load_catalog().await;
            let now = self.now();
            let thin = {
                let mut state = self.state();
                let due = now - state.thinned_at >= DAY;
                if due {
                    state.thinned_at = now;
                }
                due
            };
            if thin {
                let thinned = move |connection: &mut rusqlite::Connection| {
                    db::thin_points(connection, now - 14 * DAY, now - 400 * DAY)
                };
                let _ = self.db.call(thinned).await;
            }
            sleep(4 * TICK).await;
        }
    }

    async fn load_catalog(&self) {
        let schedule = self.state().catalog_schedule;
        if !schedule.ready(self.now()) {
            return;
        }
        let result = Catalog::download(&self.http, &self.catalog_file).await;
        let now = self.now();
        let schedule = match result {
            Ok(catalog) => {
                let mut state = self.state();
                state.catalog = Arc::new(catalog);
                state.entries_changed();
                Schedule::success(now, DAY)
            }
            Err(error) => schedule.failure(now, 5 * MINUTE, &Failure::from(&error)),
        };
        self.state().catalog_schedule = schedule;
        let _ = self
            .db
            .call(move |connection| db::put(connection, "next:catalog", &db::json(&schedule)))
            .await;
        self.publish().await;
    }

    pub(crate) async fn save_all(&self) {
        let unsaved: Vec<_> = self
            .state()
            .markets
            .iter_mut()
            .filter_map(Unsaved::take)
            .collect();
        let save = move |connection: &mut rusqlite::Connection| {
            let transaction = connection.transaction()?;
            unsaved
                .into_iter()
                .try_for_each(|market| market.save(&transaction))?;
            transaction.commit()
        };
        let _ = self.db.call(save).await;
    }
}

pub fn load_all(db: &Db, state: &mut State) -> Result<(), EngineError> {
    db.now(|connection| {
        state.settings = db::get(connection, "settings")?.unwrap_or_default();
        state.account = db::get(connection, "account")?;
        state.choices = db::get(connection, "enabled")?.unwrap_or_default();
        state.fees = db::get(connection, "fees")?.unwrap_or_default();
        state.rates = db::get(connection, "rates")?;
        if let Some(rates) = &state.rates {
            state.rates_schedule = Schedule::success(rates.fetched_at, RATES_INTERVAL);
        }
        state.sales = db::get(connection, "sales")?.unwrap_or_default();
        state.inventory = db::get(connection, "inventory")?;
        state.inventory_schedule = db::get(connection, "next:inventory")?.unwrap_or_default();
        state.catalog_schedule = db::get(connection, "next:catalog")?.unwrap_or_default();
        state.entries = db::entries(connection)?;
        state.unseen_alerts = db::unseen(connection)?;
        for index in 0..state.markets.len() {
            load_market(connection, state, index)?;
        }
        Ok(())
    })
}
