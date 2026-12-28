use skinwatch_core::types::{Cents, Comparison, Offer, SaleAdvice, SaleSignal, SalesWindow, Side};

use crate::offers::{trustworthy_offers, window};

const ENOUGH_WEEK_SALES: u32 = 5;
const ENOUGH_MONTH_SALES: u32 = 15;
const CHEAPEST_IN_TREND: Cents = 500;
const BIG_MOVE_BPS: i32 = 500;
const SELL_NOW_PERCENT: Cents = 97;

struct Medians {
    week: Cents,
    month: Cents,
}

impl Medians {
    fn of(sales: &[SalesWindow]) -> Option<Self> {
        let known = |days, enough| {
            window(sales, days)
                .filter(|window| window.volume >= enough)?
                .median_cents
                .filter(|cents| *cents > 0)
        };
        Some(Self {
            week: known(7, ENOUGH_WEEK_SALES)?,
            month: known(30, ENOUGH_MONTH_SALES)?,
        })
    }

    fn trend_bps(&self) -> i32 {
        let bps = (i128::from(self.week) - i128::from(self.month)) * 10_000;
        i32::try_from(bps / i128::from(self.month)).unwrap_or(i32::MAX)
    }
}

pub fn market_trend_bps<'a>(sales: impl IntoIterator<Item = &'a [SalesWindow]>) -> Option<i32> {
    let mut trends: Vec<i32> = sales
        .into_iter()
        .filter_map(Medians::of)
        .filter(|medians| medians.month >= CHEAPEST_IN_TREND)
        .map(|medians| medians.trend_bps())
        .collect();
    let middle = trends.len() / 2;
    (!trends.is_empty()).then(|| *trends.select_nth_unstable(middle).1)
}

pub fn sale_signal(
    comparison: &Comparison,
    sales: &[SalesWindow],
    market_trend_bps: Option<i32>,
) -> SaleSignal {
    let offers = trustworthy_offers(Side::Sell, comparison, 1);
    let best = |instant: bool| {
        let offers = offers.iter().filter(|offer| offer.instant == instant);
        offers.map(|offer: &&Offer| offer.total_cents).max()
    };
    let (list_cents, instant_cents) = (best(false), best(true));
    let medians = Medians::of(sales);
    let trend_bps = medians.as_ref().map(Medians::trend_bps);
    let waiting_is_pointless = list_cents
        .zip(instant_cents)
        .is_some_and(|(list, instant)| instant * 100 >= list * SELL_NOW_PERCENT);
    SaleSignal {
        advice: match trend_bps {
            None => SaleAdvice::TooFewSales,
            Some(_) if waiting_is_pointless => SaleAdvice::SellNow,
            Some(BIG_MOVE_BPS..) => SaleAdvice::PriceHigh,
            Some(trend) if trend <= -BIG_MOVE_BPS => SaleAdvice::PriceLow,
            Some(_) => SaleAdvice::Normal,
        },
        trend_bps,
        market_trend_bps,
        week_median_cents: medians.as_ref().map(|medians| medians.week),
        month_median_cents: medians.map(|medians| medians.month),
        month_sales: window(sales, 30).map_or(0, |month| month.volume),
        list_cents,
        instant_cents,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compare;
    use crate::testing::{NOW, free_market, market, prices, quote, sales};

    fn signal(ask: Cents, bid: Option<Cents>, windows: &[SalesWindow]) -> SaleSignal {
        let mut item = prices("AK", vec![quote("a", ask, bid.map(|bid| (bid, 5)))]);
        item.skinport_sales = windows.to_vec();
        let markets = [market("a", free_market())];
        let comparison = compare(&item, Vec::new(), &markets, 1, NOW);
        sale_signal(&comparison, windows, Some(120))
    }

    fn windows(week: Cents, month: Cents) -> Vec<SalesWindow> {
        vec![sales(7, week, 5), sales(30, month, 15)]
    }

    #[test]
    fn every_rule_applies_once() {
        for (ask, bid, windows, advice) in [
            (1_000, None, windows(1_000, 1_000), SaleAdvice::Normal),
            (1_100, None, windows(1_050, 1_000), SaleAdvice::PriceHigh),
            (1_100, None, windows(1_049, 1_000), SaleAdvice::Normal),
            (1_000, None, windows(950, 1_000), SaleAdvice::PriceLow),
            (1_000, None, windows(951, 1_000), SaleAdvice::Normal),
        ] {
            assert_eq!(signal(ask, bid, &windows).advice, advice, "{windows:?}");
        }
    }

    #[test]
    fn a_bid_close_to_the_asking_price_beats_the_trend() {
        let high = windows(1_200, 1_000);
        assert_eq!(signal(1_001, Some(970), &high).advice, SaleAdvice::SellNow);
        assert_eq!(
            signal(1_001, Some(969), &high).advice,
            SaleAdvice::PriceHigh
        );
    }

    #[test]
    fn few_sales_never_lead_to_advice() {
        for windows in [
            vec![],
            vec![sales(7, 1_200, 4), sales(30, 1_000, 15)],
            vec![sales(7, 1_200, 5), sales(30, 1_000, 14)],
            vec![sales(7, 1_200, 5), sales(30, 0, 15)],
            vec![sales(7, 1_200, 5)],
        ] {
            let signal = signal(1_001, Some(1_000), &windows);
            assert_eq!(signal.advice, SaleAdvice::TooFewSales, "{windows:?}");
            assert_eq!(signal.trend_bps, None);
            assert_eq!(signal.list_cents, Some(1_000));
        }
        assert_eq!(signal(1_000, None, &[]).month_sales, 0);
    }

    #[test]
    fn the_signal_carries_the_numbers_behind_it() {
        let signal = signal(1_301, Some(900), &windows(1_228, 1_000));
        assert_eq!(signal.trend_bps, Some(2_280));
        assert_eq!(signal.market_trend_bps, Some(120));
        assert_eq!(
            (signal.week_median_cents, signal.month_median_cents),
            (Some(1_228), Some(1_000))
        );
        assert_eq!(
            (signal.list_cents, signal.instant_cents, signal.month_sales),
            (Some(1_228), Some(900), 15)
        );
    }

    #[test]
    fn the_market_trend_is_the_median_of_well_sold_skins_from_five_euros() {
        let all = [
            windows(1_100, 1_000),
            windows(1_000, 1_000),
            windows(1_300, 1_000),
            windows(900, 499),
            vec![sales(7, 9_000, 1), sales(30, 1_000, 40)],
        ];
        let all = all.iter().map(Vec::as_slice);
        assert_eq!(market_trend_bps(all), Some(1_000));
        assert_eq!(market_trend_bps([]), None);
    }
}
