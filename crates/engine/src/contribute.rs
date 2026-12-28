use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::Arc;

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use serde::{Deserialize, Serialize};
use skinwatch_core::types::{Cents, MarketAccess, UnixMs};
use skinwatch_markets::MarketError;

use crate::archive::ArchivedPrices;
use crate::refresh::{self, PARTIAL, Row};
use crate::schedule::{DAY, MINUTE};
use crate::state::State;
use crate::{Engine, EngineError};

const MAX_UNPACKED: u64 = 32 * 1024 * 1024;
const MAX_NAME_CHARS: usize = 200;
const MAX_PRICE: Cents = i32::MAX as Cents;
const MAX_AGE: i64 = 7 * DAY;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Contribution {
    market: String,
    updated_at: UnixMs,
    checked_at: UnixMs,
    prices: Vec<Row>,
    answered: HashMap<String, UnixMs>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Demand {
    refresh_minutes: u32,
    wanted: Vec<String>,
    markets: HashMap<String, Need>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Need {
    checked_at: UnixMs,
    wished_at: UnixMs,
    asked: HashMap<String, UnixMs>,
    opened: Vec<String>,
}

fn refused(message: impl Into<String>) -> EngineError {
    EngineError::new("implausible", message)
}

fn unreadable() -> EngineError {
    EngineError::invalid("Die gelieferten Preise sind nicht lesbar.")
}

pub fn is_name(name: &str) -> bool {
    !name.trim().is_empty()
        && name.chars().count() <= MAX_NAME_CHARS
        && !name.chars().any(char::is_control)
}

fn is_valid((name, ask, _, bid, _, age): &Row) -> bool {
    let fits = |cents: &Option<Cents>| cents.is_none_or(|cents| (1..=MAX_PRICE).contains(&cents));
    is_name(name)
        && fits(ask)
        && fits(bid)
        && (ask.is_some() || bid.is_some())
        && (0..=MAX_AGE).contains(age)
}

impl Contribution {
    pub fn pack(prices: &ArchivedPrices) -> Result<Vec<u8>, EngineError> {
        let updated_at = prices.updated_at;
        let rows = prices.prices.iter();
        let contribution = Self {
            market: prices.market_id.clone(),
            updated_at,
            checked_at: prices.fetched_at,
            prices: rows
                .map(|(name, price)| refresh::to_row(name, price, updated_at))
                .filter(is_valid)
                .collect(),
            answered: prices.answered.clone(),
        };
        let json = serde_json::to_vec(&contribution).map_err(|_| EngineError::internal())?;
        let mut packed = GzEncoder::new(Vec::new(), Compression::default());
        packed
            .write_all(&json)
            .and_then(|()| packed.finish())
            .map_err(|_| EngineError::internal())
    }

    fn unpack(packed: &[u8]) -> Result<Self, EngineError> {
        let mut json = Vec::new();
        let mut limited = GzDecoder::new(packed).take(MAX_UNPACKED + 1);
        let size = limited.read_to_end(&mut json).map_err(|_| unreadable())?;
        if size as u64 > MAX_UNPACKED {
            return Err(EngineError::invalid(
                "Es sind zu viele Preise auf einmal gekommen.",
            ));
        }
        serde_json::from_slice(&json).map_err(|_| unreadable())
    }

    fn check(&self, now: UnixMs) -> Result<(), EngineError> {
        let times = self.answered.values();
        let mut times = times.chain([&self.updated_at, &self.checked_at]);
        if times.any(|at| !(1..=now + MINUTE).contains(at)) {
            return Err(EngineError::invalid(
                "Die gelieferten Preise tragen eine falsche Uhrzeit.",
            ));
        }
        if !self.prices.iter().all(is_valid) || !self.answered.keys().all(|name| is_name(name)) {
            return Err(EngineError::invalid(
                "Unter den gelieferten Preisen sind ungültige Angaben.",
            ));
        }
        Ok(())
    }
}

impl State {
    fn receive(
        &mut self,
        from: &str,
        given: Contribution,
        now: UnixMs,
    ) -> Result<Option<(usize, UnixMs)>, EngineError> {
        given.check(now)?;
        let mut markets = self.markets.iter();
        let index = markets
            .position(|market| {
                market.info.id == given.market && market.info.access != MarketAccess::LinkOnly
            })
            .ok_or_else(|| EngineError::invalid("Diesen Marktplatz gibt es nicht."))?;
        let market = &self.markets[index];
        let updated_at = given.updated_at.min(now);
        let is_older = market.updated_at.is_some_and(|known| updated_at < known);
        if is_older && !market.asks_per_item() {
            return Ok(None);
        }
        let rows = given.prices.into_iter();
        let fresh = rows.map(|row| refresh::from_row(row, updated_at));
        if market.asks_per_item() {
            let mut prices = (*market.prices).clone();
            for (name, at) in &given.answered {
                let listed = market.listed(name);
                if prices
                    .get(&*listed)
                    .is_some_and(|price| price.fetched_at < *at)
                {
                    prices.remove(&*listed);
                }
            }
            for (name, price) in fresh {
                if prices
                    .get(&name)
                    .is_none_or(|known| known.fetched_at < price.fetched_at)
                {
                    prices.insert(name, price);
                }
            }
            prices.retain(|_, price| now - price.fetched_at < MAX_AGE);
            let newest = market.updated_at.unwrap_or_default().max(updated_at);
            refresh::fill_market(self, index, newest, prices.into_iter());
        } else {
            let fresh: Vec<_> = fresh.collect();
            if fresh.is_empty() {
                return Err(refused(MarketError::Empty.to_string()));
            }
            if market.is_partial(fresh.len(), now) {
                return Err(refused(PARTIAL));
            }
            refresh::fill_market(self, index, updated_at, fresh.into_iter());
        }
        let market = &mut self.markets[index];
        market
            .opened
            .retain(|name| !given.answered.contains_key(name));
        for (name, at) in given.answered {
            let known = market.asked.entry(name).or_default();
            *known = at.max(*known);
        }
        market.started_at = market.started_at.max(given.checked_at.min(now));
        market.fetched_at = now;
        (market.failure, market.unshown) = (None, None);
        market.schedule.failures = 0;
        market.source = Some(from.to_owned());
        Ok(Some((index, updated_at)))
    }
}

impl Engine {
    pub fn price_demand(&self) -> Demand {
        let mut state = self.state();
        state.helped_at = self.now();
        let markets = state.markets.iter().filter(|market| {
            state.is_enabled(market) && market.info.access != MarketAccess::LinkOnly
        });
        let wanted = state.wanted();
        let markets = markets.map(|market| {
            let concerns = |name: &String| wanted.contains(name) || market.opened.contains(name);
            let asked = market.asked.iter().filter(|(name, _)| concerns(name));
            let failed = market.failure.is_some() && !market.fetching;
            let need = Need {
                checked_at: if failed {
                    market.fetched_at
                } else {
                    market.started_at
                },
                wished_at: market.wished_at,
                asked: asked.map(|(name, at)| (name.clone(), *at)).collect(),
                opened: market.opened.clone(),
            };
            (market.info.id.clone(), need)
        });
        Demand {
            refresh_minutes: state.settings.refresh_minutes,
            markets: markets.collect(),
            wanted,
        }
    }

    pub fn follow(&self, demand: Option<Demand>) {
        {
            let now = self.now();
            let mut state = self.state();
            state.follows = true;
            state.paused = demand.is_none();
            if let Some(demand) = demand {
                state.settings.refresh_minutes = demand.refresh_minutes;
                state.wished = demand.wanted;
                let State {
                    markets, choices, ..
                } = &mut *state;
                for market in markets {
                    let need = demand.markets.get(&market.info.id);
                    choices.insert(market.info.id.clone(), need.is_some());
                    let Some(need) = need else {
                        continue;
                    };
                    market.started_at = market.started_at.max(need.checked_at);
                    market.wished_at = need.wished_at;
                    for (name, at) in &need.asked {
                        let known = market.asked.entry(name.clone()).or_default();
                        *known = (*at).max(*known);
                    }
                    for name in &need.opened {
                        if market.item_due(name, 0, now) && !market.queue.contains(name) {
                            market.queue.push(name.clone());
                        }
                    }
                }
            }
        }
        self.wake.notify_one();
        self.archive_wanted.notify_one();
    }

    pub async fn contribute(
        self: &Arc<Self>,
        from: &str,
        packed: Vec<u8>,
    ) -> Result<bool, EngineError> {
        self.only_owner()?;
        let slot = self.contributions.lock().await;
        let given = crate::blocking(move || Contribution::unpack(&packed)).await??;
        let now = self.now();
        let (index, round) = {
            let mut state = self.state();
            state.helped_at = now;
            let Some((index, priced_at)) = state.receive(from, given, now)? else {
                return Ok(false);
            };
            (index, state.finish_round(index, Some(priced_at), now))
        };
        self.save_round(round).await;
        drop(slot);
        self.publish().await;
        if self.wants_sales(index) {
            let engine = Arc::clone(self);
            tokio::spawn(async move {
                let rates = engine.rates().await;
                engine.load_sales(index, &rates).await;
            });
        }
        Ok(true)
    }
}
