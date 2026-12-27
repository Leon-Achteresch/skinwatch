use skinwatch_core::types::{Bps, Cents, FeeProfile};

pub const FULL_RATE: Cents = 10_000;
pub const MAX_PRICE: Cents = 10_000_000_000;

pub struct Settlement {
    pub payout: Cents,
    pub deposit: Cents,
    pub stuck: Cents,
}

pub fn rate(bps: Bps) -> Cents {
    Cents::from(bps).min(FULL_RATE)
}

pub fn fixed(cents: Cents) -> Cents {
    cents.clamp(0, MAX_PRICE)
}

fn percentage(amount: Cents, bps: Bps) -> Cents {
    let scaled = i128::from(amount) * i128::from(rate(bps));
    ((scaled + i128::from(FULL_RATE) - 1) / i128::from(FULL_RATE)) as Cents
}

fn sale_bps(price: Cents, fees: &FeeProfile) -> Bps {
    fees.sell_tiers
        .iter()
        .filter(|tier| tier.from_cents <= price)
        .max_by_key(|tier| tier.from_cents)
        .map_or(fees.sell_bps, |tier| tier.bps)
}

pub fn sale_credit(price: Cents, instant: bool, fees: &FeeProfile) -> Cents {
    let instant_bps = fees.instant_sell_bps.filter(|_| instant);
    price - percentage(price, instant_bps.unwrap_or_else(|| sale_bps(price, fees)))
}

pub fn after_payout_fee(balance: Cents, fees: &FeeProfile) -> Cents {
    let kept = balance - percentage(balance, fees.payout_bps) - fixed(fees.payout_fixed_cents);
    kept.max(0)
}

pub fn payout(balance: Cents, fees: &FeeProfile) -> Cents {
    if !fees.payout_possible || balance <= 0 || balance < fees.payout_min_cents {
        return 0;
    }
    after_payout_fee(balance, fees)
}

pub fn deposit(shortfall: Cents, fees: &FeeProfile) -> Cents {
    if shortfall <= 0 {
        return 0;
    }
    shortfall + percentage(shortfall, fees.deposit_bps) + fixed(fees.deposit_fixed_cents)
}

pub fn is_order_too_small(purchases: Cents, fees: &FeeProfile) -> bool {
    (1..fees.purchase_min_cents).contains(&purchases)
}

pub fn smallest_payable(fees: &FeeProfile) -> Option<Cents> {
    let kept_rate = FULL_RATE - rate(fees.payout_bps);
    if !fees.payout_possible || kept_rate == 0 {
        return None;
    }
    let covers_fees =
        ((fixed(fees.payout_fixed_cents) + 1) * FULL_RATE + kept_rate - 1) / kept_rate;
    Some(covers_fees.max(fees.payout_min_cents))
}

pub fn settle(proceeds: Cents, purchases: Cents, fees: &FeeProfile) -> Settlement {
    let (surplus, shortfall) = if fees.balance_reusable {
        ((proceeds - purchases).max(0), (purchases - proceeds).max(0))
    } else {
        (proceeds, purchases)
    };
    let payout = payout(surplus, fees);
    Settlement {
        payout,
        deposit: deposit(shortfall, fees),
        stuck: if payout == 0 { surplus } else { 0 },
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::types::SellTier;

    use super::*;
    use crate::testing::free_market;

    #[test]
    fn percentages_round_up_to_the_next_cent() {
        let fees = FeeProfile {
            sell_bps: 200,
            ..free_market()
        };
        assert_eq!(sale_credit(10_000, false, &fees), 9_800);
        assert_eq!(sale_credit(10_001, false, &fees), 9_800);
        assert_eq!(sale_credit(1, false, &fees), 0);
    }

    #[test]
    fn a_tier_starts_at_its_own_price_and_covers_the_whole_price() {
        let tier = |from_cents, bps| SellTier { from_cents, bps };
        let fees = FeeProfile {
            sell_bps: 800,
            sell_tiers: vec![tier(500_000, 200), tier(100_000, 600)],
            ..free_market()
        };
        assert_eq!(sale_credit(99_999, false, &fees), 91_999);
        assert_eq!(sale_credit(100_000, false, &fees), 94_000);
        assert_eq!(sale_credit(500_000, false, &fees), 490_000);
    }

    #[test]
    fn payout_needs_the_minimum_and_never_goes_below_zero() {
        let fees = FeeProfile {
            payout_bps: 200,
            payout_fixed_cents: 100,
            payout_min_cents: 1_000,
            ..free_market()
        };
        assert_eq!(payout(999, &fees), 0);
        assert_eq!(payout(1_000, &fees), 880);
        let no_minimum = FeeProfile {
            payout_min_cents: 0,
            ..fees.clone()
        };
        assert_eq!(payout(50, &no_minimum), 0);
        assert_eq!(
            payout(
                1_000,
                &FeeProfile {
                    payout_possible: false,
                    ..fees
                }
            ),
            0
        );
    }

    #[test]
    fn deposit_adds_its_fees_on_top() {
        let fees = FeeProfile {
            deposit_bps: 280,
            deposit_fixed_cents: 30,
            ..free_market()
        };
        assert_eq!(deposit(0, &fees), 0);
        assert_eq!(deposit(9_000, &fees), 9_282);
        assert_eq!(deposit(1, &fees), 32);
    }

    #[test]
    fn smallest_payable_is_the_first_balance_that_pays_anything() {
        for (payout_bps, payout_fixed_cents, payout_min_cents) in [
            (0, 0, 0),
            (200, 0, 0),
            (333, 77, 0),
            (500, 100, 90),
            (250, 10, 1_000),
            (9_999, 3, 0),
        ] {
            let fees = FeeProfile {
                payout_bps,
                payout_fixed_cents,
                payout_min_cents,
                ..free_market()
            };
            let smallest = smallest_payable(&fees).unwrap();
            assert!(payout(smallest, &fees) > 0);
            assert_eq!(payout(smallest - 1, &fees), 0);
        }
        assert_eq!(
            smallest_payable(&FeeProfile {
                payout_bps: 10_000,
                ..free_market()
            }),
            None
        );
    }

    #[test]
    fn absurd_fee_values_do_not_overflow() {
        let fees = FeeProfile {
            sell_bps: u32::MAX,
            payout_bps: u32::MAX,
            payout_fixed_cents: Cents::MAX,
            payout_min_cents: Cents::MIN,
            deposit_bps: u32::MAX,
            deposit_fixed_cents: Cents::MAX,
            ..free_market()
        };
        assert_eq!(sale_credit(MAX_PRICE, false, &fees), 0);
        assert_eq!(payout(MAX_PRICE, &fees), 0);
        assert_eq!(deposit(MAX_PRICE, &fees), 3 * MAX_PRICE);
        assert_eq!(smallest_payable(&fees), None);
    }
}
