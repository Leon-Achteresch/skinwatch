use std::collections::HashMap;

use serde::Deserialize;
use skinwatch_core::http::{Http, HttpError};
use skinwatch_core::types::{Cents, Side, Specimen, SpecimenQuery, UnixMs};
use skinwatch_markets::encode;
use skinwatch_planner::fade;
use skinwatch_planner::specimen::{Sale, float_factor, is_worth_more, sticker_share};

use crate::schedule::DAY;
use crate::state::{View, best_offer};
use crate::{Engine, EngineError};

pub const HISTORY_URL: &str = "https://csfloat.com/api/v1/history";
const MOST_REMEMBERED: usize = 200;
const MOST_STICKERS: usize = 10;
const GUESSED_SHARES: (f64, f64) = (0.05, 0.15);

#[derive(Default)]
pub struct SalesMemory(HashMap<String, (UnixMs, Vec<Sale>)>);

#[derive(Deserialize)]
struct Row {
    price: f64,
    reference: Option<Reference>,
    item: Item,
}

#[derive(Deserialize)]
struct Reference {
    base_price: f64,
    float_factor: Option<f64>,
    #[serde(default)]
    keychain_price: f64,
    sticker_overpay: Option<Overpay>,
}

#[derive(Deserialize)]
struct Overpay {
    #[serde(default)]
    total_price: f64,
}

#[derive(Deserialize)]
struct Item {
    float_value: Option<f64>,
}

impl SalesMemory {
    fn get(&self, name: &str, since: UnixMs, now: UnixMs) -> Option<Vec<Sale>> {
        let (at, sales) = self.0.get(name)?;
        let is_known = (0..DAY).contains(&(now - at)) && *at >= since;
        is_known.then(|| sales.clone())
    }

    fn put(&mut self, name: String, sales: Vec<Sale>, now: UnixMs) {
        self.0.retain(|_, (at, _)| (0..DAY).contains(&(now - *at)));
        if self.0.len() >= MOST_REMEMBERED {
            let oldest = self.0.iter().min_by_key(|(_, (at, _))| *at);
            if let Some(name) = oldest.map(|(name, _)| name.clone()) {
                self.0.remove(&name);
            }
        }
        self.0.insert(name, (now, sales));
    }
}

async fn load_sales(http: &Http, base: &str, name: &str) -> Result<Vec<Sale>, HttpError> {
    let url = format!("{base}/{}/sales", encode(name));
    let rows: Vec<Row> = http.get_json(&url, &[]).await?;
    let sales = rows.into_iter().filter_map(|row| {
        let reference = row.reference?;
        Some(Sale {
            float_value: row.item.float_value?,
            float_factor: reference.float_factor?,
            price: row.price,
            base_price: reference.base_price,
            stickers: reference
                .sticker_overpay
                .map_or(0.0, |overpay| overpay.total_price),
            charm: reference.keychain_price,
        })
    });
    Ok(sales.collect())
}

impl View {
    fn specimen(&self, query: &SpecimenQuery, sales: Option<&[Sale]>, now: UnixMs) -> Specimen {
        let price_of = |name: &str| {
            let comparison = self.compare(name, 1, now);
            Some(best_offer(Side::Sell, &comparison, 1)?.price_cents)
        };
        let base_cents = price_of(&query.name);
        let known = sales.unwrap_or_default();
        let factor = query
            .float_value
            .and_then(|float| float_factor(known, float));
        let scaled = |share: f64, cents: Cents| (cents as f64 * share).round() as Cents;
        let float_premium_cents = factor
            .zip(base_cents)
            .map(|(factor, base)| scaled(factor - 1.0, base));
        let better_float_than = query.float_value.filter(|_| !known.is_empty()).map(|own| {
            let worse = known.iter().filter(|sale| sale.float_value > own).count();
            worse as f64 / known.len() as f64
        });
        let stickers = query.stickers.iter().filter(|sticker| !sticker.scraped);
        let stickers = stickers.take(MOST_STICKERS);
        let stickers: Vec<_> = stickers
            .map(|sticker| self.cheapest(&sticker.name, now))
            .collect();
        let stickers_cents: Cents = stickers.iter().flatten().sum();
        let unpriced = stickers.iter().filter(|cents| cents.is_none()).count();
        let measured = sticker_share(known);
        let (low, high) = measured.map_or(GUESSED_SHARES, |share| (share, share));
        let sticker_premium_low_cents = scaled(low, stickers_cents);
        let fade = query.paint_seed.and_then(|seed| fade(&query.name, seed));
        let premium = float_premium_cents.unwrap_or_default() + sticker_premium_low_cents;
        Specimen {
            base_cents,
            sales_known: sales.is_some(),
            sales: known.len().try_into().unwrap_or(u32::MAX),
            float_factor: factor,
            float_premium_cents,
            better_float_than,
            fade_percent: fade.map(|fade| fade.percent),
            fade_rarity: fade.map(|fade| fade.at_least_as_good),
            stickers_cents,
            stickers_unpriced: unpriced.try_into().unwrap_or(u32::MAX),
            sticker_share: measured,
            sticker_premium_low_cents,
            sticker_premium_high_cents: scaled(high, stickers_cents),
            value_cents: base_cents.map(|base| base + premium),
            worth_more: base_cents.is_some_and(|base| is_worth_more(premium, base)),
        }
    }

    fn cheapest(&self, name: &str, now: UnixMs) -> Option<Cents> {
        let comparison = self.compare(name, 1, now);
        Some(best_offer(Side::Buy, &comparison, 1)?.price_cents)
    }
}

impl Engine {
    pub async fn specimen(&self, query: SpecimenQuery) -> Result<Specimen, EngineError> {
        let now = self.now();
        let is_known = self.state().knows(&query.name);
        if !is_known || query.stickers.len() > MOST_STICKERS {
            return Err(EngineError::invalid("Diesen Skin kennt Skinwatch nicht."));
        }
        let since = if self.guest.is_none() || query.ask_sales {
            0
        } else {
            let wished_at = self.state().wishes(now).remove(&query.name);
            wished_at.unwrap_or(UnixMs::MAX)
        };
        let memory = self.prices().sold.lock().await;
        let mut sales = memory.get(&query.name, since, now);
        drop(memory);
        if sales.is_none() && query.ask_sales {
            self.may_ask_outside()?;
            let loaded = load_sales(&self.http, &self.history_url, &query.name).await;
            let loaded = loaded.map_err(|_| {
                EngineError::new(
                    "offline",
                    "CSFloat antwortet gerade nicht. Versuch es später noch einmal.",
                )
            })?;
            let mut memory = self.prices().sold.lock().await;
            memory.put(query.name.clone(), loaded.clone(), now);
            sales = Some(loaded);
        }
        let view = self.state().view();
        self.compute(move || view.specimen(&query, sales.as_deref(), now))
            .await
    }
}
