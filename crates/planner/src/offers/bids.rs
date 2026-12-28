use skinwatch_core::types::BidTip;

use super::*;
use crate::compare;

const SMALLEST_SAVING: Cents = 50;
const SMALLEST_SAVING_PERCENT: Cents = 3;
const LOWEST_BID_PERCENT: Cents = 60;
const HIGHEST_BID_PERCENT: Cents = 110;
const ONE_CENT_STEPS: [&str; 2] = ["dmarket", "marketcsgo"];

struct OwnBid {
    cents: Cents,
    usd_cents: Option<Cents>,
}

fn usd_step(bid: Cents) -> Cents {
    match bid {
        ..500 => 1,
        500..1_000 => 5,
        1_000..10_000 => 10,
        10_000..50_000 => 100,
        50_000..100_000 => 500,
        _ => 1_000,
    }
}

fn outbid(market_id: &str, highest: Cents, usd_per_eur: Option<f64>) -> Option<OwnBid> {
    if market_id == "csfloat" {
        let rate = usd_per_eur?;
        let usd = (highest as f64 * rate).round() as Cents;
        let own = usd + usd_step(usd);
        return Some(OwnBid {
            cents: (own as f64 / rate).ceil() as Cents,
            usd_cents: Some(own),
        });
    }
    ONE_CENT_STEPS.contains(&market_id).then_some(OwnBid {
        cents: highest + 1,
        usd_cents: None,
    })
}

pub fn bid_tip(
    prices: &ItemPrices,
    markets: &[MarketTerms],
    usd_per_eur: Option<f64>,
    has_balance: bool,
    limit: Option<Cents>,
    now: UnixMs,
) -> Option<BidTip> {
    if is_plain_doppler(&prices.item.name) {
        return None;
    }
    let comparison = compare(prices, Vec::new(), markets, 1, now);
    let cheapest = comparison.best_buy?.total_cents;
    let pricing = Pricing::new(prices, markets, 1, now);
    let reference = pricing.reference.price?;
    let tips = pricing.quotes.iter().filter_map(|(market, priced)| {
        let is_open = market.can_buy && !market.trade_value && !priced.any_phase;
        let highest = bid_of(priced).filter(|_| is_open && !is_stale(priced, now))?;
        let ask = ask_of(priced);
        let own = outbid(&market.id, highest, usd_per_eur)?;
        let is_sensible = own.cents * 100 >= reference * LOWEST_BID_PERCENT
            && own.cents * 100 <= reference * HIGHEST_BID_PERCENT
            && ask.is_none_or(|ask| own.cents < ask);
        let (cost_cents, buy_now_cents) = if has_balance {
            let here = ask.filter(|ask| !pricing.reference.makes_outlier(*ask));
            (own.cents, here.map_or(cheapest, |ask| ask.min(cheapest)))
        } else {
            (purchase_total(own.cents, 1, &market.fees), cheapest)
        };
        let saving = buy_now_cents - cost_cents;
        let is_worth_it = saving >= SMALLEST_SAVING
            && saving * 100 >= buy_now_cents * SMALLEST_SAVING_PERCENT
            && limit.is_none_or(|limit| cost_cents <= limit);
        (is_sensible && is_worth_it).then(|| BidTip {
            market_id: market.id.clone(),
            market_name: market.name.clone(),
            url: priced.url.clone(),
            bid_cents: own.cents,
            step_known: own.usd_cents.is_some(),
            bid_usd_cents: own.usd_cents,
            cost_cents,
            buy_now_cents,
            fetched_at: priced.quote.fetched_at,
        })
    });
    tips.max_by_key(|tip| tip.buy_now_cents - tip.cost_cents)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{HOUR, NOW, free_market, market, prices, quote};

    const RATE: Option<f64> = Some(1.0);

    fn card_fee() -> FeeProfile {
        FeeProfile {
            deposit_bps: 280,
            ..free_market()
        }
    }

    fn markets() -> [MarketTerms; 3] {
        [
            market("csfloat", card_fee()),
            market("dmarket", free_market()),
            market("other", free_market()),
        ]
    }

    fn tip_up_to(
        limit: Option<Cents>,
        quotes: Vec<PricedQuote>,
        has_balance: bool,
    ) -> Option<BidTip> {
        let item = prices("AWP | Asiimov (Field-Tested)", quotes);
        bid_tip(&item, &markets(), RATE, has_balance, limit, NOW)
    }

    fn tip(quotes: Vec<PricedQuote>, has_balance: bool) -> Option<BidTip> {
        tip_up_to(None, quotes, has_balance)
    }

    #[test]
    fn steps_change_exactly_at_their_limits() {
        for (bid, step) in [
            (499, 1),
            (500, 5),
            (999, 5),
            (1_000, 10),
            (9_999, 10),
            (10_000, 100),
            (49_999, 100),
            (50_000, 500),
            (99_999, 500),
            (100_000, 1_000),
        ] {
            assert_eq!(usd_step(bid), step, "{bid}");
        }
    }

    #[test]
    fn the_own_bid_is_counted_in_dollars_and_never_rounded_down() {
        let own = outbid("csfloat", 8_425, Some(1.0695)).unwrap();
        assert_eq!(own.usd_cents, Some(9_021));
        assert_eq!(own.cents, 8_435);
        assert!(outbid("csfloat", 8_425, None).is_none());
        assert_eq!(outbid("dmarket", 8_425, None).unwrap().cents, 8_426);
        assert!(outbid("steam", 8_425, RATE).is_none());
    }

    #[test]
    fn a_bid_saves_money_and_balance_saves_the_deposit_fee() {
        let quotes = || {
            vec![
                quote("csfloat", 9_400, Some((9_010, 1))),
                quote("other", 9_500, None),
            ]
        };
        assert_eq!(tip(quotes(), false), None);
        let tip = tip(quotes(), true).unwrap();
        assert_eq!(tip.market_id, "csfloat");
        assert_eq!((tip.bid_usd_cents, tip.step_known), (Some(9_020), true));
        assert_eq!((tip.cost_cents, tip.buy_now_cents), (9_020, 9_400));
    }

    #[test]
    fn the_market_with_the_biggest_saving_wins() {
        let tip = tip(
            vec![
                quote("csfloat", 12_000, Some((9_000, 1))),
                quote("dmarket", 11_000, Some((9_500, 1))),
                quote("other", 10_500, None),
            ],
            false,
        )
        .unwrap();
        assert_eq!((tip.market_id.as_str(), tip.cost_cents), ("csfloat", 9_263));
        assert_eq!(tip.buy_now_cents, 10_500);
    }

    #[test]
    fn a_bid_stays_within_the_wished_price() {
        let quotes = || {
            vec![
                quote("csfloat", 12_000, Some((9_000, 1))),
                quote("other", 10_500, None),
            ]
        };
        assert_eq!(tip_up_to(Some(9_262), quotes(), false), None);
        assert_eq!(
            tip_up_to(Some(9_263), quotes(), false),
            tip(quotes(), false)
        );
        assert!(tip_up_to(Some(9_262), quotes(), true).is_some());
    }

    #[test]
    fn no_tip_when_the_bid_reaches_the_ask_or_saves_too_little() {
        for (ask, bid, elsewhere) in [
            (9_011, 9_010, 12_000),
            (9_400, 9_310, 9_500),
            (120, 80, 121),
            (10_000, 4_000, 10_100),
        ] {
            let quotes = vec![
                quote("dmarket", ask, Some((bid, 1))),
                quote("other", elsewhere, None),
                quote("csfloat", elsewhere, None),
            ];
            assert_eq!(tip(quotes, false), None, "{ask} {bid}");
        }
    }

    #[test]
    fn stale_bids_phases_and_trade_values_are_ignored() {
        let mut stale = quote("dmarket", 10_000, Some((8_000, 1)));
        stale.quote.fetched_at = NOW - 2 * HOUR;
        assert_eq!(tip(vec![stale, quote("other", 10_000, None)], false), None);
        let mut any_phase = quote("dmarket", 10_000, Some((8_000, 1)));
        any_phase.any_phase = true;
        assert_eq!(
            tip(vec![any_phase, quote("other", 10_000, None)], false),
            None
        );
        let fine = vec![
            quote("dmarket", 10_000, Some((8_000, 1))),
            quote("other", 10_000, None),
        ];
        let doppler = prices("★ Karambit | Doppler (Factory New)", fine.clone());
        assert_eq!(bid_tip(&doppler, &markets(), RATE, false, None, NOW), None);
        let mut terms = markets();
        terms[1].trade_value = true;
        let item = prices("AK", fine.clone());
        assert_eq!(bid_tip(&item, &terms, RATE, false, None, NOW), None);
        assert!(bid_tip(&item, &markets(), RATE, false, None, NOW).is_some());
    }
}
