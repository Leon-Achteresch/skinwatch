use std::collections::BTreeMap;
use std::time::Duration;

use chrono::{DateTime, Datelike, Days, NaiveDate, TimeDelta};
use serde::{Deserialize, Serialize};
use skinwatch_core::euro;
use skinwatch_core::message::Message;
use skinwatch_core::types::{
    Bargain, Cents, Depot, GonePurchase, NewPurchase, Notice, NoticeKind, Purchase, Side, UnixMs,
};
use skinwatch_planner::depot::{Basket, Holding, depot_day, earlier_values, keep_known_prices};
use skinwatch_planner::instant_sale;
use skinwatch_steam::inventory::OwnedItem;
use tokio::time::{sleep, timeout};

use crate::commands::valid_target;
use crate::db::{self, json};
use crate::guest::MOST_PURCHASES;
use crate::schedule::{DAY, HOUR};
use crate::state::{View, best_offer};
use crate::{Engine, EngineError, EngineEvent};

const RECORD_EVERY: Duration = Duration::from_secs(10 * 60);
const BUNDLE: Duration = Duration::from_secs(3);
const BASKETS: &str = "depot_baskets";
const FLOAT_TOLERANCE: f64 = 1e-6;
const FIRST_SKINS: UnixMs = 1_376_352_000_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredPurchase {
    pub id: i64,
    pub name: String,
    pub float_value: Option<f64>,
    pub paint_seed: Option<u32>,
    pub quantity: u32,
    pub price_cents: Cents,
    pub bought_at: Option<UnixMs>,
    pub sold_cents: Option<Cents>,
    pub sold_at: Option<UnixMs>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredNotice {
    pub key: String,
    pub kind: NoticeKind,
    pub title: String,
    pub text: String,
    pub name: Option<String>,
    pub at: UnixMs,
    pub seen: bool,
}

#[derive(Default, Serialize, Deserialize)]
struct Baskets {
    day: String,
    now: Basket,
    before: Option<Basket>,
}

impl StoredPurchase {
    fn is_open(&self) -> bool {
        self.sold_cents.is_none()
    }

    fn fits(&self, owned: &OwnedItem) -> bool {
        let is_same_copy = match (self.float_value, owned.float_value) {
            (Some(known), Some(float)) => {
                (known - float).abs() < FLOAT_TOLERANCE && self.paint_seed == owned.paint_seed
            }
            (known, float) => known.is_none() && float.is_none(),
        };
        self.name == owned.name && is_same_copy
    }

    fn missing(&self, items: &[OwnedItem]) -> u32 {
        let may_be_here = |owned: &&OwnedItem| {
            let is_unclear = self.float_value.is_none() || owned.float_value.is_none();
            self.fits(owned) || is_unclear && self.name == owned.name
        };
        let here = items.iter().filter(may_be_here);
        let here: u32 = here.map(|owned| owned.quantity).sum();
        self.quantity.saturating_sub(here)
    }
}

pub(crate) struct Receipts(Vec<StoredPurchase>);

impl Receipts {
    pub fn new(mut purchases: Vec<StoredPurchase>) -> Self {
        purchases.retain(StoredPurchase::is_open);
        Self(purchases)
    }

    pub fn take(&mut self, owned: &OwnedItem) -> Option<Purchase> {
        let known = self.0.iter_mut().find(|known| known.fits(owned))?;
        let quantity = known.quantity.min(owned.quantity);
        known.quantity -= quantity;
        (quantity > 0).then_some(Purchase {
            price_cents: known.price_cents,
            quantity,
            bought_at: known.bought_at,
        })
    }
}

pub(crate) fn german_day(at: UnixMs) -> NaiveDate {
    let at = DateTime::from_timestamp_millis(at).unwrap_or_default();
    let at = at.naive_utc();
    let change = |month| {
        let last = NaiveDate::from_ymd_opt(at.year(), month, 31).unwrap_or_default();
        let sunday = last - Days::new(last.weekday().num_days_from_sunday().into());
        sunday.and_hms_opt(1, 0, 0).unwrap_or_default()
    };
    let is_summer = (change(3)..change(10)).contains(&at);
    (at + TimeDelta::hours(if is_summer { 2 } else { 1 })).date()
}

fn opened_locks(items: &[OwnedItem], view: &View, now: UnixMs) -> Vec<StoredNotice> {
    let mut days: BTreeMap<NaiveDate, Vec<&OwnedItem>> = BTreeMap::new();
    for owned in items {
        let recent = owned
            .tradable_after
            .filter(|at| (now - DAY..now + HOUR).contains(at));
        if let Some(at) = recent {
            days.entry(german_day(at)).or_default().push(owned);
        }
    }
    let opened = days
        .into_iter()
        .filter(|(_, items)| items.iter().all(|owned| owned.tradable_after <= Some(now)));
    opened
        .map(|(day, items)| {
            let pieces: u32 = items.iter().map(|owned| owned.quantity).sum();
            let value = |owned: &&OwnedItem| {
                let comparison = view.compare(&owned.name, owned.quantity, now);
                let best = best_offer(Side::Sell, &comparison, owned.quantity)?;
                Some(best.total_cents * Cents::from(owned.quantity))
            };
            let cents: Cents = items.iter().filter_map(value).sum();
            StoredNotice {
                key: format!("locks:{day}"),
                kind: NoticeKind::LocksOpen,
                title: match pieces {
                    1 => "1 Skin ist frei".into(),
                    _ => format!("{pieces} Skins sind frei"),
                },
                text: match cents {
                    0 => "Die Handelssperre ist vorbei.".into(),
                    _ => format!("Bester Erlös etwa {}", euro(cents)),
                },
                name: match items[..] {
                    [only] => Some(only.name.clone()),
                    _ => None,
                },
                at: now,
                seen: false,
            }
        })
        .collect()
}

fn wished_bargain(found: Bargain, now: UnixMs) -> StoredNotice {
    let Bargain {
        item,
        offer,
        reference_cents,
        ..
    } = found;
    let percent = (reference_cents - offer.total_cents) * 100 / reference_cents.max(1);
    StoredNotice {
        key: format!("bargain:{}:{}", german_day(now), item.name),
        kind: NoticeKind::Bargain,
        title: format!("{percent} % unter dem üblichen Preis"),
        text: format!(
            "{}: {} bei {}",
            item.name,
            euro(offer.total_cents),
            offer.market_name
        ),
        name: Some(item.name),
        at: now,
        seen: false,
    }
}

impl View {
    fn basket(&self, items: &[OwnedItem], now: UnixMs) -> Basket {
        let mut basket = Basket::new();
        for owned in items.iter().filter(|owned| owned.marketable) {
            let holding = basket.entry(owned.name.clone()).or_insert(Holding {
                quantity: 0,
                wait_cents: None,
                instant_cents: None,
                priced_at: now,
            });
            holding.quantity += owned.quantity;
        }
        for (name, holding) in &mut basket {
            let comparison = self.compare_through_outages(name, holding.quantity, now);
            let best = best_offer(Side::Sell, &comparison, holding.quantity);
            holding.wait_cents = best.map(|offer| offer.total_cents);
            holding.instant_cents = instant_sale(&comparison, holding.quantity);
        }
        basket
    }
}

impl Engine {
    pub(crate) async fn depot_loop(&self) {
        loop {
            let turn = self.background().await;
            if let Err(error) = self.record_depot().await {
                eprintln!("Depot nicht festgehalten: {}", error.message);
            }
            if let Err(error) = self.check_notices().await {
                eprintln!("Mitteilungen nicht geprüft: {}", error.message);
            }
            drop(turn);
            let _ = timeout(RECORD_EVERY, self.depot_wanted.notified()).await;
            sleep(BUNDLE).await;
        }
    }

    async fn record_depot(&self) -> Result<(), EngineError> {
        let now = self.now();
        let (view, stored) = {
            let state = self.state();
            (state.view(), state.inventory.clone())
        };
        let Some(stored) = stored else {
            return Ok(());
        };
        let basket = self
            .compute(move || view.basket(&stored.owned.items, now))
            .await?;
        let today = german_day(now).to_string();
        let _write = self.write.lock().await;
        let record = move |connection: &mut rusqlite::Connection| {
            let transaction = connection.transaction()?;
            let mut baskets: Baskets = db::get(&transaction, BASKETS)?.unwrap_or_default();
            if baskets.day != today {
                let before = std::mem::take(&mut baskets.now);
                baskets = Baskets {
                    day: today.clone(),
                    now: Basket::new(),
                    before: (!before.is_empty()).then_some(before),
                };
            }
            let mut basket = basket;
            keep_known_prices(&mut basket, &baskets.now, now);
            if let Some(before) = &baskets.before {
                keep_known_prices(&mut basket, before, now);
            }
            let is_priced = basket.values().any(|holding| holding.wait_cents.is_some());
            if !basket.is_empty() && !is_priced {
                return Ok(false);
            }
            let day = depot_day(today, &basket, baskets.before.as_ref());
            baskets.now = basket;
            db::put(&transaction, BASKETS, &json(&baskets))?;
            let changed = db::put_depot_day(&transaction, &day)?;
            transaction.commit()?;
            Ok(changed)
        };
        if self.db.call(record).await? {
            self.account_wanted.notify_one();
        }
        Ok(())
    }

    pub(crate) async fn check_notices(&self) -> Result<(), EngineError> {
        let now = self.now();
        let (view, stored, unlimited) = {
            let state = self.state();
            let wishes = state.entries.iter().filter(|entry| {
                entry.side == Side::Buy && !(entry.alert_enabled && entry.target_cents.is_some())
            });
            let wishes: Vec<String> = wishes.map(|entry| entry.name.clone()).collect();
            (state.view(), state.inventory.clone(), wishes)
        };
        let mut found = match stored {
            Some(stored) => {
                self.compute(move || opened_locks(&stored.owned.items, &view, now))
                    .await?
            }
            None => Vec::new(),
        };
        if !unlimited.is_empty() {
            let bargains = self.list_bargains().await?.into_iter();
            let wished = bargains.filter(|found| {
                found.wanted && !found.check_first && unlimited.contains(&found.item.name)
            });
            found.extend(wished.map(|found| wished_bargain(found, now)));
        }
        if found.is_empty() {
            return Ok(());
        }
        let fresh = {
            let _write = self.write.lock().await;
            let store = move |connection: &mut rusqlite::Connection| {
                let transaction = connection.transaction()?;
                let mut fresh = Vec::new();
                for notice in found {
                    if db::insert_notice(&transaction, &notice)? {
                        fresh.push(notice);
                    }
                }
                let unseen = db::unseen(&transaction)?;
                transaction.commit()?;
                Ok((fresh, unseen))
            };
            let (fresh, unseen) = self.db.call(store).await?;
            if fresh.is_empty() {
                return Ok(());
            }
            let mut state = self.state();
            state.unseen_alerts = unseen;
            state.dirty.state = true;
            fresh
        };
        self.publish().await;
        let settings = self.state().settings.clone();
        for notice in fresh {
            let notice = self.notice(notice);
            if settings.wants(Message::from(&notice).kind) {
                self.emit(EngineEvent::Notice(notice));
            }
        }
        Ok(())
    }

    fn notice(&self, stored: StoredNotice) -> Notice {
        let item = stored.name.map(|name| self.state().view().item(&name));
        Notice {
            key: stored.key,
            kind: stored.kind,
            title: stored.title,
            text: stored.text,
            item,
            at: stored.at,
            seen: stored.seen,
        }
    }

    pub async fn list_notices(&self) -> Result<Vec<Notice>, EngineError> {
        let stored = self.db.call(|connection| db::notices(connection)).await?;
        let notices = stored.into_iter().rev();
        Ok(notices.map(|stored| self.notice(stored)).collect())
    }

    pub async fn get_depot(&self) -> Result<Depot, EngineError> {
        let read = |connection: &mut rusqlite::Connection| {
            let baskets: Option<Baskets> = db::get(connection, BASKETS)?;
            Ok((
                db::depot_days(connection)?,
                db::purchases(connection)?,
                baskets.unwrap_or_default().now,
            ))
        };
        let (days, purchases, basket) = self.db.call(read).await?;
        let (view, stored) = {
            let state = self.state();
            (state.view(), state.inventory.clone())
        };
        let holdings = basket
            .iter()
            .map(|(name, holding)| (holding, view.sales_of(name)));
        let earlier = earlier_values(holdings);
        let sold = purchases.iter().filter_map(|purchase| {
            let gain = purchase.sold_cents? - purchase.price_cents;
            Some(gain * Cents::from(purchase.quantity))
        });
        let has_sold = purchases.iter().any(|purchase| !purchase.is_open());
        let settled_cents = has_sold.then(|| sold.sum());
        let items = stored.map(|stored| stored.owned);
        let gone = purchases.into_iter().filter_map(|purchase| {
            let missing = purchase.missing(&items.as_ref()?.items);
            (purchase.is_open() && missing > 0).then(|| GonePurchase {
                id: purchase.id,
                item: view.item(&purchase.name),
                float_value: purchase.float_value,
                purchase: Purchase {
                    price_cents: purchase.price_cents,
                    quantity: missing,
                    bought_at: purchase.bought_at,
                },
            })
        });
        Ok(Depot {
            days,
            earlier,
            gone: gone.collect(),
            settled_cents,
        })
    }

    async fn has_room_for_purchase(&self) -> Result<(), EngineError> {
        if self.guest.is_none() {
            return Ok(());
        }
        let known = self.db.call(|connection| db::purchases(connection)).await?;
        if known.len() < MOST_PURCHASES {
            Ok(())
        } else {
            Err(EngineError::invalid(
                "Mehr Einkäufe kann Skinwatch nicht speichern.",
            ))
        }
    }

    pub async fn set_purchase(
        &self,
        asset_id: String,
        purchase: Option<NewPurchase>,
    ) -> Result<(), EngineError> {
        let now = self.now();
        if let Some(NewPurchase {
            price_cents,
            bought_at,
        }) = purchase
        {
            valid_target(Some(price_cents))
                .map_err(|_| EngineError::invalid("Der Einkaufspreis passt nicht."))?;
            if bought_at.is_some_and(|at| !(FIRST_SKINS..=now + DAY).contains(&at)) {
                return Err(EngineError::invalid("Das Kaufdatum passt nicht."));
            }
        }
        {
            let _write = self.write.lock().await;
            if purchase.is_some() {
                self.has_room_for_purchase().await?;
            }
            let stored = self.state().inventory.clone();
            let inventory = stored.map(|stored| stored.owned);
            let items = inventory.as_ref().map_or(&[][..], |owned| &owned.items);
            let Some(owned) = items.iter().find(|owned| owned.asset_id == asset_id) else {
                return Err(EngineError::new(
                    "not_found",
                    "Dieser Skin ist nicht mehr in deinem Inventar.",
                ));
            };
            let bought = StoredPurchase {
                id: 0,
                name: owned.name.clone(),
                float_value: owned.float_value,
                paint_seed: owned.paint_seed,
                quantity: 0,
                price_cents: 0,
                bought_at: None,
                sold_cents: None,
                sold_at: None,
            };
            let same = items.iter().filter(|other| bought.fits(other));
            let quantity = same.map(|other| other.quantity).sum();
            let owned = owned.clone();
            let present = inventory.clone();
            let saved = self
                .db
                .call(move |connection| {
                    let transaction = connection.transaction()?;
                    let mut known = db::purchases(&transaction)?;
                    known.retain(|known| known.is_open() && known.fits(&owned));
                    let present = present.as_ref().map_or(&[][..], |owned| &owned.items);
                    if known.iter().any(|known| known.missing(present) > 0) {
                        return Ok(false);
                    }
                    for known in known {
                        db::remove_purchase(&transaction, known.id)?;
                    }
                    if let Some(new) = purchase {
                        let bought = StoredPurchase {
                            quantity,
                            price_cents: new.price_cents,
                            bought_at: new.bought_at,
                            ..bought
                        };
                        db::insert_purchase(&transaction, &bought)?;
                    }
                    transaction.commit()?;
                    Ok(true)
                })
                .await?;
            if !saved {
                return Err(EngineError::invalid(
                    "Davon sind Stücke nicht mehr da. Trag zuerst ein, für wie viel du sie verkauft hast.",
                ));
            }
            self.state().dirty.inventory = true;
        }
        self.publish().await;
        Ok(())
    }

    pub async fn settle_purchase(
        &self,
        id: i64,
        sold_cents: Option<Cents>,
    ) -> Result<(), EngineError> {
        if sold_cents != Some(0) {
            valid_target(sold_cents)
                .map_err(|_| EngineError::invalid("Der Verkaufspreis passt nicht."))?;
        }
        let now = self.now();
        {
            let _write = self.write.lock().await;
            if sold_cents.is_some() {
                self.has_room_for_purchase().await?;
            }
            let stored = self.state().inventory.clone();
            let settle = move |connection: &mut rusqlite::Connection| {
                let transaction = connection.transaction()?;
                let purchases = db::purchases(&transaction)?;
                let known = purchases.into_iter().find(|known| known.id == id);
                let Some(known) = known.filter(StoredPurchase::is_open) else {
                    return Ok(false);
                };
                let items = stored
                    .as_ref()
                    .map_or(&[][..], |stored| &stored.owned.items);
                let missing = known.missing(items);
                if missing == 0 {
                    return Ok(false);
                }
                db::remove_purchase(&transaction, id)?;
                if missing < known.quantity {
                    let kept = StoredPurchase {
                        quantity: known.quantity - missing,
                        ..known.clone()
                    };
                    db::insert_purchase(&transaction, &kept)?;
                }
                if sold_cents.is_some() {
                    let sold = StoredPurchase {
                        id: 0,
                        quantity: missing,
                        sold_cents,
                        sold_at: Some(now),
                        ..known
                    };
                    db::insert_purchase(&transaction, &sold)?;
                }
                transaction.commit()?;
                Ok(true)
            };
            if !self.db.call(settle).await? {
                return Err(EngineError::new(
                    "not_found",
                    "Dieser Einkauf ist schon erledigt.",
                ));
            }
            self.state().dirty.inventory = true;
        }
        self.publish().await;
        Ok(())
    }
}
