use std::cmp::Reverse;

use skinwatch_core::types::{Cents, Side};

use super::model::{Assignment, Model};
use crate::fees::{is_order_too_small, settle};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Score {
    pub missing_purchases: Reverse<u64>,
    pub value: Cents,
    pub stuck: Reverse<Cents>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Rating {
    pub sites_over_limit: Reverse<usize>,
    pub small_orders: Reverse<usize>,
    pub score: Score,
}

#[derive(Clone, Copy, Default)]
struct SiteTotals {
    units: u64,
    proceeds: Cents,
    purchases: Cents,
}

pub struct Ledger<'m> {
    model: &'m Model<'m>,
    pub assignment: Assignment,
    totals: Vec<SiteTotals>,
    missing_purchases: u64,
}

impl<'m> Ledger<'m> {
    pub fn new(model: &'m Model<'m>, assignment: Assignment) -> Self {
        let mut ledger = Self {
            model,
            totals: vec![SiteTotals::default(); model.sites.len()],
            missing_purchases: model
                .demands
                .iter()
                .filter(|demand| demand.side == Side::Buy)
                .map(|demand| u64::from(demand.quantity))
                .sum(),
            assignment: vec![0; assignment.len()],
        };
        for (lot, &units) in assignment
            .iter()
            .enumerate()
            .filter(|(_, units)| **units > 0)
        {
            ledger.add(lot, units);
        }
        ledger
    }

    pub fn add(&mut self, lot: usize, units: u32) {
        self.assignment[lot] += units;
        let terms = self.model.lots[lot];
        let cents = terms.unit_cents * Cents::from(units);
        let totals = &mut self.totals[self.model.wallets[terms.wallet].site];
        totals.units += u64::from(units);
        match terms.side {
            Side::Sell => totals.proceeds += cents,
            Side::Buy => {
                totals.purchases += cents;
                self.missing_purchases -= u64::from(units);
            }
        }
    }

    pub fn remove(&mut self, lot: usize, units: u32) {
        self.assignment[lot] -= units;
        let terms = self.model.lots[lot];
        let cents = terms.unit_cents * Cents::from(units);
        let totals = &mut self.totals[self.model.wallets[terms.wallet].site];
        totals.units -= u64::from(units);
        match terms.side {
            Side::Sell => totals.proceeds -= cents,
            Side::Buy => {
                totals.purchases -= cents;
                self.missing_purchases += u64::from(units);
            }
        }
    }

    pub fn has_small_order(&self, site: usize) -> bool {
        is_order_too_small(self.totals[site].purchases, &self.model.sites[site])
    }

    pub fn rating(&self) -> Rating {
        let small_orders = (0..self.totals.len()).filter(|&site| self.has_small_order(site));
        let (mut sites_used, mut cash, mut stuck, mut extra) = (0usize, 0, 0, 0);
        for (site, (totals, fees)) in self.totals.iter().zip(self.model.sites).enumerate() {
            if totals.units > 0 {
                let settlement = settle(totals.proceeds, totals.purchases, fees);
                sites_used += 1;
                cash += settlement.payout - settlement.deposit;
                stuck += settlement.stuck;
                let penalty = self.model.extra_penalties.get(site);
                extra += penalty.copied().unwrap_or_default();
            }
        }
        let penalty = self.model.site_penalty * sites_used.max(1) as Cents + extra;
        Rating {
            sites_over_limit: Reverse(sites_used.saturating_sub(self.model.max_sites)),
            small_orders: Reverse(small_orders.count()),
            score: Score {
                missing_purchases: Reverse(self.missing_purchases),
                value: cash - penalty,
                stuck: Reverse(stuck),
            },
        }
    }
}
