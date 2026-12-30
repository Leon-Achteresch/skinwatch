use std::collections::{HashMap, HashSet};

use skinwatch_core::types::{
    AlertEvent, AppState, CatalogItem, Cents, Comparison, Confidence, FeeProfile, History,
    NewWatchEntry, Plan, PlanOptions, Settings, ShownSkin, Skin, SkinHit, UnixMs, WatchEntry,
    WornSkin,
};
use skinwatch_planner::contracts::wear_at;
use url::Url;

use crate::colors;
use crate::db::{self, json};
use crate::floats::MARKET;
use crate::guest::MOST_ENTRIES;
use crate::schedule::{DAY, Failure, Schedule};
use crate::state::{Entry, MarketState, View};
use crate::{Engine, EngineError, urls};

pub const MAX_TARGET: Cents = 100_000_000;
const MAX_BPS: u32 = 5_000;
const MAX_FIXED_FEE: Cents = 100_000;
const MAX_PAYOUT_MINIMUM: Cents = 1_000_000;
const MAX_TIERS: usize = 10;
const MAX_KEY_LENGTH: usize = 512;
const MAX_QUERY_LENGTH: usize = 200;
const MOST_WORN: usize = 400;

pub fn valid_quantity(quantity: u32) -> Result<(), EngineError> {
    if (1..=1_000).contains(&quantity) {
        Ok(())
    } else {
        Err(EngineError::invalid(
            "Die Anzahl muss zwischen 1 und 1000 liegen.",
        ))
    }
}

pub fn valid_target(target: Option<Cents>) -> Result<(), EngineError> {
    if target.is_none_or(|cents| (1..=MAX_TARGET).contains(&cents)) {
        Ok(())
    } else {
        Err(EngineError::invalid(
            "Der Zielpreis muss zwischen 0,01 € und 1.000.000 € liegen.",
        ))
    }
}

pub fn valid_settings(settings: &Settings) -> Result<(), EngineError> {
    if !(5..=60).contains(&settings.refresh_minutes) {
        return Err(EngineError::invalid(
            "Der Abstand muss zwischen 5 und 60 Minuten liegen.",
        ));
    }
    valid_options(&settings.plan_options)
}

fn valid_options(options: &PlanOptions) -> Result<(), EngineError> {
    if options.max_markets == Some(0) {
        Err(EngineError::invalid(
            "Mindestens ein Marktplatz muss erlaubt sein.",
        ))
    } else {
        Ok(())
    }
}

pub fn valid_fees(mut fees: FeeProfile, built_in: &FeeProfile) -> Result<FeeProfile, EngineError> {
    fees.sell_tiers.sort_by_key(|tier| tier.from_cents);
    let rates = fees.sell_tiers.iter().map(|tier| tier.bps).chain([
        fees.sell_bps,
        fees.payout_bps,
        fees.deposit_bps,
        fees.instant_sell_bps.unwrap_or_default(),
    ]);
    let tiers_fit = fees.sell_tiers.len() <= MAX_TIERS
        && fees
            .sell_tiers
            .iter()
            .all(|tier| (1..=MAX_TARGET).contains(&tier.from_cents))
        && fees
            .sell_tiers
            .windows(2)
            .all(|pair| pair[0].from_cents < pair[1].from_cents);
    let amounts_fit = (0..=MAX_FIXED_FEE).contains(&fees.payout_fixed_cents)
        && (0..=MAX_FIXED_FEE).contains(&fees.deposit_fixed_cents)
        && (0..=MAX_PAYOUT_MINIMUM).contains(&fees.payout_min_cents)
        && (0..=MAX_PAYOUT_MINIMUM).contains(&fees.purchase_min_cents);
    if !tiers_fit || !amounts_fit || rates.into_iter().any(|bps| bps > MAX_BPS) {
        return Err(EngineError::invalid(
            "Diese Gebühren sind nicht möglich. Erlaubt sind höchstens 50 %.",
        ));
    }
    fees.confidence = Confidence::User;
    fees.source_url.clone_from(&built_in.source_url);
    fees.note.clone_from(&built_in.note);
    Ok(fees)
}

pub fn unknown_item() -> EngineError {
    EngineError::new("not_found", "Diesen Skin kennt Skinwatch nicht.")
}

fn unknown_entry() -> EngineError {
    EngineError::new("not_found", "Dieser Eintrag existiert nicht mehr.")
}

impl Engine {
    pub async fn get_state(&self) -> Result<AppState, EngineError> {
        Ok(self.state().app_state(self.now()))
    }

    pub async fn refresh_prices(&self) -> Result<(), EngineError> {
        if self.guest.is_some() {
            let wanted = self.state().wanted();
            self.ask_main(&wanted);
            return Ok(());
        }
        {
            let mut state = self.state();
            state.manual_refresh = true;
            state.dirty.state = true;
        }
        self.publish().await;
        self.wake.notify_one();
        Ok(())
    }

    pub async fn search_items(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<Vec<CatalogItem>, EngineError> {
        if query.len() > MAX_QUERY_LENGTH {
            return Ok(Vec::new());
        }
        let catalog = self.state().catalog.clone();
        Ok(catalog.search(query, limit.min(100)))
    }

    pub async fn search_skins(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<Vec<SkinHit>, EngineError> {
        if query.len() > MAX_QUERY_LENGTH {
            return Ok(Vec::new());
        }
        let now = self.now();
        let view = self.state().view();
        let query = query.to_owned();
        self.compute(move || view.search_skins(&query, limit.min(100), now))
            .await
    }

    pub async fn get_skin(&self, name: &str) -> Result<Skin, EngineError> {
        let now = self.now();
        let view = self.known_view(name)?;
        let name = name.to_owned();
        self.compute(move || view.skin(&name, now)).await
    }

    pub fn worn_skins(&self, skins: &[WornSkin]) -> Vec<Option<ShownSkin>> {
        let catalog = self.state().catalog.clone();
        let shown = skins.iter().take(MOST_WORN).map(|skin| {
            let item = catalog.worn(&skin.weapon, skin.paint, wear_at(skin.wear))?;
            let colors = colors::of(&item.name).unwrap_or_default();
            let colors = colors.iter().map(|color| format!("#{:06x}", color.rgb));
            Some(ShownSkin {
                colors: colors.collect(),
                item,
            })
        });
        shown.collect()
    }

    fn known_view(&self, name: &str) -> Result<View, EngineError> {
        let state = self.state();
        if !state.knows(name) {
            return Err(unknown_item());
        }
        Ok(state.view())
    }

    pub async fn open_item(&self, name: &str) -> Result<(), EngineError> {
        let now = self.now();
        {
            let mut state = self.state();
            if !state.knows(name) {
                return Err(unknown_item());
            }
            match self.guest {
                Some(_) => state.look_at(name, now),
                None => state.queue_open_item(name, now),
            }
            state.open_item = Some(name.to_owned());
        }
        self.pass_wishes();
        self.ask_main(&[name.to_owned()]);
        self.wake.notify_one();
        Ok(())
    }

    pub async fn compare_item(&self, name: &str, quantity: u32) -> Result<Comparison, EngineError> {
        let now = self.now();
        let view = self.known_view(name)?;
        let name = name.to_owned();
        self.compute(move || view.compare(&name, quantity.max(1), now))
            .await
    }

    pub async fn item_history(&self, name: &str, days: u32) -> Result<History, EngineError> {
        let since = self.now() - i64::from(days.clamp(1, 400)) * DAY;
        let prices = self.prices();
        let sales = self
            .state()
            .sales
            .sales
            .get(name)
            .cloned()
            .unwrap_or_default();
        let mut archived = prices.archived_history(name, since).await;
        if self.guest.is_some()
            && let Some(points) = &mut archived
        {
            let state = self.state();
            let wished_at = state.wishes(self.now()).remove(name);
            let markets = state.markets.iter();
            let markets: HashMap<_, _> = markets
                .map(|market| (&market.info.id, market.asks_per_item()))
                .collect();
            points.retain(|point| match markets.get(&point.market_id) {
                Some(false) => true,
                Some(true) => wished_at.is_some_and(|at| point.at - DAY / 2 >= at),
                None => false,
            });
        }
        let name = name.to_owned();
        let mut points = match &self.guest {
            Some(_) => Vec::new(),
            None => {
                let load = move |connection: &mut _| db::points(connection, &name, since);
                self.db.call(load).await?
            }
        };
        if let Some(archived) = archived {
            let first = archived.first().map_or(UnixMs::MAX, |point| point.at);
            points.retain(|point| point.at < first);
            points.extend(archived);
        }
        Ok(History { points, sales })
    }

    pub async fn list_entries(&self) -> Result<Vec<WatchEntry>, EngineError> {
        let state = self.state();
        let view = state.view();
        Ok(state
            .entries
            .iter()
            .map(|entry| view.entry(entry))
            .collect())
    }

    pub async fn add_entry(&self, new: NewWatchEntry) -> Result<WatchEntry, EngineError> {
        valid_quantity(new.quantity)?;
        valid_target(new.target_cents)?;
        let name = new.name.trim().to_owned();
        if !self.state().knows(&name) {
            return Err(unknown_item());
        }
        let write = self.write.lock().await;
        let known = self
            .state()
            .entries
            .iter()
            .find(|entry| entry.side == new.side && entry.name == name)
            .cloned();
        let entry = match known {
            Some(mut entry) => {
                entry.quantity += new.quantity;
                valid_quantity(entry.quantity)?;
                if new.target_cents.is_some() && new.target_cents != entry.target_cents {
                    entry.target_cents = new.target_cents;
                    entry.armed = true;
                }
                self.store_entry(entry).await?
            }
            None => {
                if self.guest.is_some() && self.state().entries.len() >= MOST_ENTRIES {
                    return Err(EngineError::invalid(
                        "Mehr als 300 Einträge gehen nicht. Lösch zuerst einen.",
                    ));
                }
                let mut entry = Entry {
                    id: 0,
                    side: new.side,
                    name,
                    quantity: new.quantity,
                    target_cents: new.target_cents,
                    alert_enabled: true,
                    armed: true,
                    in_plan: true,
                    created_at: self.now(),
                };
                let stored = entry.clone();
                entry.id = self
                    .db
                    .call(move |connection| db::insert_entry(connection, &stored))
                    .await?;
                let mut state = self.state();
                state.entries.push(entry.clone());
                state.entries_changed();
                state.view().entry(&entry)
            }
        };
        drop(write);
        self.wake.notify_one();
        self.publish().await;
        Ok(entry)
    }

    async fn store_entry(&self, entry: Entry) -> Result<WatchEntry, EngineError> {
        let stored = entry.clone();
        self.db
            .call(move |connection| db::update_entry(connection, &stored))
            .await?;
        let mut state = self.state();
        if let Some(known) = state.entries.iter_mut().find(|known| known.id == entry.id) {
            known.clone_from(&entry);
        }
        state.entries_changed();
        Ok(state.view().entry(&entry))
    }

    pub async fn update_entry(&self, new: WatchEntry) -> Result<WatchEntry, EngineError> {
        valid_quantity(new.quantity)?;
        valid_target(new.target_cents)?;
        let write = self.write.lock().await;
        let known = self
            .state()
            .entries
            .iter()
            .find(|entry| entry.id == new.id)
            .cloned()
            .ok_or_else(unknown_entry)?;
        if known.side != new.side || known.name != new.item.name {
            return Err(EngineError::invalid(
                "Skin und Richtung eines Eintrags lassen sich nicht ändern.",
            ));
        }
        let rearmed =
            known.target_cents != new.target_cents || (new.alert_enabled && !known.alert_enabled);
        let entry = self
            .store_entry(Entry {
                quantity: new.quantity,
                target_cents: new.target_cents,
                alert_enabled: new.alert_enabled,
                in_plan: new.in_plan,
                armed: known.armed || rearmed,
                ..known
            })
            .await?;
        drop(write);
        self.publish().await;
        Ok(entry)
    }

    pub async fn remove_entry(&self, id: i64) -> Result<(), EngineError> {
        {
            let _write = self.write.lock().await;
            if !self.state().entries.iter().any(|entry| entry.id == id) {
                return Err(unknown_entry());
            }
            let unseen = self
                .db
                .call(move |connection| {
                    db::remove_entry(connection, id)?;
                    db::unseen(connection)
                })
                .await?;
            let mut state = self.state();
            state.entries.retain(|entry| entry.id != id);
            state.entries_changed();
            state.dirty.state |= state.unseen_alerts != unseen;
            state.unseen_alerts = unseen;
        }
        self.publish().await;
        Ok(())
    }

    pub async fn compute_plan(&self, options: PlanOptions) -> Result<Plan, EngineError> {
        valid_options(&options)?;
        self.plan(options).await
    }

    pub(crate) fn market<T>(
        &self,
        id: &str,
        read: impl FnOnce(&MarketState) -> T,
    ) -> Result<T, EngineError> {
        let state = self.state();
        let market = state.markets.iter().find(|market| market.info.id == id);
        market
            .map(read)
            .ok_or_else(|| EngineError::new("not_found", "Diesen Marktplatz gibt es nicht."))
    }

    pub async fn set_market_enabled(&self, id: &str, enabled: bool) -> Result<(), EngineError> {
        self.market(id, |_| ())?;
        {
            let _write = self.write.lock().await;
            let mut choices = self.state().choices.clone();
            choices.insert(id.to_owned(), enabled);
            let stored = json(&choices);
            self.db
                .call(move |connection| db::put(connection, "enabled", &stored))
                .await?;
            let mut state = self.state();
            state.choices = choices;
            state.prices_changed();
        }
        self.publish().await;
        self.wake.notify_one();
        Ok(())
    }

    pub async fn set_market_registered(
        &self,
        id: &str,
        registered: bool,
    ) -> Result<(), EngineError> {
        self.market(id, |_| ())?;
        {
            let _write = self.write.lock().await;
            let mut all = self.state().registered.clone();
            match registered {
                true => all.insert(id.to_owned()),
                false => all.remove(id),
            };
            let stored = json(&all);
            self.db
                .call(move |connection| db::put(connection, "registered", &stored))
                .await?;
            let mut state = self.state();
            state.registered = all;
            state.prices_changed();
        }
        self.publish().await;
        Ok(())
    }

    pub async fn set_market_key(&self, id: &str, key: Option<String>) -> Result<(), EngineError> {
        self.only_owner()?;
        let key_id = self.market(id, |market| {
            market.takes_key().then(|| market.key_id.clone())
        })?;
        let key_id = key_id
            .ok_or_else(|| EngineError::invalid("Dieser Marktplatz braucht keinen Schlüssel."))?;
        let key = key.map(|key| key.trim().to_owned());
        if key.as_ref().is_some_and(|key| {
            key.is_empty()
                || key.len() > MAX_KEY_LENGTH
                || !key.chars().all(|char| char.is_ascii_graphic())
        }) {
            return Err(EngineError::invalid("Das ist kein gültiger Schlüssel."));
        }
        {
            let _write = self.write.lock().await;
            let has_key = key.is_some();
            let (secrets, stored_under) = (self.secrets.clone(), key_id.clone());
            crate::blocking(move || match key {
                Some(key) => secrets.set(&stored_under, &key),
                None => secrets.delete(&stored_under),
            })
            .await??;
            if id == MARKET {
                self.forget_csfloat_pause().await;
            }
            let changed = {
                let mut state = self.state();
                let mut changed = Vec::new();
                for market in state
                    .markets
                    .iter_mut()
                    .filter(|market| market.takes_key() && market.key_id == key_id)
                {
                    market.has_key = has_key;
                    market.show_failure();
                    if market
                        .failure
                        .as_ref()
                        .is_some_and(|failure| failure.key_refused)
                    {
                        market.failure = Some(Failure::new("Neuer Schlüssel noch nicht geprüft"));
                        market.schedule = Schedule::success(market.finished_at, market.pause());
                        changed.push((
                            format!("next:{}", market.info.id),
                            json(&(market.schedule, &market.failure)),
                        ));
                    }
                }
                state.prices_changed();
                changed
            };
            self.db
                .call(move |connection| {
                    changed
                        .iter()
                        .try_for_each(|(key, value)| db::put(connection, key, value))
                })
                .await?;
        }
        self.publish().await;
        self.wake.notify_one();
        Ok(())
    }

    pub async fn set_market_fees(
        &self,
        id: &str,
        fees: Option<FeeProfile>,
    ) -> Result<(), EngineError> {
        let built_in = self.market(id, |market| market.built_in_fees.clone())?;
        let fees = fees.map(|fees| valid_fees(fees, &built_in)).transpose()?;
        {
            let _write = self.write.lock().await;
            let mut all = self.state().fees.clone();
            match fees {
                Some(fees) => all.insert(id.to_owned(), fees),
                None => all.remove(id),
            };
            let stored = json(&all);
            self.db
                .call(move |connection| db::put(connection, "fees", &stored))
                .await?;
            let mut state = self.state();
            state.fees = all;
            state.prices_changed();
        }
        self.publish().await;
        Ok(())
    }

    pub async fn update_settings(&self, mut settings: Settings) -> Result<Settings, EngineError> {
        valid_settings(&settings)?;
        let mut kinds = HashSet::new();
        settings.muted.retain(|kind| kinds.insert(*kind));
        {
            let _write = self.write.lock().await;
            let stored = json(&settings);
            self.db
                .call(move |connection| db::put(connection, "settings", &stored))
                .await?;
            let mut state = self.state();
            state.settings = settings.clone();
            state.dirty.state = true;
        }
        self.publish().await;
        self.widget.notify_one();
        self.wake.notify_one();
        Ok(settings)
    }

    pub async fn list_alerts(&self) -> Result<Vec<AlertEvent>, EngineError> {
        let mut alerts = self.db.call(|connection| db::alerts(connection)).await?;
        let view = self.state().view();
        for alert in &mut alerts {
            alert.item = view.item(&alert.item.name);
        }
        Ok(alerts)
    }

    pub async fn mark_alerts_seen(&self) -> Result<(), EngineError> {
        {
            let _write = self.write.lock().await;
            self.db.call(|connection| db::mark_seen(connection)).await?;
            let mut state = self.state();
            state.unseen_alerts = 0;
            state.dirty.state = true;
        }
        self.publish().await;
        Ok(())
    }

    pub fn check_url(&self, url: &str) -> Result<Url, EngineError> {
        urls::check(&self.prices().hosts, url)
    }
}
