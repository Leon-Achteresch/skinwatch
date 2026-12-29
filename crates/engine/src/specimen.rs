use skinwatch_core::names::split_phase;
use skinwatch_core::types::{Cents, Side, Specimen, SpecimenQuery, UnixMs};
use skinwatch_planner::fade;
use skinwatch_planner::specimen::{Sale, float_factor, is_worth_more, sticker_share};

use crate::floats::sales_path;
use crate::schedule::DAY;
use crate::state::{View, best_offer};
use crate::{Engine, EngineError};

const MOST_STICKERS: usize = 10;
const GUESSED_SHARES: (f64, f64) = (0.05, 0.15);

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
        self.check_known(&query.name)?;
        if query.stickers.len() > MOST_STICKERS {
            return Err(EngineError::invalid(
                "So viele Sticker passen auf keine Waffe.",
            ));
        }
        let since = if self.guest.is_none() || query.ask_sales {
            0
        } else {
            let wished_at = self.state().wishes(now).remove(&query.name);
            wished_at.unwrap_or(UnixMs::MAX)
        };
        let path = sales_path(&query.name);
        let memory = self.prices().floats.lock().await;
        let mut rows = memory.get(&path, DAY, since, now);
        drop(memory);
        if rows.is_none() && query.ask_sales {
            rows = Some(self.ask_csfloat(&path, None).await?);
        }
        let phase = split_phase(&query.name).1;
        let sales = rows.map(|(_, rows)| {
            let sales = rows.iter().filter(|row| row.is_phase(phase));
            sales.filter_map(|row| row.sale()).collect::<Vec<_>>()
        });
        let view = self.state().view();
        self.compute(move || view.specimen(&query, sales.as_deref(), now))
            .await
    }
}
