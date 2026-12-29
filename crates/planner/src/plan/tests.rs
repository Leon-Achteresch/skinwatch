use proptest::prelude::*;
use proptest::sample::select;
use skinwatch_core::types::{Confidence, FeeProfile};

use super::*;
use crate::testing::{HOUR, NOW, free_market, market, prices, quote, sales};
use crate::{ItemPrices, PricedQuote};

const ANY: PlanOptions = PlanOptions {
    max_markets: None,
    instant_only: false,
    confirmed_fees_only: false,
    only_registered: false,
};

fn entry(id: i64, side: Side, quotes: Vec<PricedQuote>) -> PlanEntry {
    PlanEntry {
        id,
        side,
        quantity: 1,
        target_cents: None,
        prices: prices(&format!("Item {id}"), quotes),
    }
}

fn asks(offers: &[(&str, Cents)]) -> Vec<PricedQuote> {
    offers
        .iter()
        .map(|(id, ask)| quote(id, *ask, None))
        .collect()
}

fn steps(plan: &Plan) -> Vec<(i64, &str, u32)> {
    plan.steps
        .iter()
        .map(|step| (step.entry_id, step.offer.market_id.as_str(), step.quantity))
        .collect()
}

fn reasons(plan: &Plan) -> Vec<(i64, UnplacedReason)> {
    plan.unplaced
        .iter()
        .map(|entry| (entry.entry_id, entry.reason))
        .collect()
}

fn site_a() -> MarketTerms {
    let fees = FeeProfile {
        sell_bps: 200,
        payout_bps: 200,
        payout_min_cents: 1_000,
        deposit_bps: 280,
        deposit_fixed_cents: 30,
        ..free_market()
    };
    market("a", fees)
}

fn site_b() -> MarketTerms {
    let fees = FeeProfile {
        sell_bps: 500,
        payout_bps: 200,
        payout_min_cents: 500,
        deposit_bps: 300,
        ..free_market()
    };
    market("b", fees)
}

fn steam() -> MarketTerms {
    market(
        "steam",
        FeeProfile {
            sell_bps: 1_305,
            payout_possible: false,
            ..free_market()
        },
    )
}

#[test]
fn selling_and_buying_on_one_site_beats_the_better_single_prices() {
    let entries = [
        entry(1, Side::Sell, asks(&[("a", 10_001), ("b", 10_001)])),
        entry(2, Side::Buy, asks(&[("a", 9_700), ("b", 9_000)])),
    ];
    let result = plan(&entries, &ANY, &[site_a(), site_b()], NOW);
    assert_eq!(steps(&result), [(1, "b", 1), (2, "b", 1)]);
    assert_eq!(
        (
            result.net_cents,
            result.proceeds_cents,
            result.purchases_cents
        ),
        (490, 9_500, 9_000)
    );
    assert_eq!(
        (result.fees_cents, result.upfront_cents, result.stuck_cents),
        (510, 0, 0)
    );
    assert_eq!(result.saved_vs_single_market_cents, Some(0));
    assert!(result.proven_optimal && result.gap_cents == 0 && result.unplaced.is_empty());
    assert_eq!(result.computed_at, NOW);
    assert_eq!(
        result.cash_flows,
        [MarketCashFlow {
            market_id: "b".into(),
            market_name: "B".into(),
            proceeds_cents: 9_500,
            purchases_cents: 9_000,
            deposit_cents: 0,
            payout_cents: 490,
            fees_cents: 510,
        }]
    );
}

#[test]
fn a_sale_on_steam_pays_for_a_purchase_on_steam_and_the_rest_stays_there() {
    let entries = [
        entry(1, Side::Sell, asks(&[("steam", 10_001)])),
        entry(2, Side::Buy, asks(&[("steam", 5_000), ("b", 5_100)])),
    ];
    let result = plan(&entries, &ANY, &[steam(), site_b()], NOW);
    assert_eq!(steps(&result), [(1, "steam", 1), (2, "steam", 1)]);
    assert_eq!(
        (result.net_cents, result.upfront_cents, result.stuck_cents),
        (0, 0, 3_695)
    );
    assert_eq!(result.fees_cents, 1_305);
    assert!(
        result.steps[0]
            .offer
            .warnings
            .contains(&PriceWarning::NoPayoutToGermany)
    );
    assert!(
        !result.steps[1]
            .offer
            .warnings
            .contains(&PriceWarning::NoPayoutToGermany)
    );
}

#[test]
fn a_sale_that_only_leaves_balance_on_steam_is_not_planned() {
    let entries = [entry(1, Side::Sell, asks(&[("steam", 10_000)]))];
    let result = plan(&entries, &ANY, &[steam()], NOW);
    assert!(result.steps.is_empty());
    assert_eq!(reasons(&result), [(1, UnplacedReason::NoOffer)]);
    let with_cash_site = [entry(
        1,
        Side::Sell,
        asks(&[("steam", 10_000), ("b", 7_001)]),
    )];
    let result = plan(&with_cash_site, &ANY, &[steam(), site_b()], NOW);
    assert_eq!(steps(&result), [(1, "b", 1)]);
}

#[test]
fn cheap_items_are_still_sold_when_they_are_the_only_ones() {
    let entries = [entry(1, Side::Sell, asks(&[("a", 51)]))];
    let result = plan(&entries, &ANY, &[market("a", free_market())], NOW);
    assert_eq!((steps(&result), result.net_cents), (vec![(1, "a", 1)], 50));
}

#[test]
fn an_extra_site_must_be_worth_a_euro() {
    let markets = [market("a", free_market()), market("b", free_market())];
    let sites_used = |second_price| {
        let entries = [
            entry(1, Side::Buy, asks(&[("a", 1_000), ("b", 2_000)])),
            entry(2, Side::Buy, asks(&[("a", 1_000), ("b", second_price)])),
        ];
        plan(&entries, &ANY, &markets, NOW).cash_flows.len()
    };
    assert_eq!(sites_used(901), 1);
    assert_eq!(sites_used(899), 2);
}

#[test]
fn targets_are_compared_with_the_total_after_fees() {
    let sell = PlanEntry {
        target_cents: Some(9_310),
        ..entry(1, Side::Sell, asks(&[("b", 10_001)]))
    };
    let buy = PlanEntry {
        target_cents: Some(9_270),
        ..entry(2, Side::Buy, asks(&[("b", 9_000)]))
    };
    let result = plan(&[sell.clone(), buy.clone()], &ANY, &[site_b()], NOW);
    assert_eq!(result.steps.len(), 2);
    assert!(result.steps.iter().all(|step| step.offer.total_cents
        == if step.side == Side::Sell {
            9_310
        } else {
            9_270
        }));
    let sell = PlanEntry {
        target_cents: Some(9_311),
        ..sell
    };
    let buy = PlanEntry {
        target_cents: Some(9_269),
        ..buy
    };
    let result = plan(&[sell, buy], &ANY, &[site_b()], NOW);
    assert!(result.steps.is_empty());
    let reason = UnplacedReason::TargetNotReached;
    assert_eq!(reasons(&result), [(1, reason), (2, reason)]);
    assert_eq!(result.saved_vs_single_market_cents, None);
}

#[test]
fn unplaced_entries_name_the_right_reason() {
    let markets = [market("a", free_market()), market("b", free_market())];
    let mut scarce = quote("a", 1_000, None);
    scarce.quote.ask_count = Some(2);
    let entries = [
        PlanEntry {
            quantity: 3,
            ..entry(1, Side::Buy, vec![scarce])
        },
        entry(2, Side::Buy, asks(&[("b", 1_000)])),
        entry(3, Side::Buy, Vec::new()),
    ];
    let one_site = PlanOptions {
        max_markets: Some(1),
        ..ANY
    };
    let result = plan(&entries, &one_site, &markets, NOW);
    assert_eq!(steps(&result), [(1, "a", 2)]);
    assert_eq!(
        reasons(&result),
        [
            (1, UnplacedReason::NotEnoughSupply),
            (2, UnplacedReason::MarketLimit),
            (3, UnplacedReason::NoOffer)
        ]
    );
    let nowhere = PlanOptions {
        max_markets: Some(0),
        ..ANY
    };
    assert!(plan(&entries, &nowhere, &markets, NOW).steps.is_empty());
}

#[test]
fn instant_sales_use_buy_orders_up_to_their_count() {
    let sell = |bid_count| PlanEntry {
        quantity: 3,
        ..entry(
            1,
            Side::Sell,
            vec![quote("a", 1_000, Some((950, bid_count)))],
        )
    };
    let markets = [market("a", free_market())];
    let instant = PlanOptions {
        instant_only: true,
        ..ANY
    };
    let result = plan(&[sell(2)], &instant, &markets, NOW);
    assert_eq!(
        (steps(&result), result.net_cents),
        (vec![(1, "a", 2)], 1_900)
    );
    assert!(result.steps[0].offer.instant);
    assert_eq!(reasons(&result), [(1, UnplacedReason::NotEnoughSupply)]);
    let capped = PlanEntry {
        prices: ItemPrices {
            skinport_sales: vec![sales(7, 900, 9)],
            ..sell(2).prices
        },
        ..sell(2)
    };
    let result = plan(&[capped], &ANY, &markets, NOW);
    let kinds: Vec<_> = result
        .steps
        .iter()
        .map(|step| (step.offer.instant, step.quantity))
        .collect();
    assert_eq!(
        (kinds, result.net_cents),
        (vec![(true, 2), (false, 1)], 2_800)
    );
}

#[test]
fn unconfirmed_fees_old_prices_trade_values_and_suspicious_prices_stay_out() {
    let mut markets: Vec<MarketTerms> = ["a", "b", "c", "d"]
        .map(|id| market(id, free_market()))
        .to_vec();
    markets[0].fees.confidence = Confidence::ThirdParty;
    let buy = |quotes| [entry(1, Side::Buy, quotes)];
    let bought_at = |quotes, options: &PlanOptions, markets: &[MarketTerms]| {
        plan(&buy(quotes), options, markets, NOW)
            .steps
            .first()
            .map(|step| step.offer.price_cents)
    };
    let quotes = asks(&[("a", 900), ("b", 1_000), ("c", 1_100)]);
    let confirmed = PlanOptions {
        confirmed_fees_only: true,
        ..ANY
    };
    assert_eq!(bought_at(quotes.clone(), &ANY, &markets), Some(900));
    assert_eq!(bought_at(quotes.clone(), &confirmed, &markets), Some(1_000));
    let mut old = quotes.clone();
    old[0].quote.fetched_at = NOW - 24 * HOUR - 1;
    assert_eq!(bought_at(old, &ANY, &markets), Some(1_000));
    let too_cheap = asks(&[("a", 500), ("b", 1_000), ("c", 1_100), ("d", 1_000)]);
    assert_eq!(bought_at(too_cheap, &ANY, &markets), Some(1_000));
    markets[0].trade_value = true;
    assert_eq!(bought_at(quotes, &ANY, &markets), Some(1_000));
}

#[test]
fn an_uncapped_fantasy_price_is_not_promised_to_a_seller() {
    let markets = ["a", "b", "c"].map(|id| market(id, free_market()));
    let sell = entry(
        1,
        Side::Sell,
        asks(&[("a", 1_000), ("b", 1_050), ("c", 5_000)]),
    );
    let result = plan(&[sell], &ANY, &markets, NOW);
    assert_eq!(
        (steps(&result), result.net_cents),
        (vec![(1, "b", 1)], 1_000)
    );
}

#[test]
fn the_advantage_is_measured_against_the_best_single_site_for_the_same_entries() {
    let markets = [market("a", free_market()), market("b", free_market())];
    let both = [
        entry(1, Side::Buy, asks(&[("a", 1_000), ("b", 1_500)])),
        entry(2, Side::Buy, asks(&[("a", 1_800), ("b", 1_200)])),
    ];
    let result = plan(&both, &ANY, &markets, NOW);
    assert_eq!(
        (result.net_cents, result.saved_vs_single_market_cents),
        (-2_200, Some(500))
    );
    let apart = [
        entry(1, Side::Buy, asks(&[("a", 1_000)])),
        entry(2, Side::Buy, asks(&[("b", 1_200)])),
    ];
    assert_eq!(
        plan(&apart, &ANY, &markets, NOW).saved_vs_single_market_cents,
        None
    );
}

#[test]
fn nothing_to_do_gives_an_empty_plan() {
    let result = plan(&[], &ANY, &[], NOW);
    assert!(result.steps.is_empty() && result.cash_flows.is_empty() && result.unplaced.is_empty());
    assert!(result.proven_optimal);
    assert_eq!((result.net_cents, result.fees_cents), (0, 0));
    let no_quantity = PlanEntry {
        quantity: 0,
        ..entry(1, Side::Sell, asks(&[("a", 100)]))
    };
    assert!(
        plan(&[no_quantity], &ANY, &[site_a()], NOW)
            .unplaced
            .is_empty()
    );
}

#[test]
fn absurd_amounts_do_not_overflow() {
    let fees = FeeProfile {
        payout_fixed_cents: Cents::MAX,
        deposit_bps: u32::MAX,
        deposit_fixed_cents: Cents::MAX,
        payout_min_cents: Cents::MIN,
        ..free_market()
    };
    let markets = [market("a", fees), market("b", free_market())];
    let entries: Vec<PlanEntry> = (0..40)
        .map(|id| {
            let side = if id % 2 == 0 { Side::Sell } else { Side::Buy };
            let mut quotes = asks(&[("a", 1_000_000_000), ("b", 10_000_000_000)]);
            quotes[0].quote.ask_count = Some(u32::MAX);
            quotes[0].quote.fetched_at = UnixMs::MAX;
            PlanEntry {
                quantity: u32::MAX,
                ..entry(id, side, quotes)
            }
        })
        .collect();
    let result = plan(&entries, &ANY, &markets, NOW);
    assert_eq!(
        result.net_cents,
        result
            .cash_flows
            .iter()
            .map(|flow| flow.payout_cents - flow.deposit_cents)
            .sum::<Cents>()
    );
    assert!(!result.steps.is_empty() && result.gap_cents >= 0);
    let past = plan(&entries, &ANY, &markets, UnixMs::MIN);
    assert_eq!(past.computed_at, UnixMs::MIN);
}

fn any_price() -> impl Strategy<Value = Cents> {
    prop_oneof![1 => Just(1), 8 => 50..20_000i64, 1 => Just(1_000_000_000)]
}

fn any_fees() -> impl Strategy<Value = FeeProfile> {
    (
        (
            select(vec![0, 200, 800, 1_500]),
            select(vec![0, 200, 500]),
            select(vec![0, 35, 100]),
        ),
        (
            select(vec![0, 500, 1_000]),
            select(vec![0, 280, 300]),
            select(vec![0, 30]),
        ),
        prop::bool::weighted(0.8),
        prop::bool::weighted(0.8),
        select(vec![Confidence::Official, Confidence::Unknown]),
        select(vec![None, None, Some(1_000)]),
    )
        .prop_map(
            |(
                (sell, payout, payout_fixed),
                (minimum, deposit, deposit_fixed),
                reusable,
                possible,
                confidence,
                instant_sell_bps,
            )| {
                FeeProfile {
                    sell_bps: sell,
                    payout_bps: payout,
                    payout_fixed_cents: payout_fixed,
                    payout_min_cents: minimum,
                    deposit_bps: deposit,
                    deposit_fixed_cents: deposit_fixed,
                    balance_reusable: reusable,
                    payout_possible: possible,
                    confidence,
                    instant_sell_bps,
                    ..free_market()
                }
            },
        )
}

fn any_quotes(markets: usize) -> impl Strategy<Value = Vec<PricedQuote>> {
    let offer = (
        prop::option::weighted(0.9, any_price()),
        prop::option::of((any_price(), 1u32..3)),
        prop_oneof![9 => Just(0i64), 1 => 0i64..26],
        prop::bool::weighted(0.2),
    );
    prop::collection::vec(offer, markets).prop_map(|offers| {
        let quotes =
            offers
                .into_iter()
                .enumerate()
                .map(|(site, (ask, bid, hours_old, any_phase))| {
                    let mut quote = quote(&site.to_string(), ask, bid);
                    quote.any_phase = any_phase;
                    quote.quote.fetched_at -= hours_old * HOUR;
                    quote
                });
        quotes.collect()
    })
}

fn any_entry(markets: usize) -> impl Strategy<Value = PlanEntry> {
    (
        select(vec![Side::Sell, Side::Buy]),
        prop_oneof![4 => 1u32..=2, 1 => Just(1_000)],
        prop::option::weighted(0.3, any_price()),
        any_quotes(markets),
        prop::option::of((any_price(), 1u32..9)),
    )
        .prop_map(|(side, quantity, target_cents, quotes, sold)| PlanEntry {
            quantity,
            target_cents,
            prices: ItemPrices {
                skinport_sales: sold
                    .map(|(median, volume)| sales(7, median, volume))
                    .into_iter()
                    .collect(),
                ..prices("★ Karambit | Doppler Ruby", quotes)
            },
            ..entry(0, side, Vec::new())
        })
}

fn any_input() -> impl Strategy<Value = (Vec<PlanEntry>, PlanOptions, Vec<MarketTerms>)> {
    (1usize..=4).prop_flat_map(|count| {
        let markets = prop::collection::vec(any_fees(), count).prop_map(|fees| {
            let markets = fees.into_iter().enumerate();
            markets
                .map(|(id, fees)| market(&id.to_string(), fees))
                .collect::<Vec<_>>()
        });
        let entries = prop::collection::vec(any_entry(count), 0..=5).prop_map(|mut entries| {
            for (id, entry) in entries.iter_mut().enumerate() {
                entry.id = id as i64;
            }
            entries
        });
        let options = (
            prop::option::of(1u32..=3),
            any::<bool>(),
            prop::bool::weighted(0.2),
        )
            .prop_map(
                |(max_markets, instant_only, confirmed_fees_only)| PlanOptions {
                    only_registered: false,
                    max_markets,
                    instant_only,
                    confirmed_fees_only,
                },
            );
        (entries, options, markets)
    })
}

fn worth(plan: &Plan) -> Cents {
    plan.net_cents - SITE_PENALTY * plan.cash_flows.len().max(1) as Cents
}

fn bought_units(plan: &Plan) -> u32 {
    plan.steps
        .iter()
        .filter(|step| step.side == Side::Buy)
        .map(|step| step.quantity)
        .sum()
}

#[test]
fn a_ruby_is_never_sold_at_the_plain_price() {
    let markets = ["a", "b", "c", "plain"].map(|id| market(id, free_market()));
    let plain = PricedQuote {
        any_phase: true,
        ..quote("plain", 78_647, Some((72_962, 37)))
    };
    let exact = asks(&[("a", 669_444), ("b", 712_075), ("c", 726_474)]);
    let ruby = |side, quotes| PlanEntry {
        prices: prices("★ M9 Bayonet | Doppler Ruby (Factory New)", quotes),
        ..entry(1, side, Vec::new())
    };
    let all = [exact.clone(), vec![plain.clone()]].concat();
    let sold = plan(&[ruby(Side::Sell, all.clone())], &ANY, &markets, NOW);
    assert_eq!((steps(&sold), sold.net_cents), (vec![(1, "b", 1)], 669_444));
    let bought = plan(&[ruby(Side::Buy, all.clone())], &ANY, &markets, NOW);
    assert_eq!(steps(&bought), [(1, "a", 1)]);
    let instant = PlanOptions {
        instant_only: true,
        ..ANY
    };
    for (quotes, options) in [(all, &instant), (vec![plain.clone()], &ANY)] {
        let result = plan(&[ruby(Side::Sell, quotes)], options, &markets, NOW);
        assert_eq!(reasons(&result), [(1, UnplacedReason::NoOffer)]);
    }
    let mut fair = plain;
    fair.quote.ask_cents = Some(510_000);
    fair.quote.bid_cents = Some(500_000);
    let quotes = [exact, vec![fair]].concat();
    let result = plan(&[ruby(Side::Sell, quotes)], &instant, &markets, NOW);
    assert_eq!(steps(&result), [(1, "plain", 1)]);
}

#[test]
fn a_target_is_not_reached_by_money_that_stays_on_steam() {
    let karambit = PlanEntry {
        target_cents: Some(110_000),
        ..entry(1, Side::Sell, asks(&[("steam", 140_000), ("b", 100_000)]))
    };
    let purchase = entry(2, Side::Buy, asks(&[("steam", 15_000)]));
    let markets = [steam(), site_b()];
    let result = plan(&[karambit.clone(), purchase.clone()], &ANY, &markets, NOW);
    assert_eq!(steps(&result), [(2, "steam", 1)]);
    assert_eq!(reasons(&result), [(1, UnplacedReason::TargetNotReached)]);
    let without_target = PlanEntry {
        target_cents: None,
        prices: prices("Item 1", asks(&[("steam", 140_000)])),
        ..karambit
    };
    let result = plan(&[without_target, purchase], &ANY, &markets, NOW);
    assert_eq!(steps(&result), [(1, "steam", 1), (2, "steam", 1)]);
}

#[test]
fn purchases_below_the_minimum_of_a_site_are_not_planned() {
    let skinport = FeeProfile {
        purchase_min_cents: 500,
        ..free_market()
    };
    let markets = [market("other", free_market()), market("skinport", skinport)];
    let case = |quantity, quotes| {
        let wanted = PlanEntry {
            quantity,
            ..entry(1, Side::Buy, quotes)
        };
        plan(&[wanted], &ANY, &markets, NOW)
    };
    let many = |id, price, count| {
        let mut quote = quote(id, price, None);
        quote.quote.ask_count = Some(count);
        quote
    };
    let two = case(2, vec![many("skinport", 40, 100)]);
    assert_eq!(reasons(&two), [(1, UnplacedReason::NoOffer)]);
    let enough = case(13, vec![many("skinport", 40, 100)]);
    assert_eq!(steps(&enough), [(1, "skinport", 13)]);
    assert!(enough.steps[0].offer.warnings.is_empty() && enough.proven_optimal);
    let split = case(20, vec![many("other", 39, 19), many("skinport", 50, 100)]);
    assert_eq!(steps(&split), [(1, "other", 10), (1, "skinport", 10)]);
    assert!(split.proven_optimal);
}

#[test]
fn the_minimum_order_counts_everything_bought_on_the_site() {
    let skinport = FeeProfile {
        purchase_min_cents: 500,
        balance_reusable: false,
        ..free_market()
    };
    let markets = [market("other", free_market()), market("skinport", skinport)];
    let bought = |skins: i64| {
        let wanted: Vec<PlanEntry> = (1..=skins)
            .map(|id| entry(id, Side::Buy, asks(&[("other", 290), ("skinport", 200)])))
            .collect();
        plan(&wanted, &ANY, &markets, NOW)
    };
    let three = bought(3);
    assert_eq!((three.net_cents, three.proven_optimal), (-600, true));
    assert!(
        three
            .steps
            .iter()
            .all(|step| { step.offer.market_id == "skinport" && step.offer.warnings.is_empty() })
    );
    let two = bought(2);
    assert_eq!((two.net_cents, two.proven_optimal), (-580, true));
    assert!(two.steps.iter().all(|step| step.offer.market_id == "other"));
}

fn dmarket() -> MarketTerms {
    market(
        "dmarket",
        FeeProfile {
            sell_bps: 200,
            instant_sell_bps: Some(1_000),
            payout_fixed_cents: 94,
            payout_min_cents: 470,
            ..free_market()
        },
    )
}

#[test]
fn a_hundred_cases_pay_the_payout_fee_once() {
    let cases = |target_cents| PlanEntry {
        quantity: 100,
        target_cents,
        ..entry(1, Side::Sell, asks(&[("dmarket", 47)]))
    };
    for target in [None, Some(40), Some(44)] {
        let result = plan(&[cases(target)], &ANY, &[dmarket()], NOW);
        assert_eq!(
            (steps(&result), result.net_cents),
            (vec![(1, "dmarket", 100)], 4_406)
        );
        assert_eq!(result.steps[0].offer.total_cents, 44);
    }
    let result = plan(&[cases(Some(45))], &ANY, &[dmarket()], NOW);
    assert_eq!(reasons(&result), [(1, UnplacedReason::TargetNotReached)]);
}

#[test]
fn an_instant_sale_is_never_planned_at_the_listing_fee() {
    let sold = entry(
        1,
        Side::Sell,
        vec![quote("dmarket", 1_935, Some((1_909, 5)))],
    );
    let sold = PlanEntry {
        prices: ItemPrices {
            skinport_sales: vec![sales(7, 1_700, 9)],
            ..sold.prices
        },
        ..sold
    };
    let result = plan(&[sold], &ANY, &[dmarket()], NOW);
    assert!(result.steps[0].offer.instant);
    assert_eq!((result.proceeds_cents, result.net_cents), (1_718, 1_624));
}

#[test]
fn an_unknown_count_is_one_unit() {
    let mut unknown = quote("a", 1_000, Some((950, 1)));
    (unknown.quote.ask_count, unknown.quote.bid_count) = (None, None);
    let markets = [market("a", free_market())];
    let instant = PlanOptions {
        instant_only: true,
        ..ANY
    };
    for (side, options) in [(Side::Buy, &ANY), (Side::Sell, &instant)] {
        let three = PlanEntry {
            quantity: 3,
            ..entry(1, side, vec![unknown.clone()])
        };
        let result = plan(&[three], options, &markets, NOW);
        assert_eq!(steps(&result), [(1, "a", 1)]);
        assert_eq!(reasons(&result), [(1, UnplacedReason::NotEnoughSupply)]);
    }
    let result = crate::compare(&prices("A", vec![unknown]), Vec::new(), &markets, 3, NOW);
    assert_eq!(result.sell[0].price_cents, 999);
}

#[test]
fn a_sale_that_only_misses_the_payout_minimum_says_so() {
    let sell = |id, ask| entry(id, Side::Sell, asks(&[("a", ask)]));
    let single = plan(&[sell(1, 601)], &ANY, &[site_a()], NOW);
    assert_eq!(reasons(&single), [(1, UnplacedReason::BelowPayoutMinimum)]);
    let together = plan(&[sell(1, 601), sell(2, 601)], &ANY, &[site_a()], NOW);
    assert_eq!(together.steps.len(), 2);
    let marked = PriceWarning::BelowMinimum;
    let mut offers = together.steps.iter().map(|step| &step.offer);
    assert!(offers.all(|offer| !offer.warnings.contains(&marked)));
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 300, failure_persistence: None, ..Default::default() })]

    #[test]
    fn all_sums_fit_together((entries, options, markets) in any_input()) {
        let result = plan(&entries, &options, &markets, NOW);
        let total = |cents: fn(&MarketCashFlow) -> Cents| result.cash_flows.iter().map(cents).sum::<Cents>();
        prop_assert_eq!(result.net_cents, total(|flow| flow.payout_cents) - total(|flow| flow.deposit_cents));
        prop_assert_eq!(result.upfront_cents, total(|flow| flow.deposit_cents));
        prop_assert_eq!(result.fees_cents, total(|flow| flow.fees_cents));
        let gross = |side: Side| -> Cents {
            let own = result.steps.iter().filter(|step| step.side == side);
            own.map(|step| step.offer.price_cents * Cents::from(step.quantity)).sum()
        };
        prop_assert_eq!(
            result.net_cents,
            gross(Side::Sell) - gross(Side::Buy) - result.fees_cents - result.stuck_cents
        );
        prop_assert_eq!(result.purchases_cents, gross(Side::Buy));
        prop_assert!(result.stuck_cents >= 0 && result.fees_cents >= 0 && result.gap_cents >= 0);
        prop_assert!(options.max_markets.is_none_or(|limit| result.cash_flows.len() <= limit as usize));
        for entry in &entries {
            let own = result.steps.iter().filter(|step| step.entry_id == entry.id);
            let placed: u32 = own.clone().map(|step| step.quantity).sum();
            let is_unplaced = result.unplaced.iter().any(|unplaced| unplaced.entry_id == entry.id);
            prop_assert_eq!(placed < entry.quantity, is_unplaced);
            prop_assert!(placed <= entry.quantity);
            prop_assert!(own.clone().all(|step| reaches_target(entry, &step.offer)));
            prop_assert!(!options.instant_only || own.clone().all(|step| step.side == Side::Buy || step.offer.instant));
        }
    }

    #[test]
    fn the_order_of_the_input_does_not_matter(
        ((entries, options, markets), shuffled) in any_input().prop_flat_map(|(entries, options, markets)| {
            let shuffled = (
                Just(entries.clone()).prop_shuffle(),
                Just(markets.clone()).prop_shuffle(),
            );
            (Just((entries, options, markets)), shuffled)
        })
    ) {
        let (mut mixed_entries, mixed_markets) = shuffled;
        for entry in &mut mixed_entries {
            entry.prices.quotes.reverse();
        }
        let expected = plan(&entries, &options, &markets, NOW);
        prop_assert_eq!(&expected, &plan(&mixed_entries, &options, &mixed_markets, NOW));
        prop_assert_eq!(&expected, &plan(&entries, &options, &markets, NOW));
    }

    #[test]
    fn estimates_and_plans_stay_with_trustworthy_prices(
        ((entries, options, mut markets), minimum, trade_value) in
            (any_input(), select(vec![0, 500]), prop::bool::weighted(0.2))
    ) {
        markets[0].fees.purchase_min_cents = minimum;
        markets[0].trade_value = trade_value;
        let planned = plan(&entries, &options, &markets, NOW);
        let mut really_paid = vec![(0, 0); markets.len()];
        for entry in &entries {
            let mut without_bids = entry.prices.clone();
            without_bids.quotes.iter_mut().for_each(|priced| priced.quote.bid_cents = None);
            let without_bids = crate::compare(&without_bids, Vec::new(), &markets, 1, NOW);
            let result = crate::compare(&entry.prices, Vec::new(), &markets, 1, NOW);
            let is_risky = |offer: &Offer| offer.warnings.iter().any(|warning| {
                matches!(warning, PriceWarning::PriceOutlier | PriceWarning::Stale | PriceWarning::TradeValue)
                    || *warning == PriceWarning::AnyPhase && !offer.instant
            });
            let honest_bids = || result.sell_now.iter().filter(|offer| !offer.warnings.contains(&PriceWarning::PriceOutlier));
            let lowest_ask = result.buy.iter().filter(|offer| !is_risky(offer)).map(|offer| offer.price_cents).min();
            for offer in &result.sell {
                let has_own_rate = |bid: &&Offer| {
                    let market = markets.iter().find(|market| market.id == bid.market_id);
                    market.is_some_and(|market| market.fees.instant_sell_bps.is_some())
                };
                let own_bid = honest_bids()
                    .find(|bid| bid.market_id == offer.market_id && !has_own_rate(bid))
                    .map(|bid| bid.price_cents);
                prop_assert!(own_bid.is_none_or(|bid| offer.price_cents >= bid));
                if offer.warnings.contains(&PriceWarning::AskingPriceOnly) && own_bid != Some(offer.price_cents) {
                    prop_assert!(lowest_ask.is_none_or(|lowest| offer.price_cents <= lowest));
                }
            }
            for step in planned.steps.iter().filter(|step| step.entry_id == entry.id) {
                let shown = match (step.side, step.offer.instant) {
                    (Side::Sell, true) => &result.sell_now,
                    (Side::Sell, false) => &result.sell,
                    (Side::Buy, _) => &result.buy,
                };
                let shown = shown.iter().find(|offer| offer.market_id == step.offer.market_id).unwrap();
                prop_assert!(!is_risky(shown) && step.offer.price_cents <= shown.price_cents);
                let site = markets.iter().position(|market| market.id == shown.market_id).unwrap();
                let (sold, bought) = &mut really_paid[site];
                let units = Cents::from(step.quantity);
                if step.side == Side::Buy {
                    *bought += step.offer.price_cents * units;
                    continue;
                }
                let listing = without_bids.sell.iter().find(|offer| offer.market_id == shown.market_id);
                let needs_bid = listing.is_none_or(|listing| step.offer.price_cents > listing.price_cents);
                let is_instant = step.offer.instant || needs_bid;
                *sold += sale_credit(step.offer.price_cents, is_instant, &markets[site].fees) * units;
            }
        }
        let paid = really_paid.iter().zip(&markets).map(|((sold, bought), market)| {
            settle(*sold, *bought, &market.fees)
        });
        prop_assert!(planned.net_cents <= paid.map(|paid| paid.payout - paid.deposit).sum::<Cents>());
        prop_assert!(really_paid[0].1 == 0 || really_paid[0].1 >= minimum);
    }

    #[test]
    fn another_sale_never_lowers_the_result(
        ((mut entries, options, markets), extra) in any_input().prop_flat_map(|input| {
            let markets = input.2.len();
            (Just(input), any_entry(markets))
        })
    ) {
        let before = plan(&entries, &options, &markets, NOW);
        entries.push(PlanEntry { id: 99, side: Side::Sell, ..extra });
        let after = plan(&entries, &options, &markets, NOW);
        prop_assume!(before.proven_optimal && after.proven_optimal);
        prop_assert!((bought_units(&after), worth(&after)) >= (bought_units(&before), worth(&before)));
    }
}

fn with_account(market: MarketTerms) -> MarketTerms {
    MarketTerms {
        registered: true,
        ..market
    }
}

#[test]
fn a_site_with_an_account_wins_until_the_other_is_clearly_better() {
    let known = with_account(market("known", free_market()));
    let markets = [known, market("new", free_market())];
    let buys = |asks_new| {
        let offers = asks(&[("known", 10_000), ("new", asks_new)]);
        [entry(1, Side::Buy, offers)]
    };
    let at = |asks_new| {
        let plan = crate::plan(&buys(asks_new), &ANY, &markets, NOW);
        plan.steps[0].offer.market_id.clone()
    };
    assert_eq!(at(9_600), "known");
    assert_eq!(at(9_400), "new");
    let only = PlanOptions {
        only_registered: true,
        ..ANY
    };
    let plan = crate::plan(&buys(9_000), &only, &markets, NOW);
    assert_eq!(steps(&plan), [(1, "known", 1)]);
}

#[test]
fn a_cheap_sale_says_that_it_needs_a_new_account() {
    let markets = [
        with_account(market("known", free_market())),
        market("new", free_market()),
    ];
    let entries = [entry(1, Side::Sell, asks(&[("new", 400)]))];
    let spread = crate::plan(&entries, &ANY, &markets, NOW);
    assert_eq!(reasons(&spread), [(1, UnplacedReason::NewAccount)]);
    let balance_only = [with_account(steam()), market("new", free_market())];
    let both = [entry(1, Side::Sell, asks(&[("steam", 400), ("new", 400)]))];
    let spread = crate::plan(&both, &ANY, &balance_only, NOW);
    assert_eq!(reasons(&spread), [(1, UnplacedReason::NewAccount)]);
    let there = crate::one_site_plan(&entries, &ANY, &markets, "new", NOW);
    assert_eq!(steps(&there), [(1, "new", 1)]);
}

#[test]
fn a_plan_for_one_site_says_what_is_missing_there() {
    let markets = [market("a", free_market()), market("b", free_market())];
    let entries = [
        entry(1, Side::Sell, asks(&[("a", 5_000), ("b", 5_000)])),
        entry(2, Side::Buy, asks(&[("a", 2_000), ("b", 1_900)])),
        entry(3, Side::Buy, asks(&[("b", 1_000)])),
    ];
    let on = |id| crate::one_site_plan(&entries, &ANY, &markets, id, NOW);
    assert_eq!(steps(&on("a")), [(1, "a", 1), (2, "a", 1)]);
    assert_eq!(reasons(&on("a")), [(3, UnplacedReason::NoOffer)]);
    assert_eq!(reasons(&on("b")), []);
    assert!(on("b").net_cents > 0);
}
