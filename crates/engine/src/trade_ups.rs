use std::collections::BTreeMap;

use rusqlite::Connection;
use skinwatch_core::names::wear_name;
use skinwatch_core::types::{
    Cents, Contract, ContractPick, FeeProfile, PriceSource, TradeUp, TradeUpDraft, UnixMs,
};

use crate::commands::valid_target;
use crate::contribute::is_name;
use crate::db::{self, json};
use crate::pricing::Book;
use crate::schedule::MINUTE;
use crate::state::View;
use crate::{Engine, EngineError, EngineEvent};

pub const KEY: &str = "trade_ups";
const MOST_TRADE_UPS: usize = 50;
const MAX_NAME_LENGTH: usize = 60;
const MAX_NOTE_LENGTH: usize = 600;
const MOST_IDEAS: usize = 24;
const IDEAS_AGE: i64 = 5 * MINUTE;

#[derive(Default)]
pub struct IdeaCache {
    revision: u64,
    choices: BTreeMap<String, bool>,
    fees: BTreeMap<String, FeeProfile>,
    at: UnixMs,
    found: Vec<Contract>,
}

fn unknown_trade_up() -> EngineError {
    EngineError::new("not_found", "Dieser Trade-Up existiert nicht mehr.")
}

fn valid(mut draft: TradeUpDraft) -> Result<TradeUpDraft, EngineError> {
    draft.name = draft.name.trim().to_owned();
    if !is_name(&draft.name) || draft.name.chars().count() > MAX_NAME_LENGTH {
        return Err(EngineError::invalid(
            "Der Name muss 1 bis 60 Zeichen lang sein.",
        ));
    }
    draft.note = draft
        .note
        .map(|note| {
            let shown = note
                .chars()
                .filter(|sign| !sign.is_control() || *sign == '\n');
            shown.collect::<String>().trim().to_owned()
        })
        .filter(|note| !note.is_empty());
    let is_too_long = |note: &String| note.chars().count() > MAX_NOTE_LENGTH;
    if draft.note.as_ref().is_some_and(is_too_long) {
        return Err(EngineError::invalid(
            "Die Notiz darf höchstens 600 Zeichen lang sein.",
        ));
    }
    Ok(draft)
}

pub fn stored(connection: &Connection) -> rusqlite::Result<Vec<TradeUp>> {
    Ok(db::get(connection, KEY)?.unwrap_or_default())
}

pub fn store(connection: &Connection, all: &[TradeUp]) -> rusqlite::Result<()> {
    if all.is_empty() {
        return db::remove(connection, KEY);
    }
    db::put(connection, KEY, &json(&all))
}

pub fn next_id(all: &[TradeUp]) -> i64 {
    all.iter().map(|known| known.id).max().unwrap_or_default() + 1
}

fn profit_share(contract: &Contract) -> f64 {
    let cost = contract.cost_cents.unwrap_or(Cents::MAX).max(1);
    contract.expected_cents.unwrap_or(Cents::MIN) as f64 / cost as f64
}

impl View {
    fn ideas(&self, source: PriceSource, now: UnixMs) -> Vec<Contract> {
        let mut book = Book::new(self, source, now);
        let mut found = Vec::new();
        for family in self.catalog.contract_families() {
            for stattrak in [false, true] {
                for wear in (0..5).filter_map(wear_name) {
                    let name = family.variant(stattrak, Some(wear));
                    let Some(size) = Some(&name)
                        .filter(|name| book.sells_often(name))
                        .and_then(|name| self.catalog.contract_size(name))
                    else {
                        continue;
                    };
                    let pick = ContractPick {
                        name,
                        float_value: None,
                        owned: false,
                    };
                    let contract = self.contract_with(&vec![pick; size], &mut book);
                    let is_good = |contract: &Contract| {
                        contract.expected_cents.is_some_and(|cents| cents > 0)
                            && contract
                                .outcomes
                                .iter()
                                .all(|outcome| book.sells_often(&outcome.item.name))
                    };
                    found.extend(contract.ok().filter(is_good));
                }
            }
        }
        found.sort_by(|a, b| profit_share(b).total_cmp(&profit_share(a)));
        found
    }
}

impl Engine {
    async fn priced(
        &self,
        trade_ups: Vec<TradeUp>,
        source: PriceSource,
    ) -> Result<Vec<TradeUp>, EngineError> {
        let now = self.now();
        let view = self.state().view();
        self.compute(move || {
            let mut book = Book::new(&view, source, now);
            let mut price = |trade_up: TradeUp| TradeUp {
                contract: view.contract_with(&trade_up.picks, &mut book).ok(),
                ..trade_up
            };
            trade_ups.into_iter().map(&mut price).collect()
        })
        .await
    }

    pub async fn list_trade_ups(&self, source: PriceSource) -> Result<Vec<TradeUp>, EngineError> {
        let known = self.db.call(|connection| stored(connection)).await?;
        self.priced(known, source).await
    }

    pub async fn save_trade_up(
        &self,
        draft: TradeUpDraft,
        source: PriceSource,
    ) -> Result<TradeUp, EngineError> {
        let draft = valid(draft)?;
        self.check_contract(draft.picks.clone(), source).await?;
        let now = self.now();
        let wanted = draft.id;
        let saved = self.db.call(move |connection| {
            let mut all = stored(connection)?;
            let place = match draft.id {
                Some(id) => all.iter().position(|known| known.id == id),
                None if all.len() < MOST_TRADE_UPS => {
                    all.push(TradeUp {
                        id: next_id(&all),
                        name: String::new(),
                        note: None,
                        by_ai: draft.by_ai,
                        created_at: now,
                        picks: Vec::new(),
                        contract: None,
                    });
                    Some(all.len() - 1)
                }
                None => None,
            };
            let Some(place) = place else {
                return Ok(None);
            };
            all[place] = TradeUp {
                name: draft.name,
                note: draft.note,
                picks: draft.picks,
                ..all[place].clone()
            };
            store(connection, &all)?;
            Ok(Some(all.swap_remove(place)))
        });
        let saved = saved.await?.ok_or_else(|| match wanted {
            Some(_) => unknown_trade_up(),
            None => EngineError::invalid("Mehr als 50 Trade-Ups gehen nicht. Lösch zuerst einen."),
        })?;
        self.emit(EngineEvent::TradeUpsUpdated);
        let mut priced = self.priced(vec![saved], source).await?;
        Ok(priced.swap_remove(0))
    }

    pub async fn remove_trade_up(&self, id: i64) -> Result<(), EngineError> {
        let removed = self.db.call(move |connection| {
            let mut all = stored(connection)?;
            let before = all.len();
            all.retain(|known| known.id != id);
            if all.len() < before {
                store(connection, &all)?;
            }
            Ok(all.len() < before)
        });
        if !removed.await? {
            return Err(unknown_trade_up());
        }
        self.emit(EngineEvent::TradeUpsUpdated);
        Ok(())
    }

    pub async fn find_trade_ups(
        &self,
        max_cost_cents: Option<Cents>,
        source: PriceSource,
    ) -> Result<Vec<Contract>, EngineError> {
        valid_target(max_cost_cents)?;
        let mut caches = self.ideas.lock().await;
        let cache = caches.entry(source).or_default();
        let now = self.now();
        let (view, revision, choices, fees) = {
            let state = self.state();
            let (choices, fees) = (state.choices.clone(), state.fees.clone());
            (state.view(), state.revision, choices, fees)
        };
        let is_recent = (0..IDEAS_AGE).contains(&(now - cache.at))
            && (&cache.choices, &cache.fees) == (&choices, &fees);
        if !is_recent || cache.revision != revision && cache.found.is_empty() {
            *cache = IdeaCache {
                revision,
                choices,
                fees,
                at: now,
                found: self.compute(move || view.ideas(source, now)).await?,
            };
        }
        let affordable = cache.found.iter().filter(|contract| {
            max_cost_cents.is_none_or(|most| contract.cost_cents.is_some_and(|cost| cost <= most))
        });
        Ok(affordable.take(MOST_IDEAS).cloned().collect())
    }
}
