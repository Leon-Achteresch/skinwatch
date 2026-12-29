use skinwatch_core::types::SellTier;

use super::*;
use crate::testing::{HOUR, NOW, free_market, market, prices, quote, sales};

fn ids(offers: &[Offer]) -> Vec<&str> {
    offers
        .iter()
        .map(|offer| offer.market_id.as_str())
        .collect()
}

fn compared(prices: &ItemPrices, markets: &[MarketTerms]) -> Comparison {
    compare(prices, Vec::new(), markets, 1, NOW)
}

fn abc() -> Vec<MarketTerms> {
    ["a", "b", "c"].map(|id| market(id, free_market())).to_vec()
}

#[test]
fn totals_are_what_reaches_the_bank_and_what_a_purchase_costs() {
    let fees = FeeProfile {
        sell_bps: 800,
        sell_tiers: vec![SellTier {
            from_cents: 100_000,
            bps: 600,
        }],
        payout_bps: 200,
        payout_fixed_cents: 50,
        payout_min_cents: 1_000_000,
        deposit_bps: 280,
        deposit_fixed_cents: 30,
        ..free_market()
    };
    let item = prices("AK", vec![quote("a", 10_001, Some((9_000, 4)))]);
    let result = compared(&item, &[market("a", fees)]);
    let sell = &result.sell[0];
    assert_eq!(
        (sell.price_cents, sell.ask_cents, sell.total_cents),
        (10_000, Some(10_001), 8_966)
    );
    assert_eq!(
        (sell.fee_cents, sell.instant, sell.count),
        (1_034, false, Some(10))
    );
    let now = &result.sell_now[0];
    assert_eq!(
        (now.price_cents, now.total_cents, now.instant, now.count),
        (9_000, 8_064, true, Some(4))
    );
    let buy = &result.buy[0];
    assert_eq!(
        (buy.price_cents, buy.total_cents, buy.fee_cents),
        (10_001, 10_312, 311)
    );
}

#[test]
fn the_sale_price_is_capped_by_what_buyers_really_paid() {
    let listed = |windows: Vec<SalesWindow>| {
        let item = ItemPrices {
            skinport_sales: windows,
            ..prices("AK", vec![quote("a", 1_000, None)])
        };
        compared(&item, &abc()).sell[0].price_cents
    };
    assert_eq!(listed(vec![sales(7, 900, 5), sales(30, 800, 50)]), 900);
    assert_eq!(listed(vec![sales(7, 900, 4), sales(30, 800, 5)]), 800);
    assert_eq!(listed(vec![sales(7, 900, 4), sales(30, 800, 4)]), 999);
    assert_eq!(listed(vec![sales(7, 1_500, 9)]), 999);
}

#[test]
fn only_the_market_with_the_sales_history_can_do_without_an_ask() {
    let markets = [
        market("skinport", free_market()),
        market("a", free_market()),
    ];
    let item = ItemPrices {
        skinport_sales: vec![sales(7, 900, 5)],
        ..prices(
            "AK",
            vec![quote("skinport", None, None), quote("a", None, None)],
        )
    };
    let result = compared(&item, &markets);
    assert_eq!(ids(&result.sell), ["skinport"]);
    assert_eq!(
        (result.sell[0].price_cents, result.sell[0].ask_cents),
        (900, None)
    );
    assert!(result.buy.is_empty());
}

#[test]
fn doubtful_offers_come_after_trustworthy_ones() {
    let mut markets = abc();
    markets.push(market("old", free_market()));
    markets.push(market(
        "steam",
        FeeProfile {
            payout_possible: false,
            ..free_market()
        },
    ));
    markets.push(market("cheap", free_market()));
    let mut stale = quote("old", 1_100, None);
    stale.quote.fetched_at = NOW - HOUR - 1;
    let item = prices(
        "AK",
        vec![
            quote("a", 1_000, None),
            quote("steam", 1_300, None),
            quote("cheap", 500, None),
            stale,
            quote("b", 1_050, None),
            quote("c", 990, None),
        ],
    );
    let result = compared(&item, &markets);
    assert_eq!(ids(&result.sell), ["a", "b", "c", "old", "steam", "cheap"]);
    assert_eq!(ids(&result.buy), ["c", "a", "b", "steam", "cheap", "old"]);
    assert!(
        result.sell[4]
            .warnings
            .contains(&PriceWarning::NoPayoutToGermany)
    );
    assert!(
        result
            .buy
            .iter()
            .all(|offer| !offer.warnings.contains(&PriceWarning::NoPayoutToGermany))
    );
}

#[test]
fn outliers_are_measured_against_the_median_or_with_few_prices_against_the_cheapest() {
    let outliers = |asks: &[Cents]| {
        let markets: Vec<_> = (0..asks.len())
            .map(|id| market(&id.to_string(), free_market()))
            .collect();
        let quotes = asks
            .iter()
            .enumerate()
            .map(|(id, ask)| quote(&id.to_string(), *ask, None));
        let mut found: Vec<Cents> = compared(&prices("AK", quotes.collect()), &markets)
            .buy
            .iter()
            .filter(|offer| offer.warnings.contains(&PriceWarning::PriceOutlier))
            .map(|offer| offer.price_cents)
            .collect();
        found.sort_unstable();
        found
    };
    assert_eq!(outliers(&[100, 150]), [0; 0]);
    assert_eq!(outliers(&[100, 151]), [151]);
    assert_eq!(outliers(&[600, 1_000, 1_500]), [0; 0]);
    assert_eq!(outliers(&[599, 1_000, 1_501]), [599, 1_501]);
    assert_eq!(outliers(&[540, 800, 1_000, 1_350]), [0; 0]);
    assert_eq!(outliers(&[539, 800, 1_000, 1_351]), [539, 1_351]);
}

#[test]
fn a_buy_order_is_only_suspicious_when_it_is_too_high() {
    let item = prices(
        "AK",
        vec![
            quote("a", 1_000, Some((100, 5))),
            quote("b", 1_000, Some((1_600, 5))),
            quote("c", 1_000, Some((900, 5))),
        ],
    );
    let result = compared(&item, &abc());
    assert_eq!(ids(&result.sell_now), ["c", "a", "b"]);
    assert!(
        !result.sell_now[1]
            .warnings
            .contains(&PriceWarning::PriceOutlier)
    );
}

#[test]
fn trade_values_are_marked_ranked_last_and_no_reference() {
    let mut markets = abc();
    markets[2].trade_value = true;
    let item = prices(
        "AK",
        vec![
            quote("a", 1_000, None),
            quote("b", 1_400, None),
            quote("c", 900, None),
        ],
    );
    let result = compared(&item, &markets);
    assert_eq!(result.sell[0].price_cents, 1_000);
    assert_eq!(ids(&result.buy), ["a", "b", "c"]);
    assert_eq!(result.buy[2].warnings, [PriceWarning::TradeValue]);
    assert!(result.buy[1].warnings.is_empty());
}

#[test]
fn warnings_say_what_is_uncertain() {
    let unconfirmed = FeeProfile {
        confidence: Confidence::ThirdParty,
        ..free_market()
    };
    let own_fees = FeeProfile {
        confidence: Confidence::User,
        ..free_market()
    };
    let mut few = quote("b", 1_000, None);
    few.quote.ask_count = Some(2);
    let mut unknown_count = quote("a", 1_000, None);
    unknown_count.quote.ask_count = None;
    let markets = [market("a", own_fees), market("b", unconfirmed)];
    let mut item = prices(
        "★ Karambit | Doppler (Factory New)",
        vec![unknown_count, few],
    );
    item.skinport_sales = vec![sales(30, 1_000, 4)];
    let result = compared(&item, &markets);
    assert_eq!(
        result.sell[0].warnings,
        [
            PriceWarning::AskingPriceOnly,
            PriceWarning::RarelySold,
            PriceWarning::AnyPhase
        ]
    );
    assert_eq!(
        result.buy[1].warnings,
        [
            PriceWarning::FeesUnconfirmed,
            PriceWarning::LowSupply,
            PriceWarning::AnyPhase
        ]
    );
    item.item.name = "★ Karambit | Doppler Ruby (Factory New)".into();
    item.skinport_sales = vec![sales(7, 1_000, 5), sales(30, 1_000, 5)];
    assert!(compared(&item, &markets).sell[0].warnings.is_empty());
}

#[test]
fn a_market_only_shows_the_sides_it_supports() {
    let mut markets = abc();
    markets[0].can_sell = false;
    markets[1].can_buy = false;
    let quotes = ["a", "b", "unknown"].map(|id| quote(id, 1_000, Some((900, 1))));
    let result = compared(&prices("AK", quotes.to_vec()), &markets);
    assert_eq!(ids(&result.sell), ["b"]);
    assert_eq!(ids(&result.sell_now), ["b"]);
    assert_eq!(ids(&result.buy), ["a"]);
}

#[test]
fn unusable_prices_are_ignored() {
    let mut sold_out = quote("c", 1_000, None);
    sold_out.quote.ask_count = Some(0);
    let quotes = vec![
        quote("a", 0, Some((-5, 3))),
        quote("b", Cents::MAX, Some((0, 3))),
        sold_out,
    ];
    let result = compared(&prices("AK", quotes), &abc());
    assert!(result.sell.is_empty() && result.sell_now.is_empty() && result.buy.is_empty());
}

const PHASE: &str = "★ M9 Bayonet | Doppler Phase 2 (Factory New)";
const RUBY: &str = "★ M9 Bayonet | Doppler Ruby (Factory New)";

fn any_phase(quote: PricedQuote) -> PricedQuote {
    PricedQuote {
        any_phase: true,
        ..quote
    }
}

fn seen<'a>(offers: &'a [Offer], market_id: &str) -> (Cents, &'a [PriceWarning]) {
    let offer = offers.iter().find(|offer| offer.market_id == market_id);
    let offer = offer.unwrap();
    (offer.price_cents, &offer.warnings)
}

#[test]
fn a_ruby_is_measured_only_by_ruby_prices() {
    let markets = ["a", "b", "c", "plain", "bids"].map(|id| market(id, free_market()));
    let item = prices(
        RUBY,
        vec![
            quote("a", 709_604, None),
            quote("b", 712_075, None),
            quote("c", 726_474, None),
            any_phase(quote("plain", 72_962, None)),
            any_phase(quote("bids", 78_647, Some((76_018, 37)))),
        ],
    );
    let result = compared(&item, &markets);
    let phase_unknown = [PriceWarning::PriceOutlier, PriceWarning::AnyPhase];
    assert_eq!(seen(&result.sell, "c").0, 709_604);
    assert_eq!(seen(&result.sell_now, "bids"), (76_018, &phase_unknown[..]));
    assert_eq!(seen(&result.buy, "plain"), (72_962, &phase_unknown[..]));
    for id in ["a", "b", "c"] {
        assert_eq!(seen(&result.buy, id).1, []);
    }
    assert_eq!(best_offer(Side::Buy, &result, 1).unwrap().market_id, "a");
    assert_eq!(best_offer(Side::Sell, &result, 1).unwrap().market_id, "b");
    let only_plain = prices(RUBY, item.quotes[3..].to_vec());
    let result = compared(&only_plain, &markets);
    assert_eq!((result.sell.len(), result.buy.len()), (2, 2));
    assert!(best_offer(Side::Sell, &result, 1).is_none());
    assert!(best_offer(Side::Buy, &result, 1).is_none());
}

#[test]
fn a_bid_for_any_phase_needs_an_exact_reference() {
    let markets = ["a", "b", "c", "bids"].map(|id| market(id, free_market()));
    let is_usable_at = |bid, exact: usize| {
        let mut quotes = asks_at_one_price(100_000, exact);
        quotes.push(any_phase(quote("bids", None, Some((bid, 5)))));
        let result = compared(&prices(PHASE, quotes), &markets);
        assert!(
            result.sell_now[0]
                .warnings
                .contains(&PriceWarning::AnyPhase)
        );
        is_usable(PHASE, &result.sell_now[0])
    };
    assert!(is_usable_at(60_000, 3));
    assert!(!is_usable_at(59_999, 3));
    assert!(!is_usable_at(150_001, 3));
    assert!(!is_usable_at(90_000, 2));
    assert!(!is_usable_at(90_000, 0));
}

fn asks_at_one_price(ask: Cents, count: usize) -> Vec<PricedQuote> {
    ["a", "b", "c"][..count]
        .iter()
        .map(|id| quote(id, ask, None))
        .collect()
}

#[test]
fn nobody_pays_more_on_one_site_than_the_item_costs_elsewhere() {
    let item = prices(
        "Souvenir Sawed-Off | Analog Input (Factory New)",
        vec![quote("a", 2_199_594, None), quote("b", 15_854, None)],
    );
    let result = compared(&item, &abc());
    assert_eq!(
        seen(&result.sell, "a"),
        (
            15_854,
            &[PriceWarning::PriceOutlier, PriceWarning::AskingPriceOnly][..]
        )
    );
    assert_eq!(
        seen(&result.sell, "b"),
        (15_853, &[PriceWarning::AskingPriceOnly][..])
    );
    assert_eq!(seen(&result.buy, "a").1, [PriceWarning::PriceOutlier]);
}

#[test]
fn stale_and_too_cheap_asks_do_not_pull_the_sale_price_down() {
    let markets = ["a", "b", "c", "d", "e"].map(|id| market(id, free_market()));
    let mut stale = quote("d", 800, None);
    stale.quote.fetched_at = 0;
    let quotes = vec![
        quote("a", 1_000, None),
        quote("b", 1_100, None),
        quote("c", 1_200, None),
        stale,
        quote("e", 100, None),
    ];
    let result = compared(&prices("AK", quotes), &markets);
    assert_eq!(seen(&result.sell, "c").0, 1_000);
}

#[test]
fn a_bargain_backed_by_a_buy_order_is_believed() {
    let gloves = |bid| {
        let quotes = vec![
            quote("a", 1_566_392, None),
            quote("b", 1_650_000, None),
            quote("c", 1_700_000, None),
            quote("csfloat", 859_093, Some((bid, 88))),
        ];
        let markets = ["a", "b", "c", "csfloat"].map(|id| market(id, free_market()));
        compared(&prices("Gloves", quotes), &markets)
    };
    let result = gloves(743_849);
    assert_eq!(seen(&result.buy, "csfloat").1, []);
    assert_eq!(result.best_buy.as_ref().unwrap().market_id, "csfloat");
    assert_eq!(seen(&result.sell, "a").0, 859_093);
    let result = gloves(515_455);
    assert_eq!(seen(&result.buy, "csfloat").1, [PriceWarning::PriceOutlier]);
    assert_eq!(result.best_buy.as_ref().unwrap().market_id, "a");
    assert_eq!(seen(&result.sell, "b").0, 1_566_392);
    assert_eq!(seen(&gloves(859_094).buy, "csfloat").1.len(), 1);
}

#[test]
fn a_much_higher_or_vague_buy_order_backs_no_bargain() {
    let markets = ["a", "b", "c", "cheap", "bids"].map(|id| market(id, free_market()));
    let is_believed = |bids: PricedQuote| {
        let mut quotes = asks_at_one_price(100_000, 3);
        quotes.extend([quote("cheap", 50_000, None), bids]);
        let result = compared(&prices(PHASE, quotes), &markets);
        seen(&result.buy, "cheap").1.is_empty()
    };
    let bid = |cents| quote("bids", None, Some((cents, 5)));
    let mut stale = bid(40_000);
    stale.quote.fetched_at = 0;
    assert!(is_believed(bid(30_000)));
    assert!(is_believed(bid(55_000)));
    assert!(!is_believed(bid(29_999)));
    assert!(!is_believed(bid(55_001)));
    assert!(!is_believed(any_phase(bid(40_000))));
    assert!(!is_believed(stale));
}

#[test]
fn two_similar_cheap_asks_back_each_other() {
    let markets = ["a", "b", "c", "d", "e"].map(|id| market(id, free_market()));
    let cheapest_buy = |second| {
        let mut quotes = asks_at_one_price(230_000, 3);
        quotes.extend([quote("d", 90_000, None), quote("e", second, None)]);
        let result = compared(&prices(PHASE, quotes), &markets);
        result.best_buy.unwrap().price_cents
    };
    assert_eq!(cheapest_buy(120_000), 90_000);
    assert_eq!(cheapest_buy(120_001), 230_000);
}

#[test]
fn sales_far_above_a_believable_ask_are_outdated() {
    let sold_for = |median| {
        let item = ItemPrices {
            skinport_sales: vec![sales(7, median, 9)],
            ..prices(
                "Bayonet",
                vec![
                    quote("a", 19_862, Some((18_458, 5))),
                    quote("b", 122_184, None),
                ],
            )
        };
        let result = compared(&item, &abc());
        seen(&result.sell, "b").0
    };
    assert_eq!(sold_for(29_793), 29_793);
    assert_eq!(sold_for(29_794), 19_862);
    assert_eq!(sold_for(140_000), 19_862);
}

#[test]
fn sales_far_below_every_ask_are_outdated() {
    let markets = ["skinport", "dmarket", "a"].map(|id| market(id, free_market()));
    let eastern_enigma = |median, days| ItemPrices {
        skinport_sales: vec![sales(days, median, 13)],
        ..prices(
            "Desert Eagle | Eastern Enigma (Factory New)",
            vec![
                quote("a", 20_944, None),
                quote("skinport", None, None),
                quote("dmarket", None, Some((19_898, 5))),
            ],
        )
    };
    let result = compared(&eastern_enigma(5_326, 30), &markets);
    assert_eq!(ids(&result.sell), ["a"]);
    assert_eq!(
        seen(&result.sell, "a"),
        (20_943, &[PriceWarning::AskingPriceOnly][..])
    );
    assert_eq!(result.sell_now[0].price_cents, 19_898);
    for days in [7, 30] {
        let result = compared(&eastern_enigma(16_756, days), &markets);
        assert_eq!(seen(&result.sell, "a").0, 16_756);
        let result = compared(&eastern_enigma(16_755, days), &markets);
        assert_eq!(seen(&result.sell, "a").0, 20_943);
    }
}

#[test]
fn a_listing_is_worth_at_least_the_buy_order_on_the_same_site() {
    let sold = |bid, count, quantity| {
        let item = ItemPrices {
            skinport_sales: vec![sales(7, 900, 9)],
            ..prices("AK", vec![quote("a", 1_000, Some((bid, count)))])
        };
        compare(&item, Vec::new(), &abc(), quantity, NOW).sell[0].price_cents
    };
    assert_eq!(sold(950, 1, 1), 950);
    assert_eq!(sold(850, 1, 1), 900);
    assert_eq!(sold(1_501, 1, 1), 900);
    assert_eq!(sold(950, 2, 3), 900);
}

#[test]
fn old_asks_only_count_when_there_are_no_fresh_ones() {
    let stale = |id, ask| {
        let mut quote = quote(id, ask, None);
        quote.quote.fetched_at = 0;
        quote
    };
    let item = prices("AK", vec![stale("a", 1_000), quote("b", 1_600, None)]);
    let result = compared(&item, &abc());
    assert_eq!(seen(&result.buy, "b").1, []);
    assert_eq!(seen(&result.sell, "b").0, 1_599);
    assert_eq!(best_offer(Side::Buy, &result, 1).unwrap().market_id, "b");
    let item = prices("AK", vec![stale("a", 1_000), stale("b", 1_600)]);
    let result = compared(&item, &abc());
    assert!(
        seen(&result.buy, "b")
            .1
            .contains(&PriceWarning::PriceOutlier)
    );
    assert_eq!(seen(&result.sell, "b").0, 1_000);
}

#[test]
fn fixed_fees_are_shared_by_all_units() {
    let fees = FeeProfile {
        payout_fixed_cents: 94,
        deposit_fixed_cents: 30,
        ..free_market()
    };
    let markets = [market("a", fees)];
    let item = prices("Case", vec![quote("a", 47, Some((40, 4)))]);
    let totals = |quantity| {
        let result = compare(&item, Vec::new(), &markets, quantity, NOW);
        [&result.sell, &result.sell_now, &result.buy].map(|offers| offers[0].total_cents)
    };
    assert_eq!(totals(1), [0, 0, 77]);
    assert_eq!(totals(100), [45, 16, 50]);
}

#[test]
fn an_instant_sale_can_have_its_own_fee() {
    let fees = FeeProfile {
        sell_bps: 200,
        instant_sell_bps: Some(1_000),
        ..free_market()
    };
    let item = prices("A", vec![quote("a", 1_001, Some((1_000, 5)))]);
    let result = compared(&item, &[market("a", fees)]);
    assert_eq!(result.sell[0].total_cents, 980);
    assert_eq!(result.sell_now[0].total_cents, 900);
    let item = ItemPrices {
        skinport_sales: vec![sales(7, 900, 9)],
        ..item
    };
    let result = compared(
        &item,
        &[market(
            "a",
            FeeProfile {
                instant_sell_bps: Some(1_000),
                ..free_market()
            },
        )],
    );
    assert_eq!(result.sell[0].price_cents, 900);
}

#[test]
fn a_buy_order_above_the_own_ask_is_not_believed() {
    let markets = [market("a", free_market())];
    let sell_now = |bid| {
        let item = prices("A", vec![quote("a", 1_000, Some((bid, 5)))]);
        compared(&item, &markets)
    };
    assert_eq!(seen(&sell_now(1_000).sell_now, "a").1, []);
    let crossed = sell_now(1_001);
    let doubtful = seen(&crossed.sell_now, "a");
    assert!(doubtful.1.contains(&PriceWarning::PriceOutlier));
    assert_eq!(seen(&crossed.sell, "a").0, 999);
}

#[test]
fn amounts_below_the_minimum_of_a_site_are_marked_and_come_last() {
    let skinport = FeeProfile {
        sell_bps: 800,
        purchase_min_cents: 500,
        payout_min_cents: 1_000,
        ..free_market()
    };
    let markets = [market("a", skinport), market("b", free_market())];
    let case = |price| {
        prices(
            "Case",
            vec![quote("a", price, None), quote("b", price + 1, None)],
        )
    };
    let result = compared(&case(40), &markets);
    assert_eq!(seen(&result.buy, "a").1, [PriceWarning::BelowMinimum]);
    assert!(
        seen(&result.sell, "a")
            .1
            .contains(&PriceWarning::BelowMinimum)
    );
    assert_eq!(
        (ids(&result.buy), ids(&result.sell)),
        (vec!["b", "a"], vec!["b", "a"])
    );
    assert_eq!(best_offer(Side::Buy, &result, 1).unwrap().market_id, "b");
    let enough = compare(&case(50), Vec::new(), &markets, 10, NOW);
    assert_eq!(best_offer(Side::Buy, &enough, 1).unwrap().market_id, "a");
    let markets = [market(
        "a",
        FeeProfile {
            payout_possible: false,
            payout_min_cents: 1_000,
            ..free_market()
        },
    )];
    let result = compared(&case(40), &markets);
    assert!(
        !result.sell[0]
            .warnings
            .contains(&PriceWarning::BelowMinimum)
    );
    assert!(best_offer(Side::Sell, &result, 1).is_none());
}

#[test]
fn a_buy_order_for_all_units_can_be_the_best_sale() {
    let instant_fee = FeeProfile {
        instant_sell_bps: Some(1_000),
        ..free_market()
    };
    let markets = [market("a", free_market()), market("bids", instant_fee)];
    let best = |bid, units, quantity| {
        let item = prices(
            "AK",
            vec![
                quote("a", 1_000, None),
                quote("bids", None, Some((bid, units))),
            ],
        );
        let result = compare(&item, Vec::new(), &markets, quantity, NOW);
        let offer = best_offer(Side::Sell, &result, quantity).unwrap();
        (offer.market_id.clone(), offer.instant, offer.total_cents)
    };
    assert_eq!(best(1_200, 3, 3), ("bids".into(), true, 1_080));
    assert_eq!(best(1_200, 2, 3), ("a".into(), false, 999));
    assert_eq!(best(1_100, 3, 3), ("a".into(), false, 999));
    assert_eq!(best(9_000, 3, 3), ("a".into(), false, 999));
}

#[test]
fn the_comparison_names_the_offer_that_goals_and_alerts_use() {
    let item = prices(
        "★ Karambit | Doppler (Factory New)",
        vec![
            quote("a", 1_000, Some((990, 5))),
            quote("b", 1_010, None),
            quote("c", 1_020, None),
        ],
    );
    let result = compared(&item, &abc());
    assert_eq!(result.best_sell.unwrap().total_cents, 1_000);
    assert_eq!(result.best_buy.unwrap().market_id, "a");
    let empty = compared(&prices("A", Vec::new()), &abc());
    assert_eq!((empty.best_sell, empty.best_buy), (None, None));
}

#[test]
fn bids_from_a_daily_file_say_so_and_never_lift_the_listing_price() {
    let markets = [
        MarketTerms {
            day_old_bids: true,
            ..market("daily", free_market())
        },
        market("live", free_market()),
    ];
    let quotes = vec![
        quote("daily", 1_000, Some((1_000, 5))),
        quote("live", 1_000, Some((1_000, 5))),
    ];
    let result = compare(&prices("Skin", quotes), Vec::new(), &markets, 1, NOW);
    let bid_of = |offers: &[Offer], id: &str| -> (Cents, bool) {
        let offer = offers.iter().find(|offer| offer.market_id == id).unwrap();
        let is_old = offer.warnings.contains(&PriceWarning::DayOldBid);
        (offer.price_cents, is_old)
    };
    assert_eq!(bid_of(&result.sell_now, "daily"), (1_000, true));
    assert_eq!(bid_of(&result.sell_now, "live"), (1_000, false));
    assert_eq!(bid_of(&result.sell, "daily"), (999, false));
    assert_eq!(bid_of(&result.sell, "live"), (1_000, false));

    let quotes = vec![quote("daily", 1_000, Some((1_000, 5)))];
    let result = compare(&prices("Skin", quotes), Vec::new(), &markets, 1, NOW);
    assert_eq!(bid_of(&result.sell_now, "daily"), (1_000, true));
    let best = result.best_sell.as_ref().unwrap();
    assert_eq!((best.total_cents, best.instant), (999, false));
    assert_eq!(instant_sale(&result, 1), Some(999));
}

#[test]
fn a_patient_sale_takes_the_highest_believable_ask_after_fees() {
    let expensive = FeeProfile {
        sell_bps: 2_000,
        ..free_market()
    };
    let mut markets = abc();
    markets.extend([market("outlier", free_market()), market("fees", expensive)]);
    let quotes = vec![
        quote("a", 1_000, None),
        quote("b", 1_100, None),
        quote("c", 1_200, None),
        quote("outlier", 9_000, None),
        quote("fees", 1_300, None),
    ];
    let result = compared(&prices("AK", quotes), &markets);
    assert_eq!(result.best_sell.as_ref().unwrap().total_cents, 1_000);
    let (offer, total) = patient_sale(&result, &markets, 1).unwrap();
    assert_eq!((offer.market_id.as_str(), total), ("c", 1_199));

    let alone = compared(&prices("AK", vec![quote("a", 1_000, None)]), &markets);
    assert_eq!(patient_sale(&alone, &markets, 1), None);
}

#[test]
fn trustworthy_offers_start_with_the_best_and_leave_doubtful_ones_out() {
    let deposit = FeeProfile {
        purchase_min_cents: 100_000,
        ..free_market()
    };
    let mut markets = abc();
    markets.extend([
        market("outlier", free_market()),
        market("old", free_market()),
        market("minimum", deposit),
        MarketTerms {
            trade_value: true,
            ..market("trade", free_market())
        },
    ]);
    let mut old = quote("old", 900, None);
    old.quote.fetched_at = NOW - 2 * HOUR;
    let quotes = vec![
        quote("a", 1_000, None),
        quote("b", 1_100, Some((950, 5))),
        quote("c", 1_200, None),
        quote("outlier", 9_000, None),
        old,
        quote("minimum", 990, None),
        quote("trade", 800, None),
    ];
    let trusted = |side, result: &Comparison| -> Vec<(String, Cents)> {
        trustworthy_offers(side, result, 1)
            .into_iter()
            .map(|offer| (offer.market_id.clone(), offer.total_cents))
            .collect()
    };
    let result = compared(&prices("AK", quotes.clone()), &markets);
    let buy = trusted(Side::Buy, &result);
    assert_eq!(
        buy,
        [
            ("a".into(), 1_000),
            ("b".into(), 1_100),
            ("c".into(), 1_200)
        ]
    );
    assert_eq!(result.best_buy.as_ref().unwrap().total_cents, buy[0].1);
    let sell = trusted(Side::Sell, &result);
    let totals = || sell.iter().map(|(_, total)| *total);
    assert_eq!(
        result.best_sell.as_ref().unwrap().total_cents,
        totals().max().unwrap()
    );
    assert_eq!(totals().min(), Some(950));

    let below = compared(&prices("AK", quotes[5..].to_vec()), &markets);
    assert_eq!(trusted(Side::Buy, &below), [("minimum".into(), 990)]);
    assert_eq!(below.best_buy, None);
    let doubtful = compared(&prices("AK", quotes[6..].to_vec()), &markets);
    assert!(trusted(Side::Buy, &doubtful).is_empty());
}
