use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use skinwatch_core::types::{Cents, DepotDay, DepotEstimate, SalesWindow, UnixMs};

use crate::offers::window;

const PRICE_KEPT: i64 = 7 * 24 * 60 * 60 * 1000;
const RECENT_DAYS: u32 = 7;
const EARLIER_DAYS: [u32; 2] = [90, 30];
const ENOUGH_SALES: u32 = 5;
const LARGEST_CHANGE: f64 = 3.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Holding {
    pub quantity: u32,
    pub wait_cents: Option<Cents>,
    pub instant_cents: Option<Cents>,
    pub priced_at: UnixMs,
}

pub type Basket = BTreeMap<String, Holding>;

pub fn keep_known_prices(basket: &mut Basket, before: &Basket, now: UnixMs) {
    for (name, holding) in basket {
        let known = before
            .get(name)
            .filter(|known| now - known.priced_at <= PRICE_KEPT);
        if let Some(known) = known.filter(|_| holding.wait_cents.is_none()) {
            *holding = Holding {
                quantity: holding.quantity,
                ..*known
            };
        }
    }
}

pub fn depot_day(day: String, basket: &Basket, before: Option<&Basket>) -> DepotDay {
    let total = |cents: fn(&Holding) -> Option<Cents>| {
        let values = basket.values();
        values
            .map(|holding| cents(holding).unwrap_or(0) * Cents::from(holding.quantity))
            .sum()
    };
    let pieces = |holdings: &mut dyn Iterator<Item = &Holding>| {
        holdings.map(|holding| holding.quantity).sum()
    };
    DepotDay {
        day,
        wait_cents: total(|holding| holding.wait_cents),
        instant_cents: total(|holding| holding.instant_cents),
        moved_cents: before.map(|before| moved_cents(basket, before)),
        pieces: pieces(&mut basket.values()),
        unpriced: pieces(
            &mut basket
                .values()
                .filter(|holding| holding.wait_cents.is_none()),
        ),
    }
}

fn moved_cents(basket: &Basket, before: &Basket) -> Cents {
    let moves = basket.iter().filter_map(|(name, holding)| {
        let earlier = before.get(name)?;
        let kept = Cents::from(holding.quantity.min(earlier.quantity));
        Some(kept * (holding.wait_cents? - earlier.wait_cents?))
    });
    moves.sum()
}

fn change_since(sales: &[SalesWindow], days: u32) -> Option<f64> {
    let median = |days| {
        let known = window(sales, days).filter(|window| window.volume >= ENOUGH_SALES)?;
        known.median_cents.filter(|cents| *cents > 0)
    };
    let change = median(days)? as f64 / median(RECENT_DAYS)? as f64;
    Some(change.clamp(1.0 / LARGEST_CHANGE, LARGEST_CHANGE))
}

pub fn earlier_values<'a>(
    holdings: impl Iterator<Item = (&'a Holding, &'a [SalesWindow])>,
) -> Vec<DepotEstimate> {
    let holdings: Vec<(f64, &[SalesWindow])> = holdings
        .filter_map(|(holding, sales)| {
            Some((
                holding.wait_cents? as f64 * f64::from(holding.quantity),
                sales,
            ))
        })
        .collect();
    let today: f64 = holdings.iter().map(|(value, _)| value).sum();
    let estimates = EARLIER_DAYS.into_iter().filter_map(|days| {
        let mut known = 0.0;
        let mut earlier = 0.0;
        for (value, sales) in &holdings {
            if let Some(change) = change_since(sales, days) {
                known += value;
                earlier += value * change;
            }
        }
        (known > 0.0 && known * 2.0 >= today).then(|| DepotEstimate {
            days_ago: days / 2,
            cents: (earlier * today / known).round() as Cents,
        })
    });
    estimates.collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: UnixMs = 1_800_000_000_000;

    fn holding(quantity: u32, wait: impl Into<Option<Cents>>) -> Holding {
        let wait_cents = wait.into();
        Holding {
            quantity,
            wait_cents,
            instant_cents: wait_cents.map(|cents| cents * 9 / 10),
            priced_at: NOW,
        }
    }

    fn basket(holdings: &[(&str, Holding)]) -> Basket {
        let named = holdings
            .iter()
            .map(|(name, holding)| ((*name).into(), *holding));
        named.collect()
    }

    fn sales(windows: &[(u32, Cents, u32)]) -> Vec<SalesWindow> {
        let windows = windows.iter().map(|(days, median, volume)| SalesWindow {
            days: *days,
            median_cents: Some(*median),
            min_cents: None,
            max_cents: None,
            volume: *volume,
        });
        windows.collect()
    }

    #[test]
    fn a_new_skin_is_no_price_movement() {
        let before = basket(&[("a", holding(1, 1_000))]);
        let now = basket(&[("a", holding(1, 1_000)), ("b", holding(2, 5_000))]);
        let day = depot_day("2026-12-28".into(), &now, Some(&before));
        assert_eq!((day.wait_cents, day.moved_cents), (11_000, Some(0)));
        assert_eq!((day.instant_cents, day.pieces, day.unpriced), (9_900, 3, 0));
    }

    #[test]
    fn only_pieces_that_were_there_on_both_days_move_the_value() {
        let before = basket(&[
            ("a", holding(5, 100)),
            ("sold", holding(1, 900)),
            ("c", holding(1, None)),
        ]);
        let now = basket(&[
            ("a", holding(3, 120)),
            ("c", holding(1, 700)),
            ("d", holding(1, None)),
        ]);
        let day = depot_day("2026-12-28".into(), &now, Some(&before));
        assert_eq!((day.wait_cents, day.moved_cents), (1_060, Some(60)));
        assert_eq!((day.pieces, day.unpriced), (5, 1));
        assert_eq!(depot_day(String::new(), &now, None).moved_cents, None);
    }

    #[test]
    fn a_missing_price_is_kept_for_a_week() {
        let before = basket(&[("a", holding(2, 1_000)), ("b", holding(1, 300))]);
        let missing = |now| {
            let mut basket = basket(&[("a", holding(1, None)), ("b", holding(1, 310))]);
            keep_known_prices(&mut basket, &before, now);
            basket
        };
        let kept = missing(NOW + PRICE_KEPT);
        assert_eq!((kept["a"].quantity, kept["a"].wait_cents), (1, Some(1_000)));
        assert_eq!(kept["a"].priced_at, NOW);
        assert_eq!(kept["b"].wait_cents, Some(310));
        assert_eq!(missing(NOW + PRICE_KEPT + 1)["a"].wait_cents, None);
    }

    #[test]
    fn earlier_values_follow_the_medians_and_need_enough_of_them() {
        let rising = sales(&[(7, 1_200, 9), (30, 1_000, 40), (90, 600, 90)]);
        let quiet = sales(&[(7, 1_200, 2), (30, 100, 40)]);
        let skin = holding(2, 6_000);
        let other = holding(1, 4_000);
        let values = earlier_values([(&skin, &*rising), (&other, &*quiet)].into_iter());
        assert_eq!(
            values,
            [(45, 8_000), (15, 13_333)].map(|(days_ago, cents)| DepotEstimate { days_ago, cents })
        );
        assert!(earlier_values([(&other, &*quiet)].into_iter()).is_empty());
        let large = holding(1, 90_000);
        assert!(earlier_values([(&skin, &*rising), (&large, &*quiet)].into_iter()).is_empty());
    }

    #[test]
    fn a_wild_median_changes_the_value_at_most_threefold() {
        let wild = sales(&[(7, 10, 9), (30, 1_000, 40), (90, 1, 90)]);
        let skin = holding(1, 300);
        let values = earlier_values([(&skin, &*wild)].into_iter());
        assert_eq!([values[0].cents, values[1].cents], [100, 900]);
    }
}
