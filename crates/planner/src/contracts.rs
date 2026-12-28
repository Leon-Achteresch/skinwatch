use skinwatch_core::types::Cents;

const BORDERS: [(f64, &str); 5] = [
    (0.07, "Factory New"),
    (0.15, "Minimal Wear"),
    (0.38, "Field-Tested"),
    (0.45, "Well-Worn"),
    (f64::INFINITY, "Battle-Scarred"),
];
const CLOSE: f64 = 0.005;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FloatRange {
    pub min: f64,
    pub max: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ContractInput {
    pub float_value: f64,
    pub range: FloatRange,
    pub outcomes: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ContractChance {
    pub outcome: usize,
    pub float_value: f64,
    pub chance: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ContractResult {
    pub expected: Cents,
    pub win_chance: f64,
}

impl FloatRange {
    fn share(&self, float_value: f64) -> f64 {
        let width = self.max - self.min;
        if width <= 0.0 {
            return 0.0;
        }
        ((float_value - self.min) / width).clamp(0.0, 1.0)
    }

    fn at(&self, share: f64) -> f64 {
        self.min + share * (self.max - self.min)
    }

    pub fn middle_of(&self, wear: &str) -> f64 {
        let mut low = 0.0;
        for (high, name) in BORDERS {
            if name == wear {
                let (low, high) = (self.min.max(low), self.max.min(high));
                return if low <= high {
                    f64::midpoint(low, high)
                } else {
                    f64::midpoint(self.min, self.max)
                };
            }
            low = high;
        }
        f64::midpoint(self.min, self.max)
    }
}

pub fn wear_at(float_value: f64) -> &'static str {
    let border = BORDERS.iter().find(|(border, _)| float_value < *border);
    border.map_or(BORDERS[4].1, |(_, wear)| wear)
}

pub fn is_near_border(float_value: f64) -> bool {
    BORDERS[..4]
        .iter()
        .any(|(border, _)| (float_value - border).abs() < CLOSE)
}

pub fn average_share(inputs: &[ContractInput]) -> f64 {
    let shares = inputs
        .iter()
        .map(|input| input.range.share(input.float_value));
    shares.sum::<f64>() / inputs.len().max(1) as f64
}

pub fn chances(inputs: &[ContractInput], outcomes: &[FloatRange]) -> Vec<ContractChance> {
    let share = average_share(inputs);
    let mut chances = vec![0.0; outcomes.len()];
    for input in inputs {
        let each = 1.0 / (inputs.len() * input.outcomes.len().max(1)) as f64;
        for outcome in &input.outcomes {
            chances[*outcome] += each;
        }
    }
    chances
        .into_iter()
        .enumerate()
        .filter(|(_, chance)| *chance > 0.0)
        .map(|(outcome, chance)| ContractChance {
            outcome,
            float_value: outcomes[outcome].at(share),
            chance,
        })
        .collect()
}

pub fn result(chances: &[(f64, Option<Cents>)], cost: Cents) -> Option<ContractResult> {
    let mut expected = 0.0;
    let mut win_chance = 0.0;
    for (chance, net) in chances {
        let net = (*net)?;
        expected += chance * net as f64;
        if net > cost {
            win_chance += chance;
        }
    }
    (!chances.is_empty()).then_some(ContractResult {
        expected: (expected - cost as f64).round() as Cents,
        win_chance,
    })
}

pub fn cost_per_hit(chances: &[(f64, Option<Cents>)], wanted: usize, cost: Cents) -> Option<Cents> {
    let chance = chances.get(wanted)?.0;
    let mut others = 0.0;
    for (index, (chance, net)) in chances.iter().enumerate() {
        if index != wanted {
            others += chance * (*net)? as f64;
        }
    }
    (chance > 0.0).then(|| ((cost as f64 - others) / chance).round().max(0.0) as Cents)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FULL: FloatRange = FloatRange { min: 0.0, max: 1.0 };

    fn inputs(groups: &[(usize, &[usize])]) -> Vec<ContractInput> {
        let input = |outcomes: &[usize]| ContractInput {
            float_value: 0.2,
            range: FULL,
            outcomes: outcomes.to_vec(),
        };
        groups
            .iter()
            .flat_map(|(count, outcomes)| vec![input(outcomes); *count])
            .collect()
    }

    fn percent(inputs: &[ContractInput], outcomes: usize) -> Vec<f64> {
        let chances = chances(inputs, &vec![FULL; outcomes]);
        let rounded = |chance: &ContractChance| (chance.chance * 10_000.0).round() / 100.0;
        chances.iter().map(rounded).collect()
    }

    #[test]
    fn every_input_brings_the_same_share_split_over_its_collection() {
        assert_eq!(
            percent(&inputs(&[(9, &[0]), (1, &[1, 2, 3])]), 4),
            [90.0, 3.33, 3.33, 3.33]
        );
        assert_eq!(
            percent(&inputs(&[(6, &[0, 1]), (4, &[2, 3, 4, 5])]), 6),
            [30.0, 30.0, 10.0, 10.0, 10.0, 10.0]
        );
        assert_eq!(percent(&inputs(&[(5, &[1])]), 3), [100.0]);
    }

    #[test]
    fn the_float_depends_on_the_place_inside_each_range() {
        let spectrogram = ContractInput {
            float_value: 0.15,
            range: FloatRange { min: 0.0, max: 0.5 },
            outcomes: vec![0, 1],
        };
        assert!((average_share(std::slice::from_ref(&spectrogram)) - 0.3).abs() < 1e-9);
        let justice = ContractInput {
            float_value: 0.6867,
            range: FULL,
            outcomes: vec![0, 1],
        };
        let outcomes = [
            FULL,
            FloatRange {
                min: 0.0,
                max: 0.84,
            },
        ];
        let found = chances(&vec![justice; 10], &outcomes);
        assert!((found[0].float_value - 0.6867).abs() < 1e-9);
        assert!((found[1].float_value - 0.5768).abs() < 1e-4);
        assert!((found[0].chance - 0.5).abs() < 1e-9);
    }

    #[test]
    fn wears_start_exactly_at_their_borders() {
        for (float, wear) in [
            (0.0, "Factory New"),
            (0.069_9, "Factory New"),
            (0.07, "Minimal Wear"),
            (0.15, "Field-Tested"),
            (0.379_9, "Field-Tested"),
            (0.38, "Well-Worn"),
            (0.45, "Battle-Scarred"),
            (1.0, "Battle-Scarred"),
        ] {
            assert_eq!(wear_at(float), wear, "{float}");
        }
        assert!(is_near_border(0.0749));
        assert!(is_near_border(0.0651));
        assert!(!is_near_border(0.08));
        assert!(!is_near_border(0.0));
    }

    #[test]
    fn an_unknown_float_counts_as_the_middle_of_its_wear() {
        let redline = FloatRange { min: 0.1, max: 0.7 };
        for (wear, middle) in [
            ("Minimal Wear", 0.125),
            ("Field-Tested", 0.265),
            ("Battle-Scarred", 0.575),
            ("Factory New", 0.4),
            ("", 0.4),
        ] {
            assert!((redline.middle_of(wear) - middle).abs() < 1e-9, "{wear}");
        }
    }

    #[test]
    fn expectation_and_win_chance_need_every_price() {
        let known = [(0.5, Some(7_000)), (0.5, Some(400))];
        let found = result(&known, 4_502).unwrap();
        assert_eq!(found.expected, -802);
        assert!((found.win_chance - 0.5).abs() < 1e-9);
        assert_eq!(result(&[(0.5, Some(7_000)), (0.5, None)], 4_502), None);
        assert_eq!(result(&[], 4_502), None);
        assert_eq!(result(&known, 7_000).unwrap().win_chance, 0.0);
    }

    #[test]
    fn building_one_skin_costs_all_tries_minus_the_other_skins() {
        let chances = [(0.25, Some(9_000)), (0.75, Some(1_000))];
        assert_eq!(cost_per_hit(&chances, 0, 4_000), Some(13_000));
        assert_eq!(cost_per_hit(&chances, 1, 4_000), Some(2_333));
        assert_eq!(cost_per_hit(&chances, 1, 100), Some(0));
        assert_eq!(cost_per_hit(&chances, 2, 4_000), None);
        let unpriced = [(0.25, Some(9_000)), (0.75, None)];
        assert_eq!(cost_per_hit(&unpriced, 0, 4_000), None);
        assert_eq!(cost_per_hit(&unpriced, 1, 4_000), Some(2_333));
    }
}
