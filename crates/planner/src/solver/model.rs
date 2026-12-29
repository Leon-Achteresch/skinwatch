use std::ops::Range;

use skinwatch_core::types::{Cents, FeeProfile, Side};

use super::{Item, Problem};
use crate::fees::{FULL_RATE, deposit, fixed, payout, rate, smallest_payable};

pub type Assignment = Vec<u32>;

pub struct Wallet {
    pub site: usize,
    pub sells: bool,
    pub buys: bool,
    pub payout_slope: f64,
    pub payout_fixed: f64,
    pub deposit_slope: f64,
    pub deposit_fixed: f64,
    pub smallest_payable: Option<f64>,
    pub smallest_order: Cents,
    pub undecided_weights: (f64, f64),
}

#[derive(Clone, Copy)]
pub struct WalletLot {
    pub side: Side,
    pub wallet: usize,
    pub unit_cents: Cents,
    pub units: u32,
    source: usize,
}

impl Wallet {
    pub fn smallest_shortfall(&self) -> f64 {
        if self.sells {
            1.0
        } else {
            self.smallest_order.max(1) as f64
        }
    }
}

pub struct Demand {
    pub side: Side,
    pub quantity: u32,
    pub lots: Range<usize>,
    source_lots: usize,
}

pub struct Model<'p> {
    pub sites: &'p [FeeProfile],
    pub wallets: Vec<Wallet>,
    pub demands: Vec<Demand>,
    pub lots: Vec<WalletLot>,
    pub max_sites: usize,
    pub site_penalty: Cents,
    pub extra_penalties: &'p [Cents],
    pub missing_cost: f64,
}

impl<'p> Model<'p> {
    pub fn new(problem: &'p Problem) -> Self {
        let mut wallets = wallets_of(problem);
        let mut lots = Vec::new();
        let mut demands = Vec::new();
        for item in &problem.items {
            let start = lots.len();
            lots.extend(lots_by_wallet(item, &wallets));
            let supply: u64 = lots[start..].iter().map(|lot| u64::from(lot.units)).sum();
            demands.push(Demand {
                side: item.side,
                quantity: supply.min(u64::from(item.quantity)) as u32,
                lots: start..lots.len(),
                source_lots: item.lots.len(),
            });
        }
        limit_undecided_weights(&mut wallets, &demands, &lots, problem);
        Self {
            sites: &problem.sites,
            missing_cost: cost_above_any_plan(problem, &demands, &lots),
            wallets,
            demands,
            lots,
            max_sites: problem.max_sites.unwrap_or(usize::MAX),
            site_penalty: problem.site_penalty,
            extra_penalties: &problem.extra_penalties,
        }
    }

    pub fn penalty_at(&self, wallet: usize) -> f64 {
        let extra = self.extra_penalties.get(self.wallets[wallet].site);
        (self.site_penalty + extra.copied().unwrap_or_default()) as f64
    }

    pub fn wallet_cash(&self, wallet: usize, balance: Cents) -> Cents {
        let fees = &self.sites[self.wallets[wallet].site];
        payout(balance, fees) - deposit(-balance, fees)
    }

    pub fn units_per_item(&self, assignment: &Assignment) -> Vec<Vec<u32>> {
        self.demands
            .iter()
            .map(|demand| {
                let mut units = vec![0; demand.source_lots];
                for index in demand.lots.clone() {
                    units[self.lots[index].source] = assignment[index];
                }
                units
            })
            .collect()
    }

    pub fn site_count(&self) -> usize {
        self.wallets.last().map_or(0, |wallet| wallet.site + 1)
    }
}

fn wallets_of(problem: &Problem) -> Vec<Wallet> {
    let uses = |site: usize, side: Side| {
        problem
            .items
            .iter()
            .filter(|item| item.side == side && item.quantity > 0)
            .any(|item| {
                item.lots
                    .iter()
                    .any(|lot| lot.site == site && lot.units > 0)
            })
    };
    let mut wallets = Vec::new();
    for (site, fees) in problem.sites.iter().enumerate() {
        let (sells, buys) = (uses(site, Side::Sell), uses(site, Side::Buy));
        if fees.balance_reusable && (sells || buys) {
            wallets.push(wallet_of(site, fees, sells, buys));
        } else {
            wallets.extend(sells.then(|| wallet_of(site, fees, true, false)));
            wallets.extend(buys.then(|| wallet_of(site, fees, false, true)));
        }
    }
    wallets
}

fn wallet_of(site: usize, fees: &FeeProfile, sells: bool, buys: bool) -> Wallet {
    let share = |bps| rate(bps) as f64 / FULL_RATE as f64;
    let payable = smallest_payable(fees);
    Wallet {
        site,
        sells,
        buys,
        payout_slope: payable.map_or(0.0, |_| 1.0 - share(fees.payout_bps)),
        payout_fixed: payable.map_or(0.0, |_| fixed(fees.payout_fixed_cents) as f64),
        deposit_slope: 1.0 + share(fees.deposit_bps),
        deposit_fixed: fixed(fees.deposit_fixed_cents) as f64,
        smallest_payable: payable.map(|cents| cents as f64),
        smallest_order: fixed(fees.purchase_min_cents),
        undecided_weights: (0.0, 0.0),
    }
}

fn lots_by_wallet(item: &Item, wallets: &[Wallet]) -> Vec<WalletLot> {
    let sells = item.side == Side::Sell;
    let mut lots: Vec<WalletLot> = item
        .lots
        .iter()
        .enumerate()
        .filter_map(|(source, lot)| {
            let wallet = wallets.iter().position(|wallet| {
                wallet.site == lot.site && if sells { wallet.sells } else { wallet.buys }
            })?;
            Some(WalletLot {
                side: item.side,
                wallet,
                unit_cents: lot.unit_cents,
                units: lot.units,
                source,
            })
        })
        .collect();
    lots.sort_by_key(|lot| {
        (
            lot.wallet,
            if sells {
                -lot.unit_cents
            } else {
                lot.unit_cents
            },
        )
    });
    let mut current = usize::MAX;
    let mut room = 0;
    for lot in &mut lots {
        if lot.wallet != current {
            current = lot.wallet;
            room = item.quantity;
        }
        lot.units = lot.units.min(room);
        room -= lot.units;
    }
    lots.retain(|lot| lot.units > 0);
    lots
}

fn limit_undecided_weights(
    wallets: &mut [Wallet],
    demands: &[Demand],
    lots: &[WalletLot],
    problem: &Problem,
) {
    let wallet_sites: Vec<usize> = wallets.iter().map(|wallet| wallet.site).collect();
    let mut largest_sales = vec![0; wallets.len()];
    let mut largest_purchases = vec![0; wallets.len()];
    for demand in demands {
        let totals = match demand.side {
            Side::Sell => &mut largest_sales,
            Side::Buy => &mut largest_purchases,
        };
        for lot in &lots[demand.lots.clone()] {
            totals[lot.wallet] += lot.unit_cents * Cents::from(lot.units);
        }
    }
    let wallets_at = |site: usize| wallet_sites.iter().filter(|other| **other == site).count();
    for (index, wallet) in wallets.iter_mut().enumerate() {
        let own_penalty = if wallets_at(wallet.site) == 1 {
            let extra = problem.extra_penalties.get(wallet.site);
            (problem.site_penalty + extra.copied().unwrap_or_default()) as f64
        } else {
            0.0
        };
        let lowest_payout =
            wallet.payout_slope - (wallet.payout_fixed + own_penalty) / largest_sales[index] as f64;
        let highest_deposit = wallet.deposit_slope
            + (wallet.deposit_fixed + own_penalty) / largest_purchases[index] as f64;
        let lowest_payout = lowest_payout.max(0.0);
        wallet.undecided_weights = match (wallet.sells, wallet.buys) {
            (true, true) => (lowest_payout, highest_deposit),
            (true, false) => (lowest_payout, lowest_payout),
            _ => (highest_deposit, highest_deposit),
        };
    }
}

fn cost_above_any_plan(problem: &Problem, demands: &[Demand], lots: &[WalletLot]) -> f64 {
    let traded: f64 = demands
        .iter()
        .map(|demand| {
            let dearest = lots[demand.lots.clone()]
                .iter()
                .map(|lot| lot.unit_cents)
                .max();
            dearest.unwrap_or(0) as f64 * f64::from(demand.quantity)
        })
        .sum();
    let fixed_costs: f64 = problem
        .sites
        .iter()
        .map(|fees| {
            let fees = fixed(fees.payout_fixed_cents) + fixed(fees.deposit_fixed_cents);
            (fees + problem.site_penalty) as f64
        })
        .sum();
    let extra: Cents = problem.extra_penalties.iter().sum();
    2.0 * (traded + fixed_costs + extra as f64) + 1.0
}
