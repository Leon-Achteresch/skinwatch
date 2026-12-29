use std::collections::HashMap;
use std::iter::repeat_n;
use std::sync::Arc;

use skinwatch_core::names::market_hash_name;
use skinwatch_core::types::{Cents, FeeProfile, PriceSource, UnixMs};
use skinwatch_markets::Market;
use skinwatch_markets::priority::steam::{Average, Averages, Steam, fetch_averages};
use skinwatch_planner::sale_credit;

use crate::Engine;
use crate::schedule::{DAY, Failure, HOUR, MINUTE, Schedule};
use crate::state::{State, View};

const INTERVAL: i64 = 6 * HOUR;
const LIFETIME: i64 = 3 * DAY;
const LARGEST_PREMIUM: Cents = 2;
const SMALL_CHANGE: Cents = 10;
pub const STEAM: &str = "steam";

#[derive(Default, Clone)]
pub struct StoredAverages {
    pub fetched_at: UnixMs,
    pub averages: Arc<Averages>,
}

pub(crate) struct Book<'a> {
    view: &'a View,
    source: PriceSource,
    now: UnixMs,
    steam: HashMap<String, Option<Cents>>,
    earned: HashMap<String, Option<Cents>>,
}

impl<'a> Book<'a> {
    pub fn new(view: &'a View, source: PriceSource, now: UnixMs) -> Self {
        Self {
            view,
            source,
            now,
            steam: HashMap::new(),
            earned: HashMap::new(),
        }
    }

    fn steam(&mut self, name: &str) -> Option<Cents> {
        if self.source == PriceSource::Markets {
            return None;
        }
        if let Some(known) = self.steam.get(name) {
            return *known;
        }
        let cents = self.view.steam_average(name).map(|average| average.cents);
        let cents = cents.filter(|cents| {
            let elsewhere = self.view.cost_of(name, self.now);
            elsewhere.is_none_or(|other| *cents <= other * LARGEST_PREMIUM + SMALL_CHANGE)
        });
        self.steam.insert(name.to_owned(), cents);
        cents
    }

    pub fn earned(&mut self, name: &str) -> Option<Cents> {
        if let Some(known) = self.earned.get(name) {
            return *known;
        }
        let cents = match self.steam(name) {
            Some(cents) => Some(sale_credit(cents, false, &self.view.steam_fees)),
            None => self.view.cash_for(name, self.now),
        };
        self.earned.insert(name.to_owned(), cents);
        cents
    }

    pub fn costs(&mut self, name: &str, pieces: u32) -> Vec<Cents> {
        match self.steam(name) {
            Some(cents) => repeat_n(cents, pieces as usize).collect(),
            None => self.view.costs_of(name, pieces, self.now),
        }
    }

    pub fn sells_often(&self, name: &str) -> bool {
        skinwatch_planner::sells_often(self.view.sales_of(name))
    }

    pub fn others<'n>(&mut self, names: impl IntoIterator<Item = &'n str>) -> u32 {
        if self.source == PriceSource::Markets {
            return 0;
        }
        let others = names.into_iter().filter(|name| self.steam(name).is_none());
        others.count().try_into().unwrap_or(u32::MAX)
    }
}

impl View {
    pub(crate) fn steam_average(&self, name: &str) -> Option<Average> {
        let exact = self.steam_averages.get(name);
        let found = exact.or_else(|| self.steam_averages.get(&market_hash_name(name)));
        found.copied()
    }
}

impl State {
    pub(crate) fn steam_fees(&self) -> FeeProfile {
        self.fees
            .get(STEAM)
            .cloned()
            .unwrap_or_else(|| Steam.fees())
    }
}

impl Engine {
    pub(crate) async fn load_averages(&self) {
        let (schedule, rates) = {
            let state = self.state();
            (state.averages_schedule, state.rates.clone())
        };
        let Some(stored) = rates.filter(|_| schedule.ready(self.now())) else {
            return;
        };
        let result = {
            let _permit = self.requests.acquire().await;
            fetch_averages(&self.http, &stored.rates, &self.averages_url).await
        };
        let now = self.now();
        let mut state = self.state();
        match result {
            Ok(averages) => {
                state.averages = StoredAverages {
                    fetched_at: now,
                    averages: averages.into(),
                };
                state.averages_schedule = Schedule::success(now, INTERVAL);
                state.prices_changed();
            }
            Err(error) => {
                eprintln!("Steam-Preise nicht geladen: {error}");
                let failure = Failure::new("Steam-Preise fehlen");
                state.averages_schedule = schedule.failure(now, 5 * MINUTE, &failure);
                let is_old = now - state.averages.fetched_at > LIFETIME;
                if is_old && !state.averages.averages.is_empty() {
                    state.averages = StoredAverages::default();
                    state.prices_changed();
                }
            }
        }
    }
}
