use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::time::Duration;

use async_trait::async_trait;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use skinwatch_core::types::{
    Cents, DepotDay, FeeProfile, LoadoutDraft, Settings, SteamAccount, TradeUp, UnixMs,
};
use tokio::time::{sleep, timeout};

use crate::contribute::is_name;
use crate::db::{self, Db, json};
use crate::depot::{StoredNotice, StoredPurchase};
use crate::looks::{self, StoredLook};
use crate::profile::{self, StoredProfile};
use crate::state::{Entry, StoredInventory};
use crate::{Engine, EngineError, EngineEvent, commands, loadouts, refresh, trade_ups};

const STORED: &str = "account_stored";
const NEXT_TRY: Duration = Duration::from_secs(60);
const BETWEEN_SAVES: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredAlert {
    pub id: i64,
    pub entry_id: i64,
    pub market_name: String,
    pub total_cents: Cents,
    pub target_cents: Cents,
    pub url: String,
    pub at: UnixMs,
    pub seen: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AccountData {
    pub entries: Vec<Entry>,
    pub alerts: Vec<StoredAlert>,
    pub loadouts: Vec<LoadoutDraft>,
    pub trade_ups: Vec<TradeUp>,
    pub looks: Vec<StoredLook>,
    pub settings: Option<Settings>,
    pub steam: Option<SteamAccount>,
    pub inventory: Option<StoredInventory>,
    pub enabled: BTreeMap<String, bool>,
    pub registered: BTreeSet<String>,
    pub fees: BTreeMap<String, FeeProfile>,
    pub purchases: Vec<StoredPurchase>,
    pub depot_days: Vec<DepotDay>,
    pub notices: Vec<StoredNotice>,
    pub profile: Option<StoredProfile>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Adopted {
    pub entries: usize,
    pub loadouts: usize,
    pub missed: usize,
    pub inventory: bool,
}

#[async_trait]
pub trait AccountArchive: Send + Sync {
    async fn load(&self) -> Result<Option<AccountData>, EngineError>;
    async fn save(&self, data: &AccountData) -> Result<(), EngineError>;
}

pub fn read_account(data_dir: &Path) -> Result<Option<AccountData>, EngineError> {
    let Some(db) = Db::open_existing(data_dir)? else {
        return Ok(None);
    };
    let data = db.now(|connection| read(connection))?;
    Ok(Some(data).filter(|data| *data != AccountData::default()))
}

fn fingerprint(data: &AccountData) -> u64 {
    let mut hasher = DefaultHasher::new();
    json(data).hash(&mut hasher);
    hasher.finish()
}

fn read(connection: &Connection) -> rusqlite::Result<AccountData> {
    let loadouts = db::loadouts(connection)?.into_iter();
    Ok(AccountData {
        entries: db::entries(connection)?,
        alerts: db::stored_alerts(connection)?,
        loadouts: loadouts
            .map(|loadout| LoadoutDraft {
                id: Some(loadout.id),
                name: loadout.name,
                budget_cents: loadout.budget_cents,
                slots: loadout.slots,
            })
            .collect(),
        trade_ups: trade_ups::stored(connection)?,
        looks: looks::stored(connection)?,
        settings: db::get(connection, "settings")?,
        steam: db::get(connection, "account")?,
        inventory: db::get(connection, "inventory")?,
        enabled: db::get(connection, "enabled")?.unwrap_or_default(),
        registered: db::get(connection, "registered")?.unwrap_or_default(),
        fees: db::get(connection, "fees")?.unwrap_or_default(),
        purchases: db::purchases(connection)?,
        depot_days: db::depot_days(connection)?,
        notices: db::notices(connection)?,
        profile: db::get(connection, profile::KEY)?,
    })
}

fn put(connection: &Connection, key: &str, value: Option<String>) -> rusqlite::Result<()> {
    match value {
        Some(value) => db::put(connection, key, &value),
        None => db::remove(connection, key),
    }
}

fn replace(connection: &Connection, data: &AccountData) -> rusqlite::Result<()> {
    connection.execute_batch(
        "DELETE FROM entries; DELETE FROM loadouts; DELETE FROM purchases; DELETE FROM depot_days; DELETE FROM notices;",
    )?;
    for entry in &data.entries {
        db::insert_entry(connection, entry)?;
    }
    for alert in &data.alerts {
        db::insert_alert(connection, alert)?;
    }
    for loadout in &data.loadouts {
        db::insert_loadout(connection, loadout, usize::MAX)?;
    }
    trade_ups::store(connection, &data.trade_ups)?;
    looks::store(connection, &data.looks)?;
    for purchase in &data.purchases {
        db::insert_purchase(connection, purchase)?;
    }
    for day in &data.depot_days {
        db::put_depot_day(connection, day)?;
    }
    for notice in &data.notices {
        db::insert_notice(connection, notice)?;
    }
    put(connection, "settings", data.settings.as_ref().map(json))?;
    put(connection, profile::KEY, data.profile.as_ref().map(json))?;
    put(connection, "account", data.steam.as_ref().map(json))?;
    put(connection, "inventory", data.inventory.as_ref().map(json))?;
    db::put(connection, "enabled", &json(&data.enabled))?;
    db::put(connection, "registered", &json(&data.registered))?;
    db::put(connection, "fees", &json(&data.fees))
}

fn adopt(connection: &Connection, data: AccountData) -> rusqlite::Result<Adopted> {
    let known = read(connection)?;
    let mut adopted = Adopted::default();
    let mut ids = HashMap::new();
    for entry in data.entries {
        let same = known
            .entries
            .iter()
            .find(|known| (known.side, &known.name) == (entry.side, &entry.name));
        let old = entry.id;
        let id = match same {
            Some(same) => same.id,
            None => {
                adopted.entries += 1;
                db::insert_entry(connection, &Entry { id: 0, ..entry })?
            }
        };
        ids.insert(old, id);
    }
    for alert in data.alerts {
        let Some(entry_id) = ids.get(&alert.entry_id).copied() else {
            continue;
        };
        let is_known = known
            .alerts
            .iter()
            .any(|known| (known.entry_id, known.at) == (entry_id, alert.at));
        if !is_known {
            let alert = StoredAlert {
                id: 0,
                entry_id,
                ..alert
            };
            db::insert_alert(connection, &alert)?;
        }
    }
    for loadout in data.loadouts {
        let is_known = known.loadouts.iter().any(|known| {
            (&known.name, known.budget_cents, &known.slots)
                == (&loadout.name, loadout.budget_cents, &loadout.slots)
        });
        if !is_known {
            let loadout = LoadoutDraft {
                id: None,
                ..loadout
            };
            db::insert_loadout(connection, &loadout, usize::MAX)?;
            adopted.loadouts += 1;
        }
    }
    let mut trade_ups = known.trade_ups;
    for given in data.trade_ups {
        let is_known = trade_ups
            .iter()
            .any(|known| (&known.name, &known.picks) == (&given.name, &given.picks));
        if !is_known {
            let id = trade_ups::next_id(&trade_ups);
            trade_ups.push(TradeUp { id, ..given });
        }
    }
    trade_ups::store(connection, &trade_ups)?;
    let mut looks = known.looks;
    for given in data.looks {
        let is_known = looks
            .iter()
            .any(|known| (&known.name, &known.picks) == (&given.name, &given.picks));
        if !is_known {
            let id = looks::next_id(&looks, given.updated_at);
            looks.push(StoredLook { id, ..given });
        }
    }
    looks::store(connection, &looks)?;
    for purchase in data.purchases {
        let is_known = known.purchases.iter().any(|known| {
            (
                &known.name,
                known.float_value,
                known.paint_seed,
                known.sold_at,
            ) == (
                &purchase.name,
                purchase.float_value,
                purchase.paint_seed,
                purchase.sold_at,
            )
        });
        if !is_known {
            db::insert_purchase(connection, &StoredPurchase { id: 0, ..purchase })?;
        }
    }
    for day in data.depot_days {
        if known.depot_days.iter().all(|known| known.day != day.day) {
            db::put_depot_day(connection, &day)?;
        }
    }
    for notice in &data.notices {
        db::insert_notice(connection, notice)?;
    }
    let settings = match (known.settings, data.settings) {
        (Some(known), Some(given)) => Some(Settings {
            onboarding_done: known.onboarding_done || given.onboarding_done,
            ..known
        }),
        (known, given) => known.or(given),
    };
    put(connection, "settings", settings.as_ref().map(json))?;
    let profile = match (known.profile, data.profile) {
        (Some(known), Some(given)) => Some(known.joined(given)),
        (known, given) => known.or(given),
    };
    put(connection, profile::KEY, profile.as_ref().map(json))?;
    let steam = known.steam.or(data.steam);
    let owner = steam.as_ref().map(|steam| &steam.steam_id);
    let inventory = data
        .inventory
        .filter(|inventory| known.inventory.is_none() && Some(&inventory.steam_id) == owner);
    if let Some(inventory) = inventory {
        db::put(connection, "inventory", &json(&inventory))?;
        adopted.inventory = true;
    }
    put(connection, "account", steam.as_ref().map(json))?;
    let mut enabled = data.enabled;
    enabled.extend(known.enabled);
    db::put(connection, "enabled", &json(&enabled))?;
    let mut registered = data.registered;
    registered.extend(known.registered);
    db::put(connection, "registered", &json(&registered))?;
    let mut fees = data.fees;
    fees.extend(known.fees);
    db::put(connection, "fees", &json(&fees))?;
    Ok(adopted)
}

impl AccountData {
    fn without_invalid(mut self, now: UnixMs) -> (Self, usize) {
        let count = |data: &Self| data.entries.len() + data.loadouts.len();
        let before = count(&self);
        self.entries.retain(|entry| {
            is_name(&entry.name)
                && commands::valid_quantity(entry.quantity).is_ok()
                && commands::valid_target(entry.target_cents).is_ok()
                && (0..=now).contains(&entry.created_at)
        });
        self.alerts.retain(|alert| {
            is_name(&alert.market_name)
                && alert.url.starts_with("https://")
                && alert.total_cents > 0
                && alert.target_cents > 0
                && (0..=now).contains(&alert.at)
        });
        self.loadouts.retain(|loadout| {
            is_name(&loadout.name)
                && commands::valid_target(loadout.budget_cents).is_ok()
                && loadouts::valid_places(&loadout.slots)
        });
        self.settings = self
            .settings
            .filter(|settings| commands::valid_settings(settings).is_ok());
        self.steam = self.steam.filter(|steam| {
            steam.steam_id.len() == 17 && steam.steam_id.bytes().all(|byte| byte.is_ascii_digit())
        });
        self.trade_ups.clear();
        self.looks.clear();
        self.purchases.clear();
        self.depot_days.clear();
        self.notices.clear();
        self.profile = None;
        let missed = before - count(&self);
        (self, missed)
    }
}

impl Engine {
    pub async fn import_account(&self, data: AccountData) -> Result<Adopted, EngineError> {
        self.only_owner()?;
        let (mut data, missed) = data.without_invalid(self.now());
        {
            let state = self.state();
            let built_in = |id: &str| {
                let mut markets = state.markets.iter();
                markets.find(|market| market.info.id == id)
            };
            data.enabled.retain(|id, _| built_in(id).is_some());
            data.registered.retain(|id| built_in(id).is_some());
            let fees = std::mem::take(&mut data.fees).into_iter();
            data.fees = fees
                .filter_map(|(id, fees)| {
                    let fees = commands::valid_fees(fees, &built_in(&id)?.built_in_fees).ok()?;
                    Some((id, fees))
                })
                .collect();
        }
        let adopted = {
            let _write = self.write.lock().await;
            let adopt = move |connection: &mut Connection| {
                let transaction = connection.transaction()?;
                let adopted = adopt(&transaction, data)?;
                transaction.commit()?;
                Ok(adopted)
            };
            let adopted = self.db.call(adopt).await?;
            self.reload_account()?;
            adopted
        };
        self.show_account().await;
        Ok(Adopted { missed, ..adopted })
    }

    fn reload_account(&self) -> Result<(), EngineError> {
        let mut state = self.state();
        self.db
            .now(|connection| refresh::load_account(connection, &mut state))?;
        state.entries_changed();
        state.prices_changed();
        state.dirty.inventory = true;
        Ok(())
    }

    async fn show_account(&self) {
        self.publish().await;
        self.emit(EngineEvent::LoadoutsUpdated);
        self.emit(EngineEvent::TradeUpsUpdated);
        self.emit(EngineEvent::LooksUpdated);
        self.emit(EngineEvent::ProfileUpdated);
        self.wake.notify_one();
    }

    pub(crate) async fn account_loop(&self) {
        let Some(archive) = &self.accounts else {
            return;
        };
        let mut restored = false;
        let mut lost = false;
        loop {
            let turn = match &self.guest {
                Some(guest) => guest.main.visits.saves.acquire().await.ok(),
                None => None,
            };
            let synced = self.sync_account(archive.as_ref(), &mut restored).await;
            drop(turn);
            match synced {
                Err(error) if !lost => {
                    eprintln!("Konto: noch nicht in Postgres. {}", error.message);
                    lost = true;
                }
                Ok(()) if lost => {
                    eprintln!("Konto: wieder in Postgres gespeichert.");
                    lost = false;
                }
                _ => {}
            }
            if self.guest.is_some() {
                sleep(BETWEEN_SAVES).await;
            }
            let _ = timeout(NEXT_TRY, self.account_wanted.notified()).await;
        }
    }

    pub async fn save_account(&self) -> Result<(), EngineError> {
        let (Some(archive), Some(guest)) = (&self.accounts, &self.guest) else {
            return Ok(());
        };
        let _turn = guest.main.visits.saves.acquire().await;
        self.sync_account(archive.as_ref(), &mut false).await
    }

    pub async fn export_account(&self) -> Result<AccountData, EngineError> {
        self.db.call(|connection| read(connection)).await
    }

    pub async fn erase_account(&self) -> Result<(), EngineError> {
        let Some(guest) = &self.guest else {
            return Err(EngineError::internal());
        };
        let _turn = guest.main.visits.saves.acquire().await;
        if let Some(archive) = &self.accounts {
            archive.load().await?;
        }
        self.erased.store(true, Ordering::Relaxed);
        let erase = |connection: &mut Connection| {
            let transaction = connection.transaction()?;
            replace(&transaction, &AccountData::default())?;
            transaction.commit()
        };
        self.db.call(erase).await?;
        match &self.accounts {
            Some(archive) => archive.save(&AccountData::default()).await,
            None => Ok(()),
        }
    }

    async fn sync_account(
        &self,
        archive: &dyn AccountArchive,
        restored: &mut bool,
    ) -> Result<(), EngineError> {
        if self.erased.load(Ordering::Relaxed) {
            return Ok(());
        }
        if !*restored {
            match archive.load().await? {
                Some(kept) => self.restore_account(kept).await?,
                None => {
                    self.db
                        .call(|connection| db::remove(connection, STORED))
                        .await?
                }
            }
            *restored = true;
        }
        let (data, stored) = self
            .db
            .call(|connection| Ok((read(connection)?, db::get::<u64>(connection, STORED)?)))
            .await?;
        let current = fingerprint(&data);
        if stored != Some(current) {
            archive.save(&data).await?;
            self.db
                .call(move |connection| db::put(connection, STORED, &json(&current)))
                .await?;
        }
        Ok(())
    }

    async fn restore_account(&self, kept: AccountData) -> Result<(), EngineError> {
        let write = self.write.lock().await;
        let restore = move |connection: &mut Connection| {
            let transaction = connection.transaction()?;
            let local = read(&transaction)?;
            let stored = db::get::<u64>(&transaction, STORED)?;
            let waits = stored.is_some_and(|stored| stored != fingerprint(&local));
            if waits || local == kept {
                return Ok(false);
            }
            replace(&transaction, &kept)?;
            db::put(&transaction, STORED, &json(&fingerprint(&kept)))?;
            if stored.is_none() {
                adopt(&transaction, local)?;
            }
            transaction.commit()?;
            Ok(true)
        };
        if self.db.call(restore).await? {
            self.reload_account()?;
            drop(write);
            self.show_account().await;
        }
        Ok(())
    }
}
