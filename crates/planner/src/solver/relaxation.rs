use skinwatch_core::types::{Cents, Side};

use super::model::{Assignment, Model};

const LARGEST_WEIGHT: f64 = 2.0;
const SMALLEST_WEIGHT_CHANGE: f64 = 1e-9;
const SMALLEST_PROGRESS: f64 = 0.5;
const MAX_SWEEPS: usize = 4;
const SETUP_WORK: u64 = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Undecided,
    Closed,
    PaysOut,
    PaysIn,
    Even,
}

impl Mode {
    pub fn is_in_use(self) -> bool {
        matches!(self, Mode::PaysOut | Mode::PaysIn | Mode::Even)
    }
}

#[derive(Clone, Copy)]
pub struct UnitRange {
    pub item: usize,
    pub wallet: usize,
    pub min: u32,
    pub max: u32,
}

#[derive(Clone)]
pub struct Region {
    pub modes: Vec<Mode>,
    pub ranges: Vec<UnitRange>,
}

impl Region {
    fn units_allowed(&self, item: usize, wallet: usize) -> (u32, u32) {
        self.ranges
            .iter()
            .rev()
            .find(|range| range.item == item && range.wallet == wallet)
            .map_or((0, u32::MAX), |range| (range.min, range.max))
    }
}

#[derive(Clone, Copy)]
struct Choice {
    lot: usize,
    wallet: usize,
    units: u32,
    forced: bool,
    gain: f64,
    score: f64,
}

pub struct Relaxed {
    pub bound: f64,
    pub assignment: Assignment,
    pub balances: Vec<Cents>,
}

pub struct Split {
    pub regret: f64,
    pub below: UnitRange,
    pub above: UnitRange,
}

pub struct Relaxation<'m> {
    model: &'m Model<'m>,
    modes: Vec<Mode>,
    pays_penalty: Vec<bool>,
    choices: Vec<Vec<Choice>>,
    weights: Vec<f64>,
    pub work: u64,
}

impl<'m> Relaxation<'m> {
    pub fn new(model: &'m Model<'m>, region: &Region, weights: &[f64]) -> Option<Self> {
        let mut choices = Vec::with_capacity(model.demands.len());
        for item in 0..model.demands.len() {
            choices.push(choices_of(model, region, item)?);
        }
        for (wallet, terms) in model.wallets.iter().enumerate() {
            let is_impossible = terms.smallest_order > 0
                && largest_order(model, &choices, wallet) < terms.smallest_order;
            if is_impossible && !close_purchases(model, region, &mut choices, wallet) {
                return None;
            }
        }
        let mut relaxation = Self {
            model,
            modes: region.modes.clone(),
            pays_penalty: first_used_wallets(model, &region.modes),
            choices,
            weights: Vec::new(),
            work: 0,
        };
        relaxation.work = SETUP_WORK + relaxation.choice_count();
        relaxation.weights = (0..weights.len())
            .map(|wallet| {
                let (low, high) = relaxation.allowed_weights(wallet);
                weights[wallet].clamp(low, high)
            })
            .collect();
        for choices in &mut relaxation.choices {
            rank(choices, &relaxation.weights);
        }
        Some(relaxation)
    }

    pub fn weights(&self) -> &[f64] {
        &self.weights
    }

    pub fn tighten(&mut self, enough: f64) -> Relaxed {
        let mut relaxed = self.solve();
        for _ in 0..MAX_SWEEPS {
            if relaxed.bound < enough || !self.improve_every_weight() {
                break;
            }
            let previous = relaxed.bound;
            relaxed = self.solve();
            if previous - relaxed.bound < SMALLEST_PROGRESS {
                break;
            }
        }
        relaxed
    }

    pub fn solve(&self) -> Relaxed {
        let mut assignment = vec![0; self.model.lots.len()];
        let mut balances = vec![0; self.weights.len()];
        let mut bound: f64 = (0..self.weights.len())
            .map(|wallet| self.constant(wallet))
            .sum();
        for (item, demand) in self.model.demands.iter().enumerate() {
            let mut open = demand.quantity;
            for (choice, units) in self.filled(item).filter(|(_, units)| *units > 0) {
                open -= units;
                assignment[choice.lot] += units;
                bound += f64::from(units) * self.weights[choice.wallet] * choice.gain;
                balances[choice.wallet] += choice.gain as Cents * Cents::from(units);
            }
            bound += f64::from(open) * self.leftover_score(item);
        }
        Relaxed {
            bound,
            assignment,
            balances,
        }
    }

    fn filled(&self, item: usize) -> impl Iterator<Item = (&Choice, u32)> {
        let mut open = self.model.demands[item].quantity;
        self.choices[item].iter().map(move |choice| {
            let units = if self.is_worthwhile(item, choice) {
                choice.units.min(open)
            } else {
                0
            };
            open -= units;
            (choice, units)
        })
    }

    pub fn overestimate(&self, wallet: usize, balance: Cents) -> f64 {
        let promised = self.weights[wallet] * balance as f64 + self.constant(wallet);
        promised - self.model.wallet_cash(wallet, balance) as f64
    }

    pub fn closest_split(&self, wallet: usize) -> Option<Split> {
        (0..self.choices.len())
            .filter_map(|item| self.split(item, wallet))
            .min_by(|a, b| a.regret.total_cmp(&b.regret))
    }

    fn split(&self, item: usize, wallet: usize) -> Option<Split> {
        let filled: Vec<(&Choice, u32)> = self.filled(item).collect();
        let here = || filled.iter().filter(|(choice, _)| choice.wallet == wallet);
        let min: u32 = here()
            .filter(|(choice, _)| choice.forced)
            .map(|(choice, _)| choice.units)
            .sum();
        let max: u32 = here().map(|(choice, _)| choice.units).sum();
        if min == max {
            return None;
        }
        let used: u32 = here().map(|(_, units)| units).sum();
        let (regret, first_above) = if used > min {
            (self.regret_of_one_unit_less(item, wallet, &filled), used)
        } else {
            (
                self.regret_of_one_unit_more(item, wallet, &filled),
                used + 1,
            )
        };
        let range = |min, max| UnitRange {
            item,
            wallet,
            min,
            max,
        };
        Some(Split {
            regret,
            below: range(min, first_above - 1),
            above: range(first_above, max),
        })
    }

    fn regret_of_one_unit_less(
        &self,
        item: usize,
        wallet: usize,
        filled: &[(&Choice, u32)],
    ) -> f64 {
        let weakest_here = weakest_used(filled, |choice| choice.wallet == wallet);
        let next_elsewhere = best_unused(filled, |choice| choice.wallet != wallet);
        let leftover = self.leftover_score(item);
        weakest_here.unwrap_or(leftover) - next_elsewhere.unwrap_or(leftover).max(leftover)
    }

    fn regret_of_one_unit_more(
        &self,
        item: usize,
        wallet: usize,
        filled: &[(&Choice, u32)],
    ) -> f64 {
        let leftover = self.leftover_score(item);
        let next_here = best_unused(filled, |choice| choice.wallet == wallet).unwrap_or(leftover);
        let used: u32 = filled.iter().map(|(_, units)| units).sum();
        if used < self.model.demands[item].quantity {
            leftover - next_here
        } else {
            weakest_used(filled, |_| true).unwrap_or(f64::INFINITY) - next_here
        }
    }

    fn improve_every_weight(&mut self) -> bool {
        let mut improved = false;
        for wallet in 0..self.weights.len() {
            if self.modes[wallet] == Mode::Closed {
                continue;
            }
            self.work += self.choice_count();
            let weight = self.best_weight(wallet);
            if (weight - self.weights[wallet]).abs() > SMALLEST_WEIGHT_CHANGE {
                self.set_weight(wallet, weight);
                improved = true;
            }
        }
        improved
    }

    fn choice_count(&self) -> u64 {
        self.choices
            .iter()
            .map(|choices| choices.len() as u64)
            .sum()
    }

    fn set_weight(&mut self, wallet: usize, weight: f64) {
        self.weights[wallet] = weight;
        for choices in &mut self.choices {
            if choices.iter().any(|choice| choice.wallet == wallet) {
                rank(choices, &self.weights);
            }
        }
    }

    fn best_weight(&self, wallet: usize) -> f64 {
        let (low, high) = self.allowed_weights(wallet);
        if high - low < SMALLEST_WEIGHT_CHANGE {
            return low;
        }
        let mut slope = self.constant_slope(wallet);
        let mut bends: Vec<(f64, f64)> = Vec::new();
        for item in 0..self.choices.len() {
            slope += self.slope_and_bends(item, wallet, (low, high), &mut bends);
        }
        bends.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut weight = low;
        for (bend, slope_change) in bends {
            if slope >= 0.0 {
                return weight;
            }
            slope += slope_change;
            weight = bend;
        }
        if slope >= 0.0 { weight } else { high }
    }

    fn slope_and_bends(
        &self,
        item: usize,
        wallet: usize,
        (low, high): (f64, f64),
        bends: &mut Vec<(f64, f64)>,
    ) -> f64 {
        let mut own = self.choices[item]
            .iter()
            .filter(|choice| choice.wallet == wallet)
            .peekable();
        if own.peek().is_none() {
            return 0.0;
        }
        let mut rivals = self.rivals_weakest_first(item, wallet).into_iter();
        let mut rival = rivals.next();
        let mut slope = 0.0;
        for choice in own {
            let mut units = choice.units;
            while units > 0 {
                let Some((score, rival_units)) = rival.as_mut() else {
                    return slope;
                };
                let swapped = units.min(*rival_units);
                let change = choice.gain * f64::from(swapped);
                if choice.forced {
                    slope += change;
                } else if score.is_infinite() {
                    return slope;
                } else {
                    let bend = *score / choice.gain;
                    let chosen_at_low = if choice.gain > 0.0 {
                        bend <= low
                    } else {
                        bend > low
                    };
                    if chosen_at_low {
                        slope += change;
                    }
                    if low < bend && bend < high {
                        bends.push((bend, change.abs()));
                    }
                }
                units -= swapped;
                *rival_units -= swapped;
                if *rival_units == 0 {
                    rival = rivals.next();
                }
            }
        }
        slope
    }

    fn rivals_weakest_first(&self, item: usize, wallet: usize) -> Vec<(f64, u32)> {
        let mut open = self.model.demands[item].quantity;
        let mut rivals = Vec::with_capacity(self.choices[item].len() + 1);
        for choice in self.choices[item]
            .iter()
            .filter(|choice| choice.wallet != wallet)
        {
            if open == 0 || !self.is_worthwhile(item, choice) {
                break;
            }
            let units = choice.units.min(open);
            open -= units;
            rivals.push((choice.score, units));
        }
        if open > 0 {
            rivals.push((self.leftover_score(item), open));
        }
        rivals.reverse();
        rivals
    }

    fn is_worthwhile(&self, item: usize, choice: &Choice) -> bool {
        choice.score > self.leftover_score(item)
    }

    fn leftover_score(&self, item: usize) -> f64 {
        match self.model.demands[item].side {
            Side::Sell => 0.0,
            Side::Buy => -self.model.missing_cost,
        }
    }

    fn allowed_weights(&self, wallet: usize) -> (f64, f64) {
        let terms = &self.model.wallets[wallet];
        match self.modes[wallet] {
            Mode::Undecided => terms.undecided_weights,
            Mode::Closed => (1.0, 1.0),
            Mode::PaysOut => (terms.payout_slope, LARGEST_WEIGHT),
            Mode::PaysIn => (0.0, terms.deposit_slope),
            Mode::Even => (0.0, LARGEST_WEIGHT),
        }
    }

    fn constant(&self, wallet: usize) -> f64 {
        let terms = &self.model.wallets[wallet];
        let weight = self.weights[wallet];
        let penalty = if self.pays_penalty[wallet] {
            self.model.site_penalty as f64
        } else {
            0.0
        };
        match self.modes[wallet] {
            Mode::Undecided | Mode::Closed => 0.0,
            Mode::PaysOut => {
                let least = terms.smallest_payable.unwrap_or(0.0);
                -terms.payout_fixed - (weight - terms.payout_slope) * least - penalty
            }
            Mode::PaysIn => {
                let least = terms.smallest_shortfall();
                -terms.deposit_fixed - (terms.deposit_slope - weight) * least - penalty
            }
            Mode::Even => -penalty,
        }
    }

    fn constant_slope(&self, wallet: usize) -> f64 {
        match self.modes[wallet] {
            Mode::PaysOut => -self.model.wallets[wallet].smallest_payable.unwrap_or(0.0),
            Mode::PaysIn => self.model.wallets[wallet].smallest_shortfall(),
            Mode::Undecided | Mode::Closed | Mode::Even => 0.0,
        }
    }
}

fn weakest_used(filled: &[(&Choice, u32)], belongs: impl Fn(&Choice) -> bool) -> Option<f64> {
    let is_movable = |choice: &Choice, units: u32| units > 0 && !choice.forced && belongs(choice);
    filled
        .iter()
        .rev()
        .find(|(choice, units)| is_movable(choice, *units))
        .map(|(choice, _)| choice.score)
}

fn best_unused(filled: &[(&Choice, u32)], belongs: impl Fn(&Choice) -> bool) -> Option<f64> {
    filled
        .iter()
        .find(|(choice, units)| *units < choice.units && belongs(choice))
        .map(|(choice, _)| choice.score)
}

fn choices_of(model: &Model, region: &Region, item: usize) -> Option<Vec<Choice>> {
    let demand = &model.demands[item];
    let sign = if demand.side == Side::Sell { 1.0 } else { -1.0 };
    let mut choices = Vec::with_capacity(demand.lots.len());
    let mut forced_units = 0;
    let mut current = usize::MAX;
    let (mut forced_left, mut free_left) = (0, 0);
    for lot in demand.lots.clone() {
        let terms = model.lots[lot];
        if terms.wallet != current {
            current = terms.wallet;
            let (min, max) = region.units_allowed(item, current);
            if min > 0 && region.modes[current] == Mode::Closed {
                return None;
            }
            (forced_left, free_left) = (min, max - min);
            forced_units += min;
        }
        if region.modes[current] == Mode::Closed {
            continue;
        }
        let forced = terms.units.min(forced_left);
        let free = (terms.units - forced).min(free_left);
        forced_left -= forced;
        free_left -= free;
        for (units, forced) in [(forced, true), (free, false)] {
            if units > 0 {
                let gain = sign * terms.unit_cents as f64;
                choices.push(Choice {
                    lot,
                    wallet: current,
                    units,
                    forced,
                    gain,
                    score: 0.0,
                });
            }
        }
    }
    (forced_units <= demand.quantity).then_some(choices)
}

fn largest_order(model: &Model, choices: &[Vec<Choice>], wallet: usize) -> Cents {
    let purchases = model.demands.iter().zip(choices);
    purchases
        .filter(|(demand, _)| demand.side == Side::Buy)
        .map(|(demand, choices)| {
            let (here, elsewhere): (Vec<&Choice>, Vec<&Choice>) =
                choices.iter().partition(|choice| choice.wallet == wallet);
            let forced = elsewhere.iter().filter(|choice| choice.forced);
            let mut open = demand.quantity - forced.map(|choice| choice.units).sum::<u32>();
            let mut spent = 0;
            for choice in here.iter().rev() {
                let units = choice.units.min(open);
                open -= units;
                spent += model.lots[choice.lot].unit_cents * Cents::from(units);
            }
            spent
        })
        .sum()
}

fn close_purchases(
    model: &Model,
    region: &Region,
    choices: &mut [Vec<Choice>],
    wallet: usize,
) -> bool {
    let must_buy = region.modes[wallet] == Mode::PaysIn && !model.wallets[wallet].sells;
    let mut can_close = !must_buy;
    for (demand, choices) in model.demands.iter().zip(choices) {
        if demand.side == Side::Buy {
            can_close &= !choices
                .iter()
                .any(|choice| choice.wallet == wallet && choice.forced);
            choices.retain(|choice| choice.wallet != wallet);
        }
    }
    can_close
}

fn rank(choices: &mut [Choice], weights: &[f64]) {
    for choice in choices.iter_mut() {
        let score = weights[choice.wallet] * choice.gain;
        choice.score = if choice.forced { f64::INFINITY } else { score };
    }
    choices.sort_by(|a, b| b.score.total_cmp(&a.score).then(a.lot.cmp(&b.lot)));
}

fn first_used_wallets(model: &Model, modes: &[Mode]) -> Vec<bool> {
    let mut last_site = None;
    modes
        .iter()
        .zip(&model.wallets)
        .map(|(mode, wallet)| {
            let is_first = mode.is_in_use() && last_site != Some(wallet.site);
            if is_first {
                last_site = Some(wallet.site);
            }
            is_first
        })
        .collect()
}
