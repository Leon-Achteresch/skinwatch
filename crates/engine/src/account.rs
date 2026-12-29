use std::sync::Arc;

use skinwatch_core::types::{Inventory, InventoryItem, Side, SteamAccount};
use skinwatch_planner::instant_sale;
use skinwatch_steam::inventory::OwnedItems;
use skinwatch_steam::{SteamError, inventory, profile};
use url::Url;

use crate::db::{self, json};
use crate::depot::Receipts;
use crate::guest::{INVENTORY_PAUSE, LARGEST_INVENTORY};
use crate::schedule::{Failure, MINUTE, Schedule};
use crate::state::{StoredInventory, best_offer};
use crate::{Engine, EngineError};

const INVENTORY_INTERVAL: i64 = 30 * MINUTE;
const INVENTORY_PAUSE_AFTER_LIMIT: i64 = 10 * MINUTE;
const REPEATED_CLICK: i64 = 20_000;
const MAX_PROFILE_INPUT: usize = 500;

impl From<SteamError> for EngineError {
    fn from(error: SteamError) -> Self {
        let code = match error {
            SteamError::RateLimited => "rate_limited",
            SteamError::PrivateInventory => "private_inventory",
            SteamError::ProfileNotFound => "profile_not_found",
            SteamError::InvalidProfile => "invalid_profile",
            SteamError::InvalidInventory => "invalid_inventory",
            SteamError::LoginCancelled => "login_cancelled",
            SteamError::LoginTimeout => "login_timeout",
            SteamError::LoginRejected => "login_rejected",
            SteamError::Http(_) => "steam_unavailable",
        };
        Self::new(code, error.to_string())
    }
}

fn no_account() -> EngineError {
    EngineError::new("not_found", "Verbinde zuerst dein Steam-Konto.")
}

impl Engine {
    pub async fn steam_set_profile(&self, input: &str) -> Result<SteamAccount, EngineError> {
        let input = input.trim();
        if input.is_empty() || input.len() > MAX_PROFILE_INPUT {
            return Err(SteamError::InvalidProfile.into());
        }
        self.may_ask_outside()?;
        let account = profile::resolve_at(&self.http, &self.steam_url, input).await?;
        self.set_account(SteamAccount {
            verified: false,
            ..account
        })
        .await
    }

    pub(crate) async fn set_account(
        &self,
        account: SteamAccount,
    ) -> Result<SteamAccount, EngineError> {
        {
            let _write = self.write.lock().await;
            let changed = self
                .state()
                .inventory
                .as_ref()
                .is_some_and(|known| known.steam_id != account.steam_id);
            let stored = json(&account);
            self.db
                .call(move |connection| {
                    if changed {
                        db::remove(connection, "inventory")?;
                    }
                    db::put(connection, "account", &stored)
                })
                .await?;
            let mut state = self.state();
            if changed {
                state.inventory = None;
            }
            state.account = Some(account.clone());
            state.dirty.state = true;
            state.dirty.inventory = true;
        }
        self.publish().await;
        self.inventory_wanted.notify_one();
        Ok(account)
    }

    pub async fn steam_logout(&self) -> Result<(), EngineError> {
        {
            let _write = self.write.lock().await;
            self.db
                .call(|connection| {
                    db::remove(connection, "account")?;
                    db::remove(connection, "inventory")
                })
                .await?;
            let mut state = self.state();
            state.account = None;
            state.inventory = None;
            state.dirty.state = true;
            state.dirty.inventory = true;
        }
        self.publish().await;
        Ok(())
    }

    pub fn inventory_page_url(&self) -> Result<Url, EngineError> {
        let steam_id = self
            .state()
            .account
            .as_ref()
            .map(|account| account.steam_id.clone())
            .ok_or_else(no_account)?;
        Url::parse(&inventory::browser_url(&steam_id)).map_err(|_| EngineError::internal())
    }

    pub async fn get_inventory(&self) -> Result<Inventory, EngineError> {
        let now = self.now();
        let (view, stored) = {
            let state = self.state();
            let owner = state.account.as_ref().map(|account| &account.steam_id);
            let stored = state
                .inventory
                .clone()
                .filter(|stored| Some(&stored.steam_id) == owner);
            (state.view(), stored)
        };
        let Some(stored) = stored else {
            return Ok(Inventory {
                items: Vec::new(),
                total_best_cents: 0,
                hidden_count: 0,
                fetched_at: None,
            });
        };
        let purchases = self.db.call(|connection| db::purchases(connection)).await?;
        let mut receipts = Receipts::new(purchases);
        self.compute(move || {
            let items = stored.owned.items.iter().map(|owned| {
                let comparison = owned
                    .marketable
                    .then(|| view.compare(&owned.name, owned.quantity, now));
                let best = comparison
                    .as_ref()
                    .and_then(|comparison| best_offer(Side::Sell, comparison, owned.quantity));
                let patient = comparison
                    .as_ref()
                    .and_then(|comparison| view.patient_sale(comparison, owned.quantity));
                let instant = comparison
                    .as_ref()
                    .and_then(|comparison| instant_sale(comparison, owned.quantity));
                let mut item = view.item(&owned.name);
                item.image_url = item.image_url.or_else(|| owned.image_url.clone());
                InventoryItem {
                    asset_id: owned.asset_id.clone(),
                    item,
                    quantity: owned.quantity,
                    marketable: owned.marketable,
                    tradable: owned.tradable,
                    tradable_after: owned.tradable_after,
                    float_value: owned.float_value,
                    paint_seed: owned.paint_seed,
                    stickers: view.shown_stickers(&owned.stickers, &owned.sticker_spots()),
                    charm: owned.charm.clone(),
                    charm_image_url: owned
                        .charm
                        .as_ref()
                        .and_then(|charm| view.item(charm).image_url),
                    name_tag: owned.name_tag.clone(),
                    inspect_url: owned.inspect_url.clone(),
                    best_sell_cents: best.map(|offer| offer.total_cents),
                    best_sell_market: best.map(|offer| offer.market_name.clone()),
                    patient_sell_cents: patient.as_ref().map(|(_, cents)| *cents),
                    patient_sell_market: patient.map(|(market, _)| market),
                    instant_sell_cents: instant,
                    purchase: receipts.take(owned),
                }
            });
            let items: Vec<_> = items.collect();
            let values = items.iter().map(|item| {
                item.best_sell_cents
                    .unwrap_or(0)
                    .saturating_mul(item.quantity.into())
            });
            Inventory {
                total_best_cents: values.fold(0, i64::saturating_add),
                hidden_count: stored.owned.hidden_count,
                fetched_at: Some(stored.fetched_at),
                items,
            }
        })
        .await
    }

    pub async fn refresh_inventory(&self) -> Result<Inventory, EngineError> {
        self.load_inventory().await?;
        self.get_inventory().await
    }

    pub async fn import_inventory(
        &self,
        json: &str,
        complete: bool,
    ) -> Result<Inventory, EngineError> {
        let (steam_id, catalog) = self.owner()?;
        let json = json.to_owned();
        let mut owned = self
            .compute(move || inventory::parse_export(&json, &catalog))
            .await??;
        if !complete {
            self.keep_locked(&steam_id, &mut owned);
        }
        self.store_inventory(steam_id, owned).await?;
        self.get_inventory().await
    }

    fn owner(&self) -> Result<(String, Arc<skinwatch_steam::catalog::Catalog>), EngineError> {
        let state = self.state();
        let account = state.account.as_ref().ok_or_else(no_account)?;
        Ok((account.steam_id.clone(), state.catalog.clone()))
    }

    async fn load_inventory(&self) -> Result<(), EngineError> {
        let _slot = self
            .inventory_slot
            .try_acquire()
            .map_err(|_| EngineError::new("busy", "Das Inventar wird gerade geladen."))?;
        let (steam_id, catalog) = self.owner()?;
        let now = self.now();
        let schedule = {
            let state = self.state();
            if state.inventory_schedule.failures > 0 && !state.inventory_schedule.ready(now) {
                return Err(SteamError::RateLimited.into());
            }
            let repeated = match self.guest {
                Some(_) => INVENTORY_PAUSE,
                None => REPEATED_CLICK,
            };
            if state
                .inventory
                .as_ref()
                .is_some_and(|known| (0..repeated).contains(&(now - known.fetched_at)))
            {
                return Ok(());
            }
            state.inventory_schedule
        };
        self.may_ask_outside()?;
        let result = self.fetch_inventory(&steam_id, &catalog).await;
        let now = self.now();
        let schedule = match result {
            Err(SteamError::RateLimited) => {
                schedule.failure(now, INVENTORY_PAUSE_AFTER_LIMIT, &Failure::default())
            }
            _ => Schedule::success(now, INVENTORY_INTERVAL),
        };
        self.state().inventory_schedule = schedule;
        let stored = json(&schedule);
        self.db
            .call(move |connection| db::put(connection, "next:inventory", &stored))
            .await?;
        let mut owned = result?;
        self.keep_locked(&steam_id, &mut owned);
        self.store_inventory(steam_id, owned).await
    }

    fn keep_locked(&self, steam_id: &str, owned: &mut OwnedItems) {
        let known = self.state().inventory.clone();
        if let Some(known) = known.filter(|known| known.steam_id == steam_id) {
            owned.keep_locked(&known.owned, self.now());
        }
    }

    pub(crate) async fn store_inventory(
        &self,
        steam_id: String,
        owned: OwnedItems,
    ) -> Result<(), EngineError> {
        if let Err(error) = self.check_notices().await {
            eprintln!("Mitteilungen nicht geprüft: {}", error.message);
        }
        {
            let _write = self.write.lock().await;
            if self.owner()?.0 != steam_id {
                return Err(no_account());
            }
            let inventory = StoredInventory {
                steam_id,
                fetched_at: self.now(),
                owned: Arc::new(owned),
            };
            let stored = json(&inventory);
            if self.guest.is_some() && stored.len() > LARGEST_INVENTORY {
                return Err(EngineError::new(
                    "too_large",
                    "Dieses Inventar ist zu groß für Skinwatch.",
                ));
            }
            self.db
                .call(move |connection| db::put(connection, "inventory", &stored))
                .await?;
            let mut state = self.state();
            state.inventory = Some(inventory);
            state.dirty.inventory = true;
        }
        self.publish().await;
        Ok(())
    }

    pub(crate) async fn inventory_loop(&self) {
        let due = self.guest.is_none() && {
            let state = self.state();
            state.account.is_some() && state.inventory_schedule.ready(self.now())
        };
        if due {
            let _ = self.load_inventory().await;
        }
        loop {
            self.inventory_wanted.notified().await;
            let _ = self.load_inventory().await;
        }
    }
}
