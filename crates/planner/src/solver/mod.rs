mod climb;
mod ledger;
mod model;
mod relaxation;
mod search;

use skinwatch_core::types::{Cents, FeeProfile, Side};

#[derive(Debug, Clone)]
pub struct Problem {
    pub sites: Vec<FeeProfile>,
    pub items: Vec<Item>,
    pub max_sites: Option<usize>,
    pub site_penalty: Cents,
    pub extra_penalties: Vec<Cents>,
}

#[derive(Debug, Clone)]
pub struct Item {
    pub side: Side,
    pub quantity: u32,
    pub lots: Vec<Lot>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lot {
    pub site: usize,
    pub unit_cents: Cents,
    pub units: u32,
}

pub struct Solution {
    pub units: Vec<Vec<u32>>,
    pub proven_optimal: bool,
    pub gap_cents: Cents,
}

pub fn solve(problem: &Problem) -> Solution {
    let model = model::Model::new(problem);
    let search::Outcome {
        assignment,
        proven_optimal,
        gap_cents,
    } = search::Search::new(&model).run();
    Solution {
        units: model.units_per_item(&assignment),
        proven_optimal,
        gap_cents,
    }
}

#[cfg(test)]
mod tests;
