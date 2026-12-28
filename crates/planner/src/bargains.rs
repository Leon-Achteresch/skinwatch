use skinwatch_core::types::{
    Bargain, Cents, Comparison, Offer, PriceWarning, SalesWindow, Side, UnixMs,
};

use crate::offers::{trustworthy_offers, window};

const ENOUGH_MARKETS: usize = 4;
const ENOUGH_MONTH_SALES: u32 = 15;
const ENOUGH_WEEK_SALES: u32 = 5;
const FRESH: i64 = 60 * 60 * 1_000;
const LARGEST_COST_PERCENT: Cents = 95;
const SUSPICIOUS_PERCENT: Cents = 60;

pub fn sells_often(sales: &[SalesWindow]) -> bool {
    window(sales, 30).is_some_and(|month| month.volume >= ENOUGH_MONTH_SALES)
}

fn is_comparable(offer: &&Offer) -> bool {
    !offer.warnings.iter().any(|warning| {
        matches!(
            warning,
            PriceWarning::Stale | PriceWarning::TradeValue | PriceWarning::AnyPhase
        )
    })
}

pub fn bargain(comparison: &Comparison, sales: &[SalesWindow], now: UnixMs) -> Option<Bargain> {
    if !sells_often(sales) {
        return None;
    }
    let offers: Vec<_> = comparison.buy.iter().filter(is_comparable).collect();
    if offers.len() < ENOUGH_MARKETS {
        return None;
    }
    let mut asks: Vec<_> = offers.iter().map(|offer| offer.price_cents).collect();
    asks.sort_unstable();
    let middle = asks.len() / 2;
    let median = if asks.len() % 2 == 1 {
        asks[middle]
    } else {
        (asks[middle - 1] + asks[middle]) / 2
    };
    let week = window(sales, 7).filter(|week| week.volume >= ENOUGH_WEEK_SALES);
    let sold = week.and_then(|week| week.median_cents);
    let reference_cents = sold.map_or(median, |sold| sold.min(median));
    let is_open = |offer: &&&Offer| {
        now.saturating_sub(offer.fetched_at) <= FRESH
            && !offer.warnings.contains(&PriceWarning::BelowMinimum)
    };
    let cheapest = offers.iter().filter(is_open);
    let offer = *cheapest.min_by_key(|offer| offer.total_cents)?;
    let cost = offer.total_cents;
    let resale = trustworthy_offers(Side::Sell, comparison, 1).into_iter();
    let resale = resale
        .filter(|other| !other.instant && other.market_id != offer.market_id)
        .map(|other| other.total_cents);
    (cost * 100 <= reference_cents * LARGEST_COST_PERCENT).then(|| Bargain {
        item: comparison.item.clone(),
        offer: offer.clone(),
        reference_cents,
        week_sales: window(sales, 7).map_or(0, |week| week.volume),
        resale_cents: resale.max(),
        check_first: cost * 100 < reference_cents * SUSPICIOUS_PERCENT
            || offer.warnings.contains(&PriceWarning::PriceOutlier),
        wanted: false,
    })
}

#[cfg(test)]
mod tests {
    use skinwatch_core::types::FeeProfile;

    use super::*;
    use crate::testing::{HOUR, NOW, free_market, market, prices, quote, sales};
    use crate::{MarketTerms, compare};

    fn found(asks: &[Cents], windows: &[SalesWindow], first: FeeProfile) -> Option<Bargain> {
        let ids = ["a", "b", "c", "d", "e"];
        let quotes = ids.iter().zip(asks).map(|(id, ask)| quote(id, *ask, None));
        let mut item = prices("AWP | Atheris (Factory New)", quotes.collect());
        item.skinport_sales = windows.to_vec();
        let terms: Vec<MarketTerms> = ids
            .iter()
            .map(|id| match *id {
                "a" => market(id, first.clone()),
                _ => market(id, free_market()),
            })
            .collect();
        bargain(&compare(&item, Vec::new(), &terms, 1, NOW), windows, NOW)
    }

    fn often(week: Cents) -> [SalesWindow; 2] {
        [sales(7, week, 9), sales(30, week, 40)]
    }

    #[test]
    fn a_price_well_below_the_other_markets_is_a_bargain() {
        let asks = [2_746, 3_100, 3_172, 3_300, 3_400];
        let bargain = found(&asks, &often(3_200), free_market()).unwrap();
        assert_eq!(bargain.offer.market_id, "a");
        assert_eq!((bargain.reference_cents, bargain.week_sales), (3_172, 9));
        assert_eq!(bargain.resale_cents, Some(3_200));
        assert!(!bargain.check_first);
    }

    #[test]
    fn recent_sales_lower_the_reference() {
        let asks = [2_746, 3_100, 3_172, 3_300, 3_400];
        assert_eq!(
            found(&asks, &often(2_891), free_market())
                .unwrap()
                .reference_cents,
            2_891
        );
        assert_eq!(found(&asks, &often(2_890), free_market()), None);
        let quiet = [sales(7, 1_000, 4), sales(30, 3_000, 40)];
        assert_eq!(
            found(&asks, &quiet, free_market()).unwrap().reference_cents,
            3_172
        );
    }

    #[test]
    fn too_few_markets_or_sales_prove_nothing() {
        let asks = [2_000, 3_100, 3_172];
        assert_eq!(found(&asks, &often(3_200), free_market()), None);
        let asks = [2_000, 3_100, 3_172, 3_300];
        assert!(found(&asks, &often(3_200), free_market()).is_some());
        let rare = [sales(7, 3_200, 9), sales(30, 3_200, 14)];
        assert_eq!(found(&asks, &rare, free_market()), None);
        assert_eq!(found(&asks, &[], free_market()), None);
    }

    #[test]
    fn the_deposit_fee_counts_against_the_discount() {
        let asks = [2_850, 3_000, 3_000, 3_000];
        let fees = |deposit_bps| FeeProfile {
            deposit_bps,
            ..free_market()
        };
        assert!(found(&asks, &often(3_000), fees(0)).is_some());
        assert_eq!(found(&asks, &often(3_000), fees(10)), None);
    }

    #[test]
    fn a_price_far_too_low_has_to_be_checked_first() {
        let asks = [1_500, 3_100, 3_172, 3_300, 3_400];
        let bargain = found(&asks, &often(3_200), free_market()).unwrap();
        assert_eq!(bargain.offer.price_cents, 1_500);
        assert!(bargain.check_first);
    }

    #[test]
    fn an_order_below_the_minimum_of_the_site_is_no_bargain() {
        let asks = [2_746, 3_100, 3_172, 3_300, 3_400];
        let minimum = |purchase_min_cents| FeeProfile {
            purchase_min_cents,
            ..free_market()
        };
        assert!(found(&asks, &often(3_200), minimum(2_746)).is_some());
        assert_eq!(found(&asks, &often(3_200), minimum(2_747)), None);
    }

    #[test]
    fn an_old_price_is_no_bargain() {
        let asks = [2_746, 3_100, 3_172, 3_300, 3_400];
        let ids = ["a", "b", "c", "d", "e"];
        let quotes = ids.iter().zip(asks).map(|(id, ask)| quote(id, ask, None));
        let item = prices("AWP | Atheris (Factory New)", quotes.collect());
        let terms = ids.map(|id| market(id, free_market()));
        let mut comparison = compare(&item, Vec::new(), &terms, 1, NOW);
        let windows = often(3_200);
        assert!(bargain(&comparison, &windows, NOW).is_some());
        for offer in &mut comparison.buy {
            if offer.market_id == "a" {
                offer.fetched_at = NOW - HOUR - 1;
            }
        }
        assert_eq!(bargain(&comparison, &windows, NOW), None);
    }
}
