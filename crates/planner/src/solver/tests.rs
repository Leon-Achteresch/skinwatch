use std::collections::BTreeMap;
use std::time::Instant;

use proptest::prelude::*;
use serde::Deserialize;
use skinwatch_core::types::{Bps, SellTier};

use super::*;
use crate::fees::{is_order_too_small, sale_credit, settle};
use crate::offers::listing_price;
use crate::testing::free_market;

#[derive(Deserialize)]
struct CaseFile {
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Case {
    id: String,
    input: Input,
    expected: Expected,
}

#[derive(Deserialize)]
struct Input {
    options: Options,
    markets: Vec<Market>,
    sell: Vec<Sell>,
    buy: Vec<Buy>,
    quotes: Vec<CaseQuote>,
}

#[derive(Deserialize)]
struct Options {
    sell_mode: String,
    max_sites: Option<usize>,
    #[serde(default)]
    site_penalty: Cents,
}

#[derive(Deserialize)]
struct Market {
    id: String,
    seller_fee: Vec<Tier>,
    payout: Payout,
    deposit: Deposit,
    balance_usable: bool,
}

#[derive(Deserialize)]
struct Tier {
    from: Cents,
    bp: Bps,
}

#[derive(Deserialize)]
struct Payout {
    bp: Bps,
    fixed: Cents,
    min: Cents,
}

#[derive(Deserialize)]
struct Deposit {
    bp: Bps,
    fixed: Cents,
}

#[derive(Deserialize)]
struct Sell {
    id: String,
    qty: u32,
    min_net: Option<Cents>,
}

#[derive(Deserialize)]
struct Buy {
    id: String,
    qty: u32,
    max_price: Option<Cents>,
}

#[derive(Deserialize)]
struct CaseQuote {
    item: String,
    market: String,
    ask: Option<Cents>,
    count: u32,
    bid: Option<Cents>,
    bid_count: Option<u32>,
    median: Option<Cents>,
    anchor: Option<Cents>,
}

#[derive(Deserialize)]
struct Expected {
    net_cash: Cents,
    sites: usize,
    unfulfilled: Vec<Unfulfilled>,
}

#[derive(Deserialize)]
struct Unfulfilled {
    action: String,
    qty: u64,
}

fn site_of(market: Market) -> FeeProfile {
    FeeProfile {
        sell_tiers: market
            .seller_fee
            .into_iter()
            .map(|tier| SellTier {
                from_cents: tier.from,
                bps: tier.bp,
            })
            .collect(),
        payout_bps: market.payout.bp,
        payout_fixed_cents: market.payout.fixed,
        payout_min_cents: market.payout.min,
        deposit_bps: market.deposit.bp,
        deposit_fixed_cents: market.deposit.fixed,
        balance_reusable: market.balance_usable,
        ..free_market()
    }
}

fn problem_of(input: Input) -> Problem {
    let site_index: BTreeMap<String, usize> = input
        .markets
        .iter()
        .enumerate()
        .map(|(site, market)| (market.id.clone(), site))
        .collect();
    let sites: Vec<FeeProfile> = input.markets.into_iter().map(site_of).collect();
    let quotes_of = |id: &str| {
        let id = id.to_owned();
        input.quotes.iter().filter(move |quote| quote.item == id)
    };
    let sell_lots = |sell: &Sell| {
        let mut lots = Vec::new();
        for quote in quotes_of(&sell.id) {
            let site = site_index[&quote.market];
            let listed = match quote.ask {
                Some(ask) => Some(listing_price(ask, quote.median.or(quote.anchor))),
                None => quote.median,
            };
            let listed = listed.filter(|_| input.options.sell_mode == "list");
            let bid = quote
                .bid
                .map(|bid| (bid, quote.bid_count.unwrap_or(1).min(sell.qty)));
            for (price, units) in bid.into_iter().chain(listed.map(|price| (price, sell.qty))) {
                let unit_cents = sale_credit(price, false, &sites[site]);
                if unit_cents > 0 && sell.min_net.is_none_or(|least| unit_cents >= least) {
                    lots.push(Lot {
                        site,
                        unit_cents,
                        units,
                    });
                }
            }
        }
        lots
    };
    let buy_lots = |buy: &Buy| {
        quotes_of(&buy.id)
            .filter_map(|quote| Some((quote, quote.ask?)))
            .filter(|(_, ask)| buy.max_price.is_none_or(|most| *ask <= most))
            .map(|(quote, ask)| Lot {
                site: site_index[&quote.market],
                unit_cents: ask,
                units: quote.count.min(buy.qty),
            })
            .collect()
    };
    let sells = input.sell.iter().map(|sell| Item {
        side: Side::Sell,
        quantity: sell.qty,
        lots: sell_lots(sell),
    });
    let buys = input.buy.iter().map(|buy| Item {
        side: Side::Buy,
        quantity: buy.qty,
        lots: buy_lots(buy),
    });
    Problem {
        items: sells.chain(buys).collect(),
        max_sites: input.options.max_sites,
        site_penalty: input.options.site_penalty,
        extra_penalties: Vec::new(),
        sites,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Result {
    missing: u64,
    net: Cents,
    sites: usize,
    extra: Cents,
    small_orders: usize,
}

impl Result {
    fn value(&self, problem: &Problem) -> Cents {
        self.net - self.extra - problem.site_penalty * self.sites.max(1) as Cents
    }

    fn rank(&self, problem: &Problem) -> (std::cmp::Reverse<u64>, Cents) {
        (std::cmp::Reverse(self.missing), self.value(problem))
    }
}

fn result_of(problem: &Problem, units: &[Vec<u32>]) -> Result {
    let mut totals = vec![(0, 0, false); problem.sites.len()];
    let mut missing = 0;
    for (item, units) in problem.items.iter().zip(units) {
        assert_eq!(item.lots.len(), units.len());
        let placed: u32 = units.iter().sum();
        assert!(placed <= item.quantity);
        if item.side == Side::Buy {
            missing += u64::from(item.quantity - placed);
        }
        for (lot, &units) in item.lots.iter().zip(units).filter(|(_, units)| **units > 0) {
            assert!(units <= lot.units);
            let cents = lot.unit_cents * Cents::from(units);
            let (proceeds, purchases, used) = &mut totals[lot.site];
            *(if item.side == Side::Sell {
                proceeds
            } else {
                purchases
            }) += cents;
            *used = true;
        }
    }
    let net = totals
        .iter()
        .zip(&problem.sites)
        .map(|((proceeds, purchases, _), fees)| settle(*proceeds, *purchases, fees))
        .map(|settlement| settlement.payout - settlement.deposit)
        .sum();
    Result {
        missing,
        net,
        sites: totals.iter().filter(|(_, _, used)| *used).count(),
        extra: totals
            .iter()
            .zip(&problem.extra_penalties)
            .filter(|((_, _, used), _)| *used)
            .map(|(_, extra)| extra)
            .sum(),
        small_orders: totals
            .iter()
            .zip(&problem.sites)
            .filter(|((_, purchases, _), fees)| is_order_too_small(*purchases, fees))
            .count(),
    }
}

fn proven_result(problem: &Problem) -> Result {
    let solution = solve(problem);
    assert!(solution.proven_optimal);
    assert_eq!(solution.gap_cents, 0);
    let result = result_of(problem, &solution.units);
    assert_eq!(result.small_orders, 0);
    result
}

fn assert_cases_match(file: &str, at_least: usize) {
    let file: CaseFile = serde_json::from_str(file).unwrap();
    let mut compared = 0;
    for Case {
        id,
        input,
        expected,
    } in file.cases
    {
        let problem = problem_of(input);
        let nothing_is_worth_a_site = expected.sites == 0 && problem.site_penalty > 0;
        if nothing_is_worth_a_site {
            continue;
        }
        let result = proven_result(&problem);
        let missing: u64 = expected
            .unfulfilled
            .iter()
            .filter(|entry| entry.action == "buy")
            .map(|entry| entry.qty)
            .sum();
        let expected_value = expected.net_cash - problem.site_penalty * expected.sites as Cents;
        assert_eq!(
            (result.missing, result.value(&problem)),
            (missing, expected_value),
            "{id}"
        );
        if problem.site_penalty == 0 {
            assert_eq!(result.net, expected.net_cash, "{id}");
        }
        compared += 1;
    }
    assert!(compared >= at_least, "only {compared} cases compared");
}

#[test]
fn worked_cases_match_the_reference() {
    assert_cases_match(include_str!("../../fixtures/optimizer-cases.json"), 10);
}

#[test]
fn random_cases_match_the_python_brute_force() {
    assert_cases_match(include_str!("../../fixtures/random-cases.json"), 240);
}

fn every_split(item: &Item) -> Vec<Vec<u32>> {
    let mut splits = vec![Vec::new()];
    for lot in &item.lots {
        splits = splits
            .into_iter()
            .flat_map(|split: Vec<u32>| {
                let open = item.quantity - split.iter().sum::<u32>();
                (0..=lot.units.min(open)).map(move |units| {
                    let mut split = split.clone();
                    split.push(units);
                    split
                })
            })
            .collect();
    }
    splits
}

fn brute_force(problem: &Problem) -> Result {
    fn visit(
        problem: &Problem,
        splits: &[Vec<Vec<u32>>],
        chosen: &mut Vec<Vec<u32>>,
        best: &mut Option<Result>,
    ) {
        let Some(options) = splits.get(chosen.len()) else {
            let result = result_of(problem, chosen);
            let within_limit = problem.max_sites.is_none_or(|limit| result.sites <= limit);
            let is_better =
                best.is_none_or(|best: Result| result.rank(problem) > best.rank(problem));
            if within_limit && result.small_orders == 0 && is_better {
                *best = Some(result);
            }
            return;
        };
        for option in options {
            chosen.push(option.clone());
            visit(problem, splits, chosen, best);
            chosen.pop();
        }
    }
    let splits: Vec<Vec<Vec<u32>>> = problem.items.iter().map(every_split).collect();
    let mut best = None;
    visit(problem, &splits, &mut Vec::new(), &mut best);
    best.unwrap()
}

#[test]
fn a_site_that_keeps_sales_and_purchases_apart_costs_its_penalty_only_once() {
    let apart = FeeProfile {
        deposit_bps: 385,
        balance_reusable: false,
        ..free_market()
    };
    let balance_only = FeeProfile {
        payout_possible: false,
        ..free_market()
    };
    let lot = |site, unit_cents, units| Lot {
        site,
        unit_cents,
        units,
    };
    let item = |side, lots| Item {
        side,
        quantity: 2,
        lots,
    };
    let problem = Problem {
        sites: vec![apart, balance_only],
        items: vec![
            item(Side::Sell, vec![lot(0, 3_286, 2), lot(1, 3_510, 1)]),
            item(Side::Buy, vec![lot(0, 3_311, 2), lot(1, 3_486, 1)]),
        ],
        max_sites: None,
        site_penalty: 140,
        extra_penalties: Vec::new(),
    };
    let best = brute_force(&problem);
    assert_eq!(best.value(&problem), -433);
    assert_eq!(proven_result(&problem).rank(&problem), best.rank(&problem));
}

fn any_site() -> impl Strategy<Value = FeeProfile> {
    (
        (0u32..=6).prop_map(|rate| rate * 100),
        prop_oneof![Just(0), 0..300i64],
        prop_oneof![Just(0), 0..3_000i64],
        (0u32..=6).prop_map(|rate| rate * 77),
        prop_oneof![Just(0), 0..100i64],
        prop::bool::weighted(0.6),
        prop::bool::weighted(0.8),
        prop_oneof![2 => Just(0), 1 => 0..12_000i64],
    )
        .prop_map(
            |(
                payout_bps,
                payout_fixed_cents,
                payout_min_cents,
                deposit_bps,
                deposit_fixed_cents,
                balance_reusable,
                payout_possible,
                purchase_min_cents,
            )| FeeProfile {
                payout_bps,
                payout_fixed_cents,
                payout_min_cents,
                deposit_bps,
                deposit_fixed_cents,
                balance_reusable,
                payout_possible,
                purchase_min_cents,
                ..free_market()
            },
        )
}

fn any_item(side: Side, sites: usize) -> impl Strategy<Value = Item> {
    let lots = prop::collection::vec(prop::option::weighted(0.85, (80i64..=120, 1u32..=2)), sites);
    (100i64..9_000, 1u32..=2, lots).prop_map(move |(base, quantity, offers)| Item {
        side,
        quantity,
        lots: offers
            .into_iter()
            .enumerate()
            .filter_map(|(site, offer)| {
                let (percent, units) = offer?;
                Some(Lot {
                    site,
                    unit_cents: base * percent / 100,
                    units,
                })
            })
            .collect(),
    })
}

fn any_problem() -> impl Strategy<Value = Problem> {
    (1usize..=3)
        .prop_flat_map(|sites| {
            (
                prop::collection::vec(any_site(), sites),
                prop::collection::vec(any_item(Side::Sell, sites), 0..=3),
                prop::collection::vec(any_item(Side::Buy, sites), 0..=3),
                prop::option::weighted(0.4, 0usize..=2),
                prop_oneof![Just(0), 1..200i64],
                prop::collection::vec(prop_oneof![Just(0), 1..900i64], sites),
            )
        })
        .prop_map(
            |(sites, mut items, buys, max_sites, site_penalty, extra_penalties)| {
                items.extend(buys);
                Problem {
                    sites,
                    items,
                    max_sites,
                    site_penalty,
                    extra_penalties,
                }
            },
        )
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 1000, failure_persistence: None, ..Default::default() })]

    #[test]
    fn the_search_finds_the_brute_force_optimum(problem in any_problem()) {
        let (found, best) = (proven_result(&problem), brute_force(&problem));
        prop_assert_eq!(found.rank(&problem), best.rank(&problem));
        prop_assert!(problem.max_sites.is_none_or(|limit| found.sites <= limit));
    }

    #[test]
    fn one_more_sale_never_makes_the_plan_worse(
        (mut problem, extra) in any_problem().prop_flat_map(|problem| {
            let sites = problem.sites.len();
            (Just(problem), any_item(Side::Sell, sites))
        })
    ) {
        let before = proven_result(&problem).rank(&problem);
        problem.items.push(extra);
        prop_assert!(proven_result(&problem).rank(&problem) >= before);
    }

    #[test]
    fn a_better_price_never_makes_the_plan_worse(
        mut problem in any_problem(),
        item in any::<prop::sample::Index>(),
        lot in any::<prop::sample::Index>(),
        percent in 1i64..60,
    ) {
        prop_assume!(problem.items.iter().any(|item| !item.lots.is_empty()));
        problem.sites.iter_mut().for_each(|site| site.purchase_min_cents = 0);
        let before = proven_result(&problem).rank(&problem);
        let filled: Vec<usize> =
            (0..problem.items.len()).filter(|&item| !problem.items[item].lots.is_empty()).collect();
        let item = &mut problem.items[filled[item.index(filled.len())]];
        let lot = lot.index(item.lots.len());
        let change = item.lots[lot].unit_cents * percent / 100;
        item.lots[lot].unit_cents += if item.side == Side::Sell { change } else { -change };
        prop_assert!(proven_result(&problem).rank(&problem) >= before);
    }
}

struct Dice(u64);

impl Dice {
    fn roll(&mut self, range: std::ops::RangeInclusive<i64>) -> i64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        let width = (range.end() - range.start() + 1) as u64;
        range.start() + ((self.0 >> 33) % width) as i64
    }
}

fn large_problem(seed: u64, sites: usize, items: usize, max_sites: Option<usize>) -> Problem {
    let mut dice = Dice(seed);
    let profiles: Vec<FeeProfile> = (0..sites)
        .map(|site| FeeProfile {
            sell_bps: [200, 250, 500, 800, 1_500, 300, 600][site % 7],
            payout_bps: [200, 0, 100, 500, 250, 0, 300][site % 7],
            payout_fixed_cents: [0, 0, 100, 0, 30, 50][site % 6],
            payout_min_cents: [0, 0, 1_000, 500, 1_000, 2_000][site % 6],
            deposit_bps: [280, 0, 150, 300, 330, 100][site % 6],
            deposit_fixed_cents: [30, 0, 0, 25, 35][site % 5],
            balance_reusable: site % 5 != 4,
            ..free_market()
        })
        .collect();
    let levels: Vec<i64> = (0..sites).map(|_| dice.roll(980..=1_100)).collect();
    let mut item = |side: Side| {
        let base = 300 * dice.roll(1..=10) * dice.roll(1..=10);
        let quantity = if dice.roll(1..=10) <= 3 {
            dice.roll(1..=3) as u32
        } else {
            1
        };
        let mut lots = Vec::new();
        for site in 0..sites {
            if dice.roll(1..=10) <= 8 {
                let price = base * levels[site] / 1_000 * dice.roll(920..=1_080) / 1_000;
                let units = dice.roll(1..=20) as u32;
                lots.push(match side {
                    Side::Sell => Lot {
                        site,
                        unit_cents: sale_credit(price, false, &profiles[site]),
                        units: quantity,
                    },
                    Side::Buy => Lot {
                        site,
                        unit_cents: price,
                        units,
                    },
                });
            }
        }
        Item {
            side,
            quantity,
            lots,
        }
    };
    let items = (0..2 * items)
        .map(|index| item(if index < items { Side::Sell } else { Side::Buy }))
        .collect();
    Problem {
        sites: profiles,
        items,
        max_sites,
        site_penalty: 100,
        extra_penalties: (0..sites)
            .map(|site| if site % 3 == 0 { 0 } else { 500 })
            .collect(),
    }
}

#[test]
#[ignore = "speed check, run in release mode"]
fn speed_with_18_markets_and_60_items() {
    for max_sites in [Some(1), Some(2), Some(3), Some(5), None] {
        for seed in 1..=4 {
            let problem = large_problem(seed, 18, 30, max_sites);
            let started = Instant::now();
            let solution = solve(&problem);
            let elapsed = started.elapsed();
            let result = result_of(&problem, &solution.units);
            println!(
                "limit {max_sites:?} seed {seed}: {elapsed:?} proven {} gap {} value {} sites {}",
                solution.proven_optimal,
                solution.gap_cents,
                result.value(&problem),
                result.sites,
            );
            assert!(elapsed.as_secs() < 10);
            assert_eq!(solve(&problem).units, solution.units);
        }
    }
}
