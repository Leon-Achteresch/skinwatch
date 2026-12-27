use std::cmp::Reverse;

use skinwatch_core::types::Side;

use super::ledger::{Ledger, Rating};
use super::model::{Assignment, Demand, Model};
use super::relaxation::{Mode, Region, Relaxation};

const MAX_LEVEL_STEPS: usize = 60;
const MAX_MOVE_ROUNDS: usize = 30;

#[derive(Clone, Copy, PartialEq)]
enum Level {
    Closed,
    AtPayout,
    AtFaceValue,
    AtDeposit,
}

const OPEN_LEVELS: [Level; 3] = [Level::AtPayout, Level::AtFaceValue, Level::AtDeposit];
const ALL_LEVELS: [Level; 4] = [
    Level::Closed,
    Level::AtPayout,
    Level::AtFaceValue,
    Level::AtDeposit,
];

pub fn starting_assignments(model: &Model) -> Vec<Assignment> {
    OPEN_LEVELS
        .iter()
        .map(|&level| climb_levels(model, vec![level; model.wallets.len()]))
        .collect()
}

fn climb_levels(model: &Model, mut levels: Vec<Level>) -> Assignment {
    let (mut best, mut best_rating) = assign_at(model, &levels);
    for _ in 0..MAX_LEVEL_STEPS {
        let mut next = None;
        for wallet in 0..levels.len() {
            let current = levels[wallet];
            for level in ALL_LEVELS.into_iter().filter(|level| *level != current) {
                levels[wallet] = level;
                let (assignment, rating) = assign_at(model, &levels);
                if rating > best_rating {
                    (best, best_rating) = (assignment, rating);
                    next = Some((wallet, level));
                }
            }
            levels[wallet] = current;
        }
        let Some((wallet, level)) = next else { break };
        levels[wallet] = level;
    }
    best
}

fn assign_at(model: &Model, levels: &[Level]) -> (Assignment, Rating) {
    let modes = levels.iter().map(|level| match level {
        Level::Closed => Mode::Closed,
        _ => Mode::Undecided,
    });
    let weights: Vec<f64> = levels
        .iter()
        .zip(&model.wallets)
        .map(|(level, wallet)| match level {
            Level::AtPayout => wallet.payout_slope,
            Level::AtDeposit => wallet.deposit_slope,
            Level::Closed | Level::AtFaceValue => 1.0,
        })
        .collect();
    let region = Region {
        modes: modes.collect(),
        ranges: Vec::new(),
    };
    let assignment = Relaxation::new(model, &region, &weights).map_or_else(
        || vec![0; model.lots.len()],
        |relaxation| relaxation.solve().assignment,
    );
    let ledger = Ledger::new(model, assignment);
    let rating = ledger.rating();
    (ledger.assignment, rating)
}

pub fn move_units(model: &Model, ledger: &mut Ledger) {
    let mut rating = ledger.rating();
    for _ in 0..MAX_MOVE_ROUNDS {
        let before = rating;
        for demand in &model.demands {
            move_units_of(model, demand, ledger, &mut rating);
        }
        if rating == before {
            break;
        }
    }
}

fn move_units_of(model: &Model, demand: &Demand, ledger: &mut Ledger, rating: &mut Rating) {
    for from in demand.lots.clone().map(Some).chain([None]) {
        for to in demand.lots.clone().filter(|to| Some(*to) != from) {
            let placed: u32 = ledger.assignment[demand.lots.clone()].iter().sum();
            let movable = from.map_or(demand.quantity - placed, |lot| ledger.assignment[lot]);
            let most = movable.min(model.lots[to].units - ledger.assignment[to]);
            for units in [most, 1] {
                if (1..=most).contains(&units) && keep_better_move(ledger, from, to, units, rating)
                {
                    break;
                }
            }
        }
    }
}

fn keep_better_move(
    ledger: &mut Ledger,
    from: Option<usize>,
    to: usize,
    units: u32,
    rating: &mut Rating,
) -> bool {
    if let Some(from) = from {
        ledger.remove(from, units);
    }
    ledger.add(to, units);
    let moved = ledger.rating();
    if moved > *rating {
        *rating = moved;
        return true;
    }
    ledger.remove(to, units);
    if let Some(from) = from {
        ledger.add(from, units);
    }
    false
}

pub fn drop_worthless_sales(model: &Model, ledger: &mut Ledger) {
    let worth = |ledger: &Ledger| {
        let score = ledger.rating().score;
        (score.missing_purchases, score.value)
    };
    let full_worth = worth(ledger);
    let mut sold: Vec<usize> = (0..model.lots.len())
        .filter(|&lot| model.lots[lot].side == Side::Sell && ledger.assignment[lot] > 0)
        .collect();
    sold.sort_by_key(|&lot| Reverse(model.lots[lot].unit_cents));
    for lot in sold {
        let (mut fewest, mut enough) = (0, ledger.assignment[lot]);
        while fewest < enough {
            let kept = fewest + (enough - fewest) / 2;
            let dropped = enough - kept;
            ledger.remove(lot, dropped);
            if worth(ledger) >= full_worth {
                enough = kept;
            } else {
                ledger.add(lot, dropped);
                fewest = kept + 1;
            }
        }
    }
}
