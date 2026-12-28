use skinwatch_core::names::split_name;

const LAST_SEED: u32 = 1_000;
const LOWEST_PERCENT: f64 = 80.0;
const TABLE: usize = 32;
const MODULUS: i64 = 2_147_483_647;
const MULTIPLIER: i64 = 16_807;
const QUOTIENT: i64 = 127_773;
const REMAINDER: i64 = 2_836;
const LARGEST: f64 = 1.0 - 1.2e-7;

const FADES: [&str; 24] = [
    "AWP",
    "Bayonet",
    "Bowie Knife",
    "Butterfly Knife",
    "Classic Knife",
    "Falchion Knife",
    "Flip Knife",
    "Glock-18",
    "Gut Knife",
    "Huntsman Knife",
    "Karambit",
    "Kukri Knife",
    "M9 Bayonet",
    "MAC-10",
    "Navaja Knife",
    "Nomad Knife",
    "Paracord Knife",
    "R8 Revolver",
    "Shadow Daggers",
    "Skeleton Knife",
    "Stiletto Knife",
    "Survival Knife",
    "Talon Knife",
    "UMP-45",
];
const AMBER_FADES: [&str; 6] = [
    "AUG",
    "Galil AR",
    "MAC-10",
    "P2000",
    "R8 Revolver",
    "Sawed-Off",
];
const REVERSED: [&str; 3] = ["AWP", "Karambit", "Talon Knife"];

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Fade {
    pub percent: f64,
    pub at_least_as_good: f64,
}

struct Shape {
    x: (f64, f64),
    y: (f64, f64),
    turn: (f64, f64),
    reversed: bool,
}

struct Draws {
    state: i64,
    last: i64,
    table: [i64; TABLE],
}

fn step(state: i64) -> i64 {
    let k = state / QUOTIENT;
    let next = MULTIPLIER * (state - k * QUOTIENT) - REMAINDER * k;
    if next < 0 { next + MODULUS } else { next }
}

impl Draws {
    fn new(seed: u32) -> Self {
        let mut state = i64::from(seed).max(1);
        let mut table = [0; TABLE];
        for index in (0..TABLE + 8).rev() {
            state = step(state);
            if index < TABLE {
                table[index] = state;
            }
        }
        Self {
            state,
            last: table[0],
            table,
        }
    }

    fn between(&mut self, (low, high): (f64, f64)) -> f64 {
        self.state = step(self.state);
        let slot = (self.last / (1 + (MODULUS - 1) / TABLE as i64)) as usize;
        self.last = self.table[slot];
        self.table[slot] = self.state;
        let share = (self.last as f64 / MODULUS as f64).min(LARGEST);
        share * (high - low) + low
    }
}

impl Shape {
    fn of(weapon: &str, paint: &str) -> Option<Self> {
        let plain = Self {
            x: (-0.7, -0.7),
            y: (-0.7, -0.7),
            turn: (-55.0, -65.0),
            reversed: REVERSED.contains(&weapon),
        };
        match (paint, weapon) {
            ("Fade", "MP7") => Some(Self {
                x: (-0.9, -0.3),
                y: (-0.7, -0.5),
                reversed: true,
                ..plain
            }),
            ("Fade", "M4A1-S") => Some(Self {
                x: (-0.14, 0.05),
                y: (0.0, 0.0),
                turn: (-45.0, -45.0),
                ..plain
            }),
            ("Fade", "Ursus Knife") => Some(plain),
            ("Fade", _) if FADES.contains(&weapon) => Some(plain),
            ("Acid Fade", "SSG 08") => Some(Self {
                x: (-2.4, -2.1),
                y: (0.0, 0.0),
                reversed: true,
                ..plain
            }),
            ("Amber Fade", _) if AMBER_FADES.contains(&weapon) => Some(plain),
            _ => None,
        }
    }

    fn raw(&self, seed: u32) -> f64 {
        let mut draws = Draws::new(seed);
        let x = draws.between(self.x);
        draws.between(self.y);
        let turn = draws.between(self.turn);
        let raw = match (self.turn.0 != self.turn.1, self.x.0 != self.x.1) {
            (true, true) => turn * x,
            (true, false) => turn,
            (false, _) => x,
        };
        if self.reversed { -raw } else { raw }
    }
}

pub fn fade(name: &str, seed: u32) -> Option<Fade> {
    let family = split_name(name).family;
    let (weapon, paint) = family.trim_start_matches("★ ").split_once(" | ")?;
    let shape = Shape::of(weapon, paint).filter(|_| seed <= LAST_SEED)?;
    let all: Vec<f64> = (0..=LAST_SEED).map(|seed| shape.raw(seed)).collect();
    let own = all[seed as usize];
    let worst = all.iter().copied().fold(f64::INFINITY, f64::min);
    let best = all.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let as_good = all.iter().filter(|raw| **raw >= own).count();
    Some(Fade {
        percent: LOWEST_PERCENT + (100.0 - LOWEST_PERCENT) * (own - worst) / (best - worst),
        at_least_as_good: as_good as f64 / all.len() as f64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn percent(name: &str, seed: u32) -> f64 {
        fade(name, seed).unwrap().percent
    }

    fn is_close(found: f64, known: f64) {
        assert!((found - known).abs() < 1e-9, "{found} statt {known}");
    }

    #[test]
    fn the_random_sequence_matches_the_game() {
        let mut draws = Draws::new(72);
        for (range, known) in [
            ((0.0, 1.0), 0.543_099_795_255_390_9),
            ((0.0, 1.0), 0.406_318_285_691_700_1),
            ((0.0, 100.0), 62.147_213_454_426_83),
            ((0.0, 1.0), 0.058_990_160_962_096_49),
        ] {
            is_close(draws.between(range), known);
        }
    }

    #[test]
    fn known_seeds_have_their_known_percentages() {
        for (name, seed, known) in [
            ("★ Karambit | Fade (Factory New)", 0, 95.132_037_061_231_9),
            ("★ Karambit | Fade (Factory New)", 412, 100.0),
            ("★ StatTrak™ Karambit | Fade (Minimal Wear)", 763, 80.0),
            ("★ Bayonet | Fade (Factory New)", 0, 84.867_962_938_768_1),
            ("★ Bayonet | Fade (Factory New)", 763, 100.0),
            ("AWP | Fade (Factory New)", 0, 95.132_037_061_231_9),
            ("MP7 | Fade (Factory New)", 182, 80.0),
            ("MP7 | Fade (Factory New)", 80, 100.0),
            ("MP7 | Fade (Factory New)", 329, 91.810_449_987_367_32),
            (
                "R8 Revolver | Amber Fade (Field-Tested)",
                329,
                82.718_078_543_886_48,
            ),
            ("SSG 08 | Acid Fade (Factory New)", 182, 80.0),
        ] {
            is_close(percent(name, seed), known);
        }
        let butterfly = "★ Butterfly Knife | Fade (Factory New)";
        for (seed, known) in [
            (763, 100.0),
            (575, 99.99),
            (897, 99.99),
            (636, 99.98),
            (341, 99.93),
        ] {
            assert!((percent(butterfly, seed) - known).abs() < 0.006, "{seed}");
        }
        let m4 = "M4A1-S | Fade (Factory New)";
        let all: Vec<_> = (0..=1_000).map(|seed| percent(m4, seed)).collect();
        assert!(all.iter().all(|percent| (80.0..=100.0).contains(percent)));
    }

    #[test]
    fn rarity_counts_the_seeds_that_are_as_good() {
        let butterfly = "★ Butterfly Knife | Fade (Factory New)";
        let best = fade(butterfly, 763).unwrap();
        assert!((best.at_least_as_good - 1.0 / 1_001.0).abs() < 1e-12);
        let from_95 = (0..=1_000)
            .filter(|seed| percent(butterfly, *seed) >= 95.0)
            .count();
        assert_eq!(from_95, 261);
    }

    #[test]
    fn other_paints_and_seeds_have_no_percentage() {
        for (name, seed) in [
            ("★ Karambit | Marble Fade (Factory New)", 412),
            ("★ Specialist Gloves | Fade (Factory New)", 412),
            ("AK-47 | Redline (Field-Tested)", 1),
            ("Fade", 1),
            ("★ Karambit | Fade (Factory New)", 1_001),
        ] {
            assert_eq!(fade(name, seed), None, "{name}");
        }
    }
}
