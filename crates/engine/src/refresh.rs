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
use skinwatch_markets::{FetchContext, Fetched, MarketError, Trigger, concerns_one_item};
use skinwatch_steam::catalog::Catalog;
use tokio::time::{sleep, timeout};

use crate::db::{self, Db, Point};
use crate::schedule::{DAY, Failure, HOUR, MINUTE, Schedule};
use crate::state::{Job, MarketState, Price, Prices, State, StoredRates, StoredSales};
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
pub const PARTIAL: &str = "Es kam nur ein kleiner Teil der Preise an";

pub type Row = (
    String,
    Option<Cents>,
    Option<u32>,
    Option<Cents>,
    Option<u32>,
    i64,
);

pub fn to_row(name: &str, price: &Price, updated_at: UnixMs) -> Row {
    (
        name.to_owned(),
        price.ask_cents,
        price.ask_count,
        price.bid_cents,
        price.bid_count,
        updated_at - price.fetched_at,
    )
}

pub fn from_row(row: Row, updated_at: UnixMs) -> (Arc<str>, Price) {
    let (name, ask_cents, ask_count, bid_cents, bid_count, age) = row;
    let price = Price {
        ask_cents,
        ask_count,
        bid_cents,
        bid_count,
        fetched_at: updated_at - age,
    };
    (name.into(), price)
}

#[derive(Serialize, Deserialize)]
struct StoredPrices {
    updated_at: UnixMs,
    rows: Vec<Row>,
    asked: HashMap<String, UnixMs>,
    #[serde(default)]
    source: Option<String>,
}

struct Unsaved {
    id: String,
    updated_at: UnixMs,
    prices: Arc<Prices>,
    asked: HashMap<String, UnixMs>,
    source: Option<String>,
}

pub struct Round {
    id: String,
    next: String,
    unsaved: Option<Unsaved>,
    priced_at: Option<UnixMs>,
    points: Vec<Point>,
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
            source: market.source.clone(),
        })
    }

    fn save(self, connection: &rusqlite::Connection) -> rusqlite::Result<()> {
        let rows = self.prices.iter();
        let stored = StoredPrices {
            updated_at: self.updated_at,
            rows: rows
                .map(|(name, price)| to_row(name, price, self.updated_at))
                .collect(),
            asked: self.asked,
            source: self.source,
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
    (market.schedule, market.failure) =
        db::get(connection, &format!("next:{id}"))?.unwrap_or_default();
    let Some(stored) = db::get::<StoredPrices>(connection, &format!("quotes:{id}"))? else {
        return Ok(());
    };
    let updated_at = stored.updated_at;
    market.started_at = updated_at;
    market.saved_at = updated_at;
    market.asked = stored.asked;
    market.source = stored.source;
    let rows = stored.rows.into_iter();
    let prices = rows.map(|row| from_row(row, updated_at));
    fill_market(state, index, updated_at, prices);
    Ok(())
}

pub fn fill_market(
    state: &mut State,
    index: usize,
    updated_at: UnixMs,
    prices: impl Iterator<Item = (Arc<str>, Price)>,
) {
    let prices = prices.map(|(name, price)| (state.known_name(&name), price));
    let prices = prices.collect();
    let market = &mut state.markets[index];
    market.prices = Arc::new(prices);
    market.updated_at = Some(updated_at);
}

impl State {
    pub fn finish_round(&mut self, index: usize, priced_at: Option<UnixMs>, now: UnixMs) -> Round {
        let prices = &self.markets[index].prices;
        let points = self
            .tracked()
            .into_iter()
            .filter_map(|name| Some((name, prices.get(name)?)))
            .filter(|(_, price)| Some(price.fetched_at) == priced_at)
            .map(|(name, price)| Point {
                name: name.to_owned(),
                ask_cents: price.ask_cents,
                bid_cents: price.bid_cents,
            })
            .collect();
        let market = &mut self.markets[index];
        let save = priced_at.is_some()
            && (market.asks_per_item() || now - market.saved_at >= PRICES_SAVE_INTERVAL);
        let round = Round {
            id: market.info.id.clone(),
            next: db::json(&(
                market.schedule,
                market.unshown.as_ref().or(market.failure.as_ref()),
            )),
            unsaved: if save { Unsaved::take(market) } else { None },
            priced_at,
            points,
        };
        self.prices_changed();
        round
    }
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
        let (fetched, failure) = match self.request(&job, rates).await {
            Ok(answer) => answer,
            Err(failure) => (None, Some(failure)),
        };
        let now = self.now();
        let complete = failure.is_none();
        let is_unanswered = fetched.is_none() && complete;
        let round = {
            let mut state = self.state();
            let priced_at = fetched
                .as_ref()
                .map(|fetched| state.store_prices(&job, fetched, now));
            let market = &mut state.markets[job.index];
            market.fetching = false;
            market.finished_at = now;
            if fetched.is_some() {
                market.fetched_at = now;
            } else if market.trigger == Trigger::UserOnly && !job.for_guests {
                job.wanted.iter().for_each(|name| market.leave_open(name));
            }
            if is_unanswered {
                let asked = job.wanted.iter().map(|name| (name.clone(), now));
                market.unanswered.retain(|_, at| now - *at < DAY);
                market.unanswered.extend(asked);
            }
            let interval = market.pause();
            let is_cut = fetched
                .as_ref()
                .is_some_and(|fetched| !fetched.not_asked.is_empty());
            market.schedule = match &failure {
                Some(failure) => market.schedule.failure(now, interval, failure),
                None if is_unanswered => market.schedule,
                None if is_cut => Schedule::success(now, market.min_interval),
                None if market.asks_per_item() => Schedule::success(now, 0),
                None => Schedule::success(now, interval),
            };
            let lost = failure.is_some() && market.give_up_queue(now);
            if failure.is_some() && job.for_guests && !lost {
                market.unshown = failure;
            } else if !is_unanswered {
                (market.failure, market.unshown) = (failure, None);
            }
            state.finish_round(job.index, priced_at, now)
        };
        self.save_round(round).await;
        if complete {
            self.load_sales(job.index, rates).await;
        }
    }

    pub(crate) async fn save_round(&self, round: Round) {
        self.archive_wanted.notify_one();
        let _ = self
            .db
            .call(move |connection| {
                let transaction = connection.transaction()?;
                db::put(&transaction, &format!("next:{}", round.id), &round.next)?;
                if let Some(unsaved) = round.unsaved {
                    unsaved.save(&transaction)?;
                }
                if let Some(at) = round.priced_at {
                    db::insert_points(&transaction, &round.id, at, &round.points)?;
                }
                transaction.commit()
            })
            .await;
    }

    async fn request(
        &self,
        job: &Job,
        rates: &Rates,
    ) -> Result<(Option<Fetched>, Option<Failure>), Failure> {
        sleep(job.wait).await;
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
        let failed = |error: &MarketError| Failure::of_market(error, job.access, key.as_deref());
        match guarded(job.market.fetch(&context)).await? {
            Ok(mut fetched) => {
                let quotes = fetched.quotes.iter();
                let priced = quotes.filter_map(|quote| Price::new(quote, 0)).count();
                if priced == 0 && job.wanted.is_empty() {
                    return Err(failed(&MarketError::Empty));
                }
                if self.state().markets[job.index].is_partial(priced, self.now()) {
                    return Err(Failure::new(PARTIAL));
                }
                let failure = fetched.failure.take().map(|error| failed(&error));
                Ok((Some(fetched), failure))
            }
            Err(error) if job.for_guests && concerns_one_item(&error) => Ok((None, None)),
            Err(error) => Err(failed(&error)),
        }
    }

    pub(crate) async fn secret(&self, key_id: String) -> Result<Option<String>, EngineError> {
        let secrets = self.secrets.clone();
        crate::blocking(move || secrets.get(&key_id)).await?
    }

    pub(crate) fn wants_sales(&self, market: usize) -> bool {
        let state = self.state();
        state.markets[market].info.id == SALES_MARKET
            && !state.follows
            && state.sales_schedule.ready(self.now())
    }

    pub(crate) async fn load_sales(&self, market: usize, rates: &Rates) {
        if !self.wants_sales(market) {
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
        let (next_sales, next_market, stored) = {
            let mut state = self.state();
            let mut next_market = None;
            match result {
                Ok(sales) => {
                    state.sales = StoredSales {
                        fetched_at: now,
                        sales: Arc::new(sales),
                    };
                    state.sales_schedule = Schedule::success(now, SALES_INTERVAL);
                    state.prices_changed();
                }
                Err(failure) => {
                    state.sales_schedule =
                        state.sales_schedule.failure(now, SALES_INTERVAL, &failure);
                    if failure.retry_after.is_some() {
                        let pause = failure.demanded_pause().max(5 * MINUTE);
                        let market = &mut state.markets[market];
                        if now + pause > market.schedule.next_at {
                            market.schedule = Schedule::success(now, pause);
                        }
                        let key = format!("next:{}", market.info.id);
                        next_market = Some((key, db::json(&(market.schedule, &market.failure))));
                    }
                }
            }
            let due = state.sales_schedule.failures == 0
                && now - state.sales_saved_at >= SALES_SAVE_INTERVAL;
            if due {
                state.sales_saved_at = now;
            }
            (
                state.sales_schedule,
                next_market,
                due.then(|| state.sales.clone()),
            )
        };
        let save = move |connection: &mut rusqlite::Connection| {
            let transaction = connection.transaction()?;
            db::put(&transaction, "next:sales", &db::json(&next_sales))?;
            if let Some((key, next)) = next_market {
                db::put(&transaction, &key, &next)?;
            }
            if let Some(sales) = stored {
                db::put(&transaction, "sales", &db::json(&sales))?;
            }
            transaction.commit()
        };
        let _ = self.db.call(save).await;
    }

    pub(crate) async fn daily_loop(&self) {
        loop {
            self.load_catalog().await;
            self.load_averages().await;
            let now = self.now();
            if now - self.state().thinned_at >= DAY {
                self.state().thinned_at = now;
                if let Err(error) = self.thin_history(now).await {
                    eprintln!("Preisverlauf nicht aufgeräumt: {}", error.message);
                }
            }
            sleep(4 * TICK).await;
        }
    }

    async fn thin_history(&self, now: UnixMs) -> Result<(), EngineError> {
        for item in self.db.call(|connection| db::item_ids(connection)).await? {
            let thin = move |connection: &mut _| db::thin_points(connection, item, now);
            while self.db.call(thin).await? > 0 {}
        }
        self.db
            .call(move |connection| db::put(connection, "thinned", &db::json(&now)))
            .await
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
        if self.guest.is_some() {
            return;
        }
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

pub fn load_account(connection: &rusqlite::Connection, state: &mut State) -> rusqlite::Result<()> {
    state.settings = db::get(connection, "settings")?.unwrap_or_default();
    state.account = db::get(connection, "account")?;
    state.choices = db::get(connection, "enabled")?.unwrap_or_default();
    state.registered = db::get(connection, "registered")?.unwrap_or_default();
    state.fees = db::get(connection, "fees")?.unwrap_or_default();
    state.inventory = db::get(connection, "inventory")?;
    state.entries = db::entries(connection)?;
    state.unseen_alerts = db::unseen(connection)?;
    Ok(())
}

pub fn load_all(db: &Db, state: &mut State) -> Result<(), EngineError> {
    db.now(|connection| {
        load_account(connection, state)?;
        state.rates = db::get(connection, "rates")?;
        if let Some(rates) = &state.rates {
            state.rates_schedule = Schedule::success(rates.fetched_at, RATES_INTERVAL);
        }
        state.sales = db::get(connection, "sales")?.unwrap_or_default();
        state.sales_schedule = db::get(connection, "next:sales")?.unwrap_or_default();
        state.thinned_at = db::get(connection, "thinned")?.unwrap_or_default();
        state.inventory_schedule = db::get(connection, "next:inventory")?.unwrap_or_default();
        state.catalog_schedule = db::get(connection, "next:catalog")?.unwrap_or_default();
        for index in 0..state.markets.len() {
            load_market(connection, state, index)?;
        }
        Ok(())
    })
}
