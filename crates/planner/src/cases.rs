use skinwatch_core::types::Cents;

use crate::contracts::{FloatRange, wear_at};

pub const TIER_CHANCES: [f64; 5] = [0.7992, 0.1598, 0.032, 0.0064, 0.0026];
const STATTRAK_CHANCE: f64 = 0.1;
const FLOAT_CHANCES: [(f64, f64, f64); 5] = [
    (0.0, 0.07, 0.03),
    (0.07, 0.15, 0.24),
    (0.15, 0.38, 0.33),
    (0.38, 0.45, 0.24),
    (0.45, 1.0, 0.16),
];
const PARTS: usize = 40;

#[derive(Debug, Clone, PartialEq)]
pub struct CaseSkin {
    pub range: Option<FloatRange>,
    pub has_stattrak: bool,
}

pub fn wear_chances(range: FloatRange) -> Vec<(&'static str, f64)> {
    let mut found: Vec<(&'static str, f64)> = Vec::new();
    for (low, high, chance) in FLOAT_CHANCES {
        for part in 0..PARTS {
            let place = low + (high - low) * (part as f64 + 0.5) / PARTS as f64;
            let wear = wear_at(range.min + place * (range.max - range.min));
            let share = chance / PARTS as f64;
            match found.iter_mut().find(|(known, _)| *known == wear) {
                Some((_, sum)) => *sum += share,
                None => found.push((wear, share)),
            }
        }
    }
    found
}

pub fn skin_value(
    skin: &CaseSkin,
    price: impl Fn(bool, Option<&'static str>) -> Option<Cents>,
) -> Option<f64> {
    let wears = match skin.range {
        Some(range) => wear_chances(range)
            .into_iter()
            .map(|(wear, chance)| (Some(wear), chance))
            .collect(),
        None => vec![(None, 1.0)],
    };
    let average = |stattrak: bool| {
        let mut known = 0.0;
        let mut sum = 0.0;
        for (wear, chance) in &wears {
            if let Some(cents) = price(stattrak, *wear) {
                known += chance;
                sum += chance * cents as f64;
            }
        }
        (known >= 0.5).then(|| sum / known)
    };
    let normal = average(false)?;
    if !skin.has_stattrak {
        return Some(normal);
    }
    let stattrak = average(true).unwrap_or(normal);
    Some(normal * (1.0 - STATTRAK_CHANCE) + stattrak * STATTRAK_CHANCE)
}

pub fn contents_value(tiers: &[Vec<Option<f64>>; 5]) -> Option<Cents> {
    let mut value = 0.0;
    for (chance, skins) in TIER_CHANCES.iter().zip(tiers) {
        let known: Vec<f64> = skins.iter().copied().flatten().collect();
        if known.is_empty() || known.len() * 5 < skins.len() * 4 {
            return None;
        }
        value += chance * known.iter().sum::<f64>() / known.len() as f64;
    }
    Some(value.round() as Cents)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FULL: FloatRange = FloatRange { min: 0.0, max: 1.0 };

    fn sum(chances: impl IntoIterator<Item = f64>) -> f64 {
        chances.into_iter().sum()
    }

    #[test]
    fn all_chances_add_up_to_one() {
        assert!((sum(TIER_CHANCES) - 1.0).abs() < 1e-9);
        assert!((sum(FLOAT_CHANCES.map(|(_, _, chance)| chance)) - 1.0).abs() < 1e-9);
        for range in [
            FULL,
            FloatRange {
                min: 0.06,
                max: 0.8,
            },
        ] {
            let chances = wear_chances(range).into_iter().map(|(_, chance)| chance);
            assert!((sum(chances) - 1.0).abs() < 1e-9);
        }
    }

    #[test]
    fn a_narrow_float_range_only_leads_to_its_own_wears() {
        let fade = FloatRange {
            min: 0.0,
            max: 0.08,
        };
        let chances = wear_chances(fade);
        assert_eq!(chances.len(), 2);
        assert_eq!(chances[0].0, "Factory New");
        assert!(chances[0].1 > 0.95);
        let full = wear_chances(FULL);
        assert_eq!(full.len(), 5);
        assert!((full[1].1 - 0.24).abs() < 1e-9);
    }

    #[test]
    fn one_in_ten_skins_is_stattrak() {
        let price = |stattrak, _| Some(if stattrak { 3_000 } else { 1_000 });
        let skin = |has_stattrak| CaseSkin {
            range: Some(FULL),
            has_stattrak,
        };
        assert!((skin_value(&skin(true), price).unwrap() - 1_200.0).abs() < 1e-6);
        assert!((skin_value(&skin(false), price).unwrap() - 1_000.0).abs() < 1e-6);
        let without_stattrak = |stattrak: bool, _| (!stattrak).then_some(1_000);
        let value = skin_value(&skin(true), without_stattrak).unwrap();
        assert!((value - 1_000.0).abs() < 1e-6);
        let vanilla = CaseSkin {
            range: None,
            has_stattrak: false,
        };
        let by_wear = |_, wear: Option<&str>| wear.is_none().then_some(700);
        assert_eq!(skin_value(&vanilla, by_wear), Some(700.0));
    }

    #[test]
    fn missing_prices_give_no_number() {
        let only_factory_new = |_, wear: Option<&str>| (wear == Some("Factory New")).then_some(1);
        let skin = CaseSkin {
            range: Some(FULL),
            has_stattrak: false,
        };
        assert_eq!(skin_value(&skin, only_factory_new), None);
        let tier = |cents: f64| vec![Some(cents); 5];
        let mut tiers = [
            tier(10.0),
            tier(50.0),
            tier(300.0),
            tier(2_000.0),
            tier(20_000.0),
        ];
        assert_eq!(contents_value(&tiers), Some(90));
        tiers[0][0] = None;
        assert_eq!(contents_value(&tiers), Some(90));
        tiers[0][1] = None;
        assert_eq!(contents_value(&tiers), None);
        tiers[0] = Vec::new();
        assert_eq!(contents_value(&tiers), None);
    }
}
