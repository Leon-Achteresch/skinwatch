use std::cmp::Ordering;
use std::collections::BinaryHeap;
use std::time::{Duration, Instant};

use skinwatch_core::types::Cents;

use super::climb::{drop_worthless_sales, move_units, starting_assignments};
use super::ledger::{Ledger, Rating};
use super::model::{Assignment, Model};
use super::relaxation::{Mode, Region, Relaxation, Relaxed, Split};

const MAX_WORK: u64 = 180_000_000;
const EMERGENCY_STOP: Duration = Duration::from_secs(10);
const MAX_SITE_SETS: usize = 20_000;
const ROUNDING_TOLERANCE: f64 = 1e-6;
const RELATIVE_TOLERANCE: f64 = 1e-14;

struct Node {
    region: Region,
    weights: Vec<f64>,
    bound: f64,
    is_tight: bool,
    created: u64,
}

impl Ord for Node {
    fn cmp(&self, other: &Self) -> Ordering {
        self.bound
            .total_cmp(&other.bound)
            .then(other.created.cmp(&self.created))
    }
}

impl PartialOrd for Node {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for Node {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}

impl Eq for Node {}

pub struct Outcome {
    pub assignment: Assignment,
    pub proven_optimal: bool,
    pub gap_cents: Cents,
}

pub struct Search<'m> {
    model: &'m Model<'m>,
    best: Ledger<'m>,
    best_rating: Rating,
    open: BinaryHeap<Node>,
    created: u64,
    work: u64,
    started: Instant,
}

impl<'m> Search<'m> {
    pub fn new(model: &'m Model<'m>) -> Self {
        let nothing = Ledger::new(model, vec![0; model.lots.len()]);
        Self {
            model,
            best_rating: nothing.rating(),
            best: nothing,
            open: BinaryHeap::new(),
            created: 0,
            work: 0,
            started: Instant::now(),
        }
    }

    pub fn run(mut self) -> Outcome {
        for assignment in starting_assignments(self.model) {
            self.offer(assignment);
        }
        self.open_site_sets();
        let bound = self.close_gap();
        drop_worthless_sales(self.model, &mut self.best);
        let gap = bound.map_or(0.0, |bound| bound - self.best_value());
        let more_purchases_possible = gap >= self.model.missing_cost;
        Outcome {
            proven_optimal: bound.is_none(),
            gap_cents: if more_purchases_possible {
                0
            } else {
                gap as Cents
            },
            assignment: self.best.assignment,
        }
    }

    fn close_gap(&mut self) -> Option<f64> {
        while let Some(node) = self.open.pop() {
            if node.bound < self.improvement() {
                return None;
            }
            if self.work > MAX_WORK || self.started.elapsed() > EMERGENCY_STOP {
                return Some(node.bound);
            }
            if node.is_tight {
                self.branch(node);
            } else {
                self.tighten(node);
            }
        }
        None
    }

    fn open_site_sets(&mut self) {
        let sites = self.model.site_count();
        let chosen = self.model.max_sites.min(sites);
        if combinations(sites, chosen).is_some_and(|sets| sets <= MAX_SITE_SETS) {
            for_each_subset(sites, chosen, &mut |open_sites| self.open_root(open_sites));
        } else {
            self.open_root(&vec![true; sites]);
        }
    }

    fn open_root(&mut self, open_sites: &[bool]) {
        let modes = self.model.wallets.iter().map(|wallet| {
            if open_sites[wallet.site] {
                Mode::Undecided
            } else {
                Mode::Closed
            }
        });
        let region = Region {
            modes: modes.collect(),
            ranges: Vec::new(),
        };
        let wallets = &self.model.wallets;
        let starts: [Vec<f64>; 3] = [
            wallets
                .iter()
                .map(|wallet| wallet.undecided_weights.0)
                .collect(),
            vec![1.0; wallets.len()],
            wallets
                .iter()
                .map(|wallet| wallet.undecided_weights.1)
                .collect(),
        ];
        let tightest = starts
            .iter()
            .filter_map(|weights| Relaxation::new(self.model, &region, weights))
            .map(|relaxation| (relaxation.solve().bound, relaxation))
            .min_by(|a, b| a.0.total_cmp(&b.0));
        if let Some((bound, relaxation)) = tightest {
            self.work += starts.len() as u64 * relaxation.work;
            self.open_node(region, relaxation.weights().to_vec(), bound, false);
        }
    }

    fn open_node(&mut self, region: Region, weights: Vec<f64>, bound: f64, is_tight: bool) {
        if bound >= self.improvement() {
            self.created += 1;
            self.open.push(Node {
                region,
                weights,
                bound,
                is_tight,
                created: self.created,
            });
        }
    }

    fn tighten(&mut self, mut node: Node) {
        if !self.close_sites_over_limit(&mut node.region) {
            return;
        }
        let Some(mut relaxation) = Relaxation::new(self.model, &node.region, &node.weights) else {
            return;
        };
        let relaxed = relaxation.tighten(self.improvement());
        self.work += relaxation.work;
        self.offer(relaxed.assignment);
        let bound = relaxed.bound.min(node.bound);
        self.open_node(node.region, relaxation.weights().to_vec(), bound, true);
    }

    fn close_sites_over_limit(&self, region: &mut Region) -> bool {
        let mut in_use = vec![false; self.model.site_count()];
        for (mode, wallet) in region.modes.iter().zip(&self.model.wallets) {
            in_use[wallet.site] |= mode.is_in_use();
        }
        let used = in_use.iter().filter(|used| **used).count();
        if used == self.model.max_sites {
            for (mode, wallet) in region.modes.iter_mut().zip(&self.model.wallets) {
                if *mode == Mode::Undecided && !in_use[wallet.site] {
                    *mode = Mode::Closed;
                }
            }
        }
        used <= self.model.max_sites
    }

    fn branch(&mut self, node: Node) {
        let Some(relaxation) = Relaxation::new(self.model, &node.region, &node.weights) else {
            return;
        };
        self.work += relaxation.work;
        let relaxed = relaxation.solve();
        if let Some(wallet) = self.least_certain_wallet(&node, &relaxation, &relaxed) {
            for mode in self.possible_modes(wallet) {
                let mut region = node.region.clone();
                region.modes[wallet] = mode;
                self.open_node(region, node.weights.clone(), node.bound, false);
            }
        } else if let Some(split) = self.closest_split(&node, &relaxation, &relaxed) {
            for range in [split.below, split.above] {
                let mut region = node.region.clone();
                region.ranges.push(range);
                self.open_node(region, node.weights.clone(), node.bound, false);
            }
        }
    }

    fn least_certain_wallet(
        &self,
        node: &Node,
        relaxation: &Relaxation,
        relaxed: &Relaxed,
    ) -> Option<usize> {
        let ledger = Ledger::new(self.model, relaxed.assignment.clone());
        let over_limit = ledger.rating().sites_over_limit.0 > 0;
        let mut is_used = vec![false; self.model.wallets.len()];
        for (lot, &units) in self.model.lots.iter().zip(&relaxed.assignment) {
            is_used[lot.wallet] |= units > 0;
        }
        let doubt = |wallet: usize| {
            let balance = relaxed.balances[wallet];
            let over_limit = if over_limit {
                1.0 + 1e-3 * balance.abs() as f64
            } else {
                0.0
            };
            let small_order = if ledger.has_small_order(self.model.wallets[wallet].site) {
                1.0
            } else {
                0.0
            };
            relaxation.overestimate(wallet, balance)
                + self.model.site_penalty as f64
                + over_limit
                + small_order
        };
        (0..self.model.wallets.len())
            .filter(|&wallet| node.region.modes[wallet] == Mode::Undecided && is_used[wallet])
            .map(|wallet| (wallet, doubt(wallet)))
            .filter(|(_, doubt)| *doubt > ROUNDING_TOLERANCE)
            .max_by(|a, b| a.1.total_cmp(&b.1).then(b.0.cmp(&a.0)))
            .map(|(wallet, _)| wallet)
    }

    fn possible_modes(&self, wallet: usize) -> Vec<Mode> {
        let terms = &self.model.wallets[wallet];
        let mut modes = vec![Mode::Closed];
        if terms.sells && terms.smallest_payable.is_some() {
            modes.push(Mode::PaysOut);
        }
        if terms.buys {
            modes.push(Mode::PaysIn);
        }
        if terms.sells && terms.buys {
            modes.push(Mode::Even);
        }
        modes
    }

    fn closest_split(
        &self,
        node: &Node,
        relaxation: &Relaxation,
        relaxed: &Relaxed,
    ) -> Option<Split> {
        let open_wallets =
            (0..self.model.wallets.len()).filter(|&w| node.region.modes[w] != Mode::Closed);
        let (uncertain, exact): (Vec<usize>, Vec<usize>) = open_wallets.partition(|&wallet| {
            relaxation.overestimate(wallet, relaxed.balances[wallet]) > ROUNDING_TOLERANCE
        });
        [uncertain, exact].iter().find_map(|wallets| {
            wallets
                .iter()
                .filter_map(|&wallet| relaxation.closest_split(wallet))
                .min_by(|a, b| a.regret.total_cmp(&b.regret))
        })
    }

    fn offer(&mut self, assignment: Assignment) {
        let mut ledger = Ledger::new(self.model, assignment);
        if ledger.rating() > self.best_rating {
            move_units(self.model, &mut ledger);
            self.best_rating = ledger.rating();
            self.best = ledger;
        }
    }

    fn best_value(&self) -> f64 {
        let missing = self.best_rating.score.missing_purchases.0 as f64;
        self.best_rating.score.value as f64 - missing * self.model.missing_cost
    }

    fn improvement(&self) -> f64 {
        let tolerance = ROUNDING_TOLERANCE + self.model.missing_cost * RELATIVE_TOLERANCE;
        self.best_value() + 1.0 - tolerance
    }
}

fn combinations(from: usize, choose: usize) -> Option<usize> {
    (0..choose.min(from - choose)).try_fold(1usize, |sets, step| {
        Some(sets.checked_mul(from - step)? / (step + 1))
    })
}

fn for_each_subset(sites: usize, choose: usize, visit: &mut impl FnMut(&[bool])) {
    fn extend(chosen: &mut Vec<bool>, sites: usize, left: usize, visit: &mut impl FnMut(&[bool])) {
        if left == 0 {
            let start = chosen.len();
            chosen.resize(sites, false);
            visit(chosen);
            chosen.truncate(start);
            return;
        }
        if sites - chosen.len() < left {
            return;
        }
        for is_open in [true, false] {
            chosen.push(is_open);
            extend(chosen, sites, left - usize::from(is_open), visit);
            chosen.pop();
        }
    }
    extend(&mut Vec::with_capacity(sites), sites, choose, visit);
}
