use skinwatch_core::types::{
    Cents, MarketCashFlow, Offer, Plan, PlanOptions, PlanStep, PriceWarning, Side, UnixMs,
    UnplacedEntry, UnplacedReason,
};

use crate::fees::{after_payout_fee, is_order_too_small, payout, sale_credit, settle};
use crate::offers::{Pricing, fees_confirmed, is_real_money, is_usable, known_units};
use crate::solver::{Item, Lot, Problem, solve};
use crate::{MarketTerms, PlanEntry};

const SITE_PENALTY: Cents = 100;
const NEW_ACCOUNT_PENALTY: Cents = 500;

struct PlanOffer {
    offer: Offer,
    lot: Lot,
}

struct Candidate<'a> {
    entry: &'a PlanEntry,
    quantity: u32,
    supply_at_any_price: u64,
    offers: Vec<PlanOffer>,
}

struct Placement<'a> {
    candidate: &'a Candidate<'a>,
    offer: &'a PlanOffer,
    units: u32,
}

pub fn plan(
    entries: &[PlanEntry],
    options: &PlanOptions,
    markets: &[MarketTerms],
    now: UnixMs,
) -> Plan {
    plan_on(entries, options, markets, None, now)
}

pub fn plan_on(
    entries: &[PlanEntry],
    options: &PlanOptions,
    markets: &[MarketTerms],
    only: Option<&str>,
    now: UnixMs,
) -> Plan {
    let markets = ordered_markets(markets);
    let is_allowed = |market: &MarketTerms| {
        only.is_none_or(|id| market.id == id) && (!options.only_registered || market.registered)
    };
    let candidates: Vec<Candidate> = ordered_entries(entries)
        .into_iter()
        .map(|entry| candidate_of(entry, options, &markets, is_allowed, now))
        .collect();
    let prefers_accounts = only.is_none() && markets.iter().any(|market| market.registered);
    let solution = solve(&Problem {
        sites: markets.iter().map(|market| market.fees.clone()).collect(),
        items: candidates.iter().map(item_of).collect(),
        max_sites: options.max_markets.map(|limit| limit as usize),
        site_penalty: SITE_PENALTY,
        extra_penalties: markets
            .iter()
            .map(|market| match prefers_accounts && !market.registered {
                true => NEW_ACCOUNT_PENALTY,
                false => 0,
            })
            .collect(),
    });
    let placements = placements_of(&candidates, &solution.units);
    let (cash_flows, stuck) = cash_flows_of(&placements, &markets);
    let total = |cents: fn(&MarketCashFlow) -> Cents| cash_flows.iter().map(cents).sum::<Cents>();
    let net_cents = total(|flow| flow.payout_cents - flow.deposit_cents);
    let limit_reached = options
        .max_markets
        .is_some_and(|limit| cash_flows.len() >= limit as usize);
    Plan {
        steps: placements.iter().map(step_of).collect(),
        unplaced: unplaced_of(&candidates, &solution.units, limit_reached, &markets),
        proceeds_cents: total(|flow| flow.proceeds_cents),
        purchases_cents: total(|flow| flow.purchases_cents),
        fees_cents: total(|flow| flow.fees_cents),
        net_cents,
        upfront_cents: total(|flow| flow.deposit_cents),
        saved_vs_single_market_cents: best_single_market_net(
            &candidates,
            &solution.units,
            &markets,
        )
        .map(|single| (net_cents - single).max(0)),
        proven_optimal: solution.proven_optimal,
        gap_cents: solution.gap_cents,
        stuck_cents: stuck.iter().sum(),
        computed_at: now,
        cash_flows,
    }
}

fn ordered_markets(markets: &[MarketTerms]) -> Vec<MarketTerms> {
    let mut markets = markets.to_vec();
    markets.sort_by(|a, b| a.id.cmp(&b.id));
    markets.dedup_by(|a, b| a.id == b.id);
    markets
}

fn ordered_entries(entries: &[PlanEntry]) -> Vec<&PlanEntry> {
    let mut entries: Vec<&PlanEntry> = entries.iter().collect();
    entries.sort_by_key(|entry| {
        let name = &entry.prices.item.name;
        (
            entry.side == Side::Buy,
            entry.id,
            name,
            entry.quantity,
            entry.target_cents,
        )
    });
    entries
}

fn candidate_of<'a>(
    entry: &'a PlanEntry,
    options: &PlanOptions,
    markets: &[MarketTerms],
    is_allowed: impl Fn(&MarketTerms) -> bool,
    now: UnixMs,
) -> Candidate<'a> {
    let pricing = Pricing::new(&entry.prices, markets, entry.quantity, now);
    let quantity = pricing.quantity;
    let offers = match (entry.side, options.instant_only) {
        (Side::Buy, _) => pricing.buy(),
        (Side::Sell, true) => pricing.sell_now(),
        (Side::Sell, false) => [pricing.sell_now(), pricing.sell()].concat(),
    };
    let mut offers: Vec<PlanOffer> = offers
        .into_iter()
        .filter(|offer| is_usable(&entry.prices.item.name, offer))
        .filter_map(|offer| plan_offer(entry.side, quantity, offer, options, markets))
        .filter(|offer| is_allowed(&markets[offer.lot.site]))
        .collect();
    let supply_at_any_price = supply(&offers);
    offers.retain(|offer| reaches_target(entry, &offer.offer));
    offers.sort_by(|a, b| {
        let key =
            |offer: &PlanOffer| (offer.lot.site, best_first(entry.side, offer.lot.unit_cents));
        key(a)
            .cmp(&key(b))
            .then_with(|| a.offer.url.cmp(&b.offer.url))
    });
    Candidate {
        entry,
        quantity,
        supply_at_any_price,
        offers,
    }
}

fn plan_offer(
    side: Side,
    quantity: u32,
    mut offer: Offer,
    options: &PlanOptions,
    markets: &[MarketTerms],
) -> Option<PlanOffer> {
    let site = markets
        .iter()
        .position(|market| market.id == offer.market_id)?;
    let fees = &markets[site].fees;
    let known_units = known_units(offer.count, quantity);
    offer
        .warnings
        .retain(|warning| *warning != PriceWarning::BelowMinimum);
    let (unit_cents, units) = match side {
        Side::Sell if offer.instant => (sale_credit(offer.price_cents, true, fees), known_units),
        Side::Sell => (sale_credit(offer.price_cents, false, fees), quantity),
        Side::Buy => (offer.price_cents, known_units),
    };
    let has_use = side == Side::Buy || fees.payout_possible || fees.balance_reusable;
    let is_allowed = !options.confirmed_fees_only || fees_confirmed(fees);
    (unit_cents > 0 && has_use && is_allowed).then_some(PlanOffer {
        offer,
        lot: Lot {
            site,
            unit_cents,
            units,
        },
    })
}

fn reaches_target(entry: &PlanEntry, offer: &Offer) -> bool {
    entry.target_cents.is_none_or(|target| match entry.side {
        Side::Sell => offer.total_cents >= target && is_real_money(entry.side, offer),
        Side::Buy => offer.total_cents <= target,
    })
}

fn best_first(side: Side, unit_cents: Cents) -> Cents {
    if side == Side::Sell {
        -unit_cents
    } else {
        unit_cents
    }
}

fn supply(offers: &[PlanOffer]) -> u64 {
    offers.iter().map(|offer| u64::from(offer.lot.units)).sum()
}

fn item_of(candidate: &Candidate) -> Item {
    Item {
        side: candidate.entry.side,
        quantity: candidate.quantity,
        lots: candidate.offers.iter().map(|offer| offer.lot).collect(),
    }
}

fn placements_of<'a>(candidates: &'a [Candidate<'a>], units: &[Vec<u32>]) -> Vec<Placement<'a>> {
    let mut placements: Vec<Placement> = candidates
        .iter()
        .zip(units)
        .flat_map(|(candidate, units)| {
            candidate
                .offers
                .iter()
                .zip(units)
                .map(move |(offer, &units)| Placement {
                    candidate,
                    offer,
                    units,
                })
        })
        .filter(|placement| placement.units > 0)
        .collect();
    placements.sort_by_key(|placement| placement.offer.lot.site);
    placements
}

fn step_of(placement: &Placement) -> PlanStep {
    let entry = placement.candidate.entry;
    PlanStep {
        side: entry.side,
        entry_id: entry.id,
        item: entry.prices.item.clone(),
        quantity: placement.units,
        amount_cents: placement.offer.lot.unit_cents * Cents::from(placement.units),
        offer: placement.offer.offer.clone(),
    }
}

fn cash_flows_of(
    placements: &[Placement],
    markets: &[MarketTerms],
) -> (Vec<MarketCashFlow>, Vec<Cents>) {
    placements
        .chunk_by(|a, b| a.offer.lot.site == b.offer.lot.site)
        .map(|own| cash_flow(own, &markets[own[0].offer.lot.site]))
        .unzip()
}

fn cash_flow(placements: &[Placement], market: &MarketTerms) -> (MarketCashFlow, Cents) {
    let total = |side: Side, cents: fn(&PlanOffer) -> Cents| -> Cents {
        placements
            .iter()
            .filter(|placement| placement.candidate.entry.side == side)
            .map(|placement| cents(placement.offer) * Cents::from(placement.units))
            .sum()
    };
    let proceeds = total(Side::Sell, |offer| offer.lot.unit_cents);
    let purchases = total(Side::Buy, |offer| offer.lot.unit_cents);
    let seller_fees = total(Side::Sell, |offer| offer.offer.price_cents) - proceeds;
    let settlement = settle(proceeds, purchases, &market.fees);
    let transfer_fees =
        proceeds - purchases - settlement.stuck + settlement.deposit - settlement.payout;
    let flow = MarketCashFlow {
        market_id: market.id.clone(),
        market_name: market.name.clone(),
        proceeds_cents: proceeds,
        purchases_cents: purchases,
        deposit_cents: settlement.deposit,
        payout_cents: settlement.payout,
        fees_cents: seller_fees + transfer_fees,
    };
    (flow, settlement.stuck)
}

fn best_single_market_net(
    candidates: &[Candidate],
    units: &[Vec<u32>],
    markets: &[MarketTerms],
) -> Option<Cents> {
    let placed: Vec<u32> = units.iter().map(|units| units.iter().sum()).collect();
    if placed.iter().all(|&units| units == 0) {
        return None;
    }
    (0..markets.len())
        .filter_map(|site| single_market_net(candidates, &placed, site, markets))
        .max()
}

fn single_market_net(
    candidates: &[Candidate],
    placed: &[u32],
    site: usize,
    markets: &[MarketTerms],
) -> Option<Cents> {
    let (mut proceeds, mut purchases) = (0, 0);
    for (candidate, &placed) in candidates.iter().zip(placed) {
        let total = match candidate.entry.side {
            Side::Sell => &mut proceeds,
            Side::Buy => &mut purchases,
        };
        let mut open = placed;
        for offer in candidate
            .offers
            .iter()
            .filter(|offer| offer.lot.site == site)
        {
            let units = offer.lot.units.min(open);
            open -= units;
            *total += offer.lot.unit_cents * Cents::from(units);
        }
        if open > 0 {
            return None;
        }
    }
    let fees = &markets[site].fees;
    if is_order_too_small(purchases, fees) {
        return None;
    }
    let settlement = settle(proceeds, purchases, fees);
    Some(settlement.payout - settlement.deposit)
}

fn unplaced_of(
    candidates: &[Candidate],
    units: &[Vec<u32>],
    limit_reached: bool,
    markets: &[MarketTerms],
) -> Vec<UnplacedEntry> {
    candidates
        .iter()
        .zip(units)
        .map(|(candidate, units)| (candidate, units.iter().sum::<u32>()))
        .filter(|(candidate, placed)| *placed < candidate.quantity)
        .map(|(candidate, placed)| UnplacedEntry {
            entry_id: candidate.entry.id,
            side: candidate.entry.side,
            item: candidate.entry.prices.item.clone(),
            reason: unplaced_reason(candidate, placed, limit_reached, markets),
        })
        .collect()
}

fn unplaced_reason(
    candidate: &Candidate,
    placed: u32,
    limit_reached: bool,
    markets: &[MarketTerms],
) -> UnplacedReason {
    let quantity = u64::from(candidate.quantity);
    let supply = supply(&candidate.offers);
    if candidate.supply_at_any_price == 0 {
        UnplacedReason::NoOffer
    } else if supply == 0 || (supply < quantity && candidate.supply_at_any_price >= quantity) {
        UnplacedReason::TargetNotReached
    } else if u64::from(placed) == supply {
        UnplacedReason::NotEnoughSupply
    } else if only_the_payout_minimum_blocks(candidate, markets) {
        UnplacedReason::BelowPayoutMinimum
    } else if !limit_reached && needs_new_account(candidate, markets) {
        UnplacedReason::NewAccount
    } else if limit_reached && candidate.entry.side == Side::Sell
        || can_stand_alone(candidate, markets)
    {
        UnplacedReason::MarketLimit
    } else {
        UnplacedReason::NoOffer
    }
}

fn needs_new_account(candidate: &Candidate, markets: &[MarketTerms]) -> bool {
    let side = candidate.entry.side;
    let is_known = |offer: &PlanOffer| {
        markets[offer.lot.site].registered && stands_alone(side, offer, markets)
    };
    side == Side::Sell
        && markets.iter().any(|market| market.registered)
        && can_stand_alone(candidate, markets)
        && !candidate.offers.iter().any(is_known)
}

fn can_stand_alone(candidate: &Candidate, markets: &[MarketTerms]) -> bool {
    let mut offers = candidate.offers.iter();
    offers.any(|offer| stands_alone(candidate.entry.side, offer, markets))
}

fn stands_alone(side: Side, offer: &PlanOffer, markets: &[MarketTerms]) -> bool {
    let fees = &markets[offer.lot.site].fees;
    let cents = offer.lot.unit_cents * Cents::from(offer.lot.units);
    match side {
        Side::Sell => payout(cents, fees) > 0,
        Side::Buy => !is_order_too_small(cents, fees),
    }
}

fn only_the_payout_minimum_blocks(candidate: &Candidate, markets: &[MarketTerms]) -> bool {
    candidate.entry.side == Side::Sell
        && !can_stand_alone(candidate, markets)
        && candidate.offers.iter().any(|offer| {
            let fees = &markets[offer.lot.site].fees;
            let credit = offer.lot.unit_cents * Cents::from(offer.lot.units);
            fees.payout_possible && after_payout_fee(credit, fees) > 0
        })
}

#[cfg(test)]
mod tests;
