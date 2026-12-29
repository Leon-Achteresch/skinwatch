use skinwatch_core::names::{family_names, is_plain_doppler, split_name, with_phase};
use skinwatch_core::types::{CatalogItem, Edition};

use super::{Catalog, Origin};

const TIERS: [&str; 6] = [
    "#b0c3d9", "#5e98d9", "#4b69ff", "#8847ff", "#d32ce6", "#eb4b4b",
];
const COVERT: usize = 5;
const RARE: usize = 6;
const FIRST_CASE_TIER: usize = 2;
const CASE_ENDING: &str = " Case";
pub const CASE_COLORS: [&str; 5] = ["#4b69ff", "#8847ff", "#d32ce6", "#eb4b4b", "#e4ae39"];
const CASE_TIERS: usize = 5;
const NOT_FOR_CONTRACTS: &str = "Limited Edition Item";

#[derive(Debug, Clone, PartialEq)]
pub struct Family {
    pub name: String,
    pub floats: Option<(f64, f64)>,
    pub has_stattrak: bool,
}

impl Family {
    pub fn is_bare(&self) -> bool {
        self.floats.is_none()
    }

    pub fn variant(&self, stattrak: bool, wear: Option<&str>) -> String {
        let (star, rest) = match self.name.strip_prefix("★ ") {
            Some(rest) => ("★ ", rest),
            None => ("", self.name.as_str()),
        };
        let edition = if stattrak { "StatTrak™ " } else { "" };
        match wear.filter(|_| !self.is_bare()) {
            Some(wear) => format!("{star}{edition}{rest} ({wear})"),
            None => format!("{star}{edition}{rest}"),
        }
    }
}

fn is_rare(item: &CatalogItem) -> bool {
    matches!(item.category.as_deref(), Some("Messer" | "Handschuhe"))
}

fn full_family(name: &str) -> String {
    let name = split_name(name);
    with_phase(&name.family, name.phase)
}

impl Catalog {
    fn origins(&self) -> impl Iterator<Item = (&str, &Origin, Option<(f64, f64)>)> {
        let painted = self.skins.iter().map(|(name, paint)| {
            let floats = Some((paint.min_float, paint.max_float));
            (name.as_str(), &paint.origin, floats)
        });
        let bare = self.bare.iter();
        painted
            .chain(bare.map(|(name, origin)| (name.as_str(), origin, None)))
            .filter(|(name, ..)| !is_plain_doppler(name))
    }

    fn origin(&self, family: &str) -> Option<&Origin> {
        let painted = self.skins.get(family).map(|paint| &paint.origin);
        painted.or_else(|| self.bare.get(family))
    }

    fn entries_of(&self, family: &str) -> impl Iterator<Item = CatalogItem> {
        let names = family_names(family).into_iter();
        names.filter_map(|name| self.get(&name))
    }

    fn tier(&self, family: &str) -> Option<usize> {
        let item = self.entries_of(family).next()?;
        if is_rare(&item) {
            return Some(RARE);
        }
        let color = item.rarity_color?;
        TIERS.iter().position(|tier| *tier == color)
    }

    fn family(&self, name: &str, floats: Option<(f64, f64)>) -> Family {
        let mut editions = self
            .entries_of(name)
            .map(|item| split_name(&item.name).edition);
        Family {
            name: name.to_owned(),
            floats,
            has_stattrak: editions.any(|edition| edition == Edition::StatTrak),
        }
    }

    fn collect(&self, tier: usize, shares: impl Fn(&Origin) -> bool) -> Vec<Family> {
        self.origins()
            .filter(|(name, origin, _)| shares(origin) && self.tier(name) == Some(tier))
            .map(|(name, _, floats)| self.family(name, floats))
            .collect()
    }

    fn is_allowed(&self, origin: &Origin) -> bool {
        let mut names = origin.collections.iter();
        !names.any(|index| {
            let source = self.sources.get(*index);
            source.is_some_and(|source| source.name == NOT_FOR_CONTRACTS)
        })
    }

    pub fn known_family(&self, name: &str) -> Option<Family> {
        let family = full_family(name);
        let paint = self.skins.get(&family);
        let floats = paint.map(|paint| (paint.min_float, paint.max_float));
        (floats.is_some() || self.bare.contains_key(&family)).then(|| self.family(&family, floats))
    }

    pub fn tier_of(&self, name: &str) -> Option<usize> {
        self.tier(&full_family(name))
    }

    pub fn contract_families(&self) -> Vec<Family> {
        let painted = self.skins.keys();
        painted
            .filter(|name| self.tier(name).is_some_and(|tier| tier < RARE))
            .filter_map(|name| self.known_family(name))
            .collect()
    }

    pub fn contract_size(&self, name: &str) -> Option<usize> {
        match self.tier(&full_family(name))? {
            COVERT => Some(5),
            RARE => None,
            _ => Some(10),
        }
    }

    pub fn contract_outcomes(&self, name: &str) -> Vec<Family> {
        let family = full_family(name);
        let found = self.origin(&family).zip(self.tier(&family));
        let Some((origin, tier)) = found.filter(|(origin, _)| self.is_allowed(origin)) else {
            return Vec::new();
        };
        let share = |a: &[usize], b: &[usize]| a.iter().any(|index| b.contains(index));
        let mut outcomes = match tier {
            RARE => Vec::new(),
            COVERT => self.collect(RARE, |other| share(&other.crates, &origin.crates)),
            _ => self.collect(tier + 1, |other| {
                share(&other.collections, &origin.collections)
            }),
        };
        if split_name(name).edition == Edition::StatTrak {
            outcomes.retain(|outcome| outcome.has_stattrak);
        }
        outcomes
    }

    pub fn contract_inputs(&self, name: &str) -> Vec<Family> {
        let family = full_family(name);
        let found = self.origin(&family).zip(self.tier(&family));
        let Some((origin, tier)) = found.filter(|(origin, _)| self.is_allowed(origin)) else {
            return Vec::new();
        };
        let share = |a: &[usize], b: &[usize]| a.iter().any(|index| b.contains(index));
        let mut inputs = match tier {
            0 => Vec::new(),
            RARE => self.collect(COVERT, |other| share(&other.crates, &origin.crates)),
            _ => self.collect(tier - 1, |other| {
                share(&other.collections, &origin.collections)
            }),
        };
        if split_name(name).edition == Edition::StatTrak {
            inputs.retain(|input| input.has_stattrak);
        }
        inputs
    }

    pub fn cases(&self) -> Vec<&str> {
        let names = self.sources.iter().map(|source| source.name.as_str());
        let mut found: Vec<_> = names
            .filter(|name| name.ends_with(CASE_ENDING) && self.get(name).is_some())
            .collect();
        found.sort_unstable();
        found.dedup();
        found
    }

    pub fn case_tiers(&self, name: &str) -> Option<[Vec<Family>; CASE_TIERS]> {
        let source = self.sources.iter().position(|source| source.name == name)?;
        let mut tiers: [Vec<Family>; CASE_TIERS] = Default::default();
        for (name, origin, floats) in self.origins() {
            let tier = origin
                .crates
                .contains(&source)
                .then(|| self.tier(name))
                .flatten();
            if let Some(tier) = tier.and_then(|tier| tier.checked_sub(FIRST_CASE_TIER)) {
                tiers[tier].push(self.family(name, floats));
            }
        }
        tiers.iter().all(|tier| !tier.is_empty()).then_some(tiers)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::super::{Slim, parse_origins, parse_rows};
    use super::*;

    fn row(category: &str, name: &str, color: &str, id: &str) -> Value {
        json!({
            "market_hash_name": name,
            "rarity": {"color": color},
            "category": {"name": category},
            "paint_index": "1",
            "skin_id": id,
            "min_float": 0.0,
            "max_float": 0.5,
        })
    }

    fn doppler(paint_index: &str, phase: &str) -> Value {
        let mut row = row(
            "Knives",
            "★ Karambit | Doppler (Factory New)",
            "#eb4b4b",
            "p",
        );
        row["paint_index"] = json!(paint_index);
        row["phase"] = json!(phase);
        row["weapon"] = json!({"weapon_id": 507});
        row
    }

    fn vanilla(name: &str) -> Value {
        json!({
            "market_hash_name": name,
            "rarity": {"color": "#eb4b4b"},
            "category": {"name": "Knives"},
            "paint_index": null,
            "skin_id": "vanilla",
        })
    }

    fn catalog() -> Catalog {
        let rows = json!([
            row("SMGs", "MP7 | Skulls (Factory New)", "#4b69ff", "blue"),
            row(
                "SMGs",
                "StatTrak™ MP7 | Skulls (Factory New)",
                "#4b69ff",
                "blue"
            ),
            row("SMGs", "MP9 | Slide (Factory New)", "#4b69ff", "blue2"),
            row(
                "Pistols",
                "Glock-18 | Purple (Minimal Wear)",
                "#8847ff",
                "purple"
            ),
            row("Rifles", "AWP | Pink (Field-Tested)", "#d32ce6", "pink"),
            row(
                "Rifles",
                "StatTrak™ AWP | Pink (Field-Tested)",
                "#d32ce6",
                "pink"
            ),
            row("Rifles", "AK-47 | Red (Factory New)", "#eb4b4b", "red"),
            row(
                "Rifles",
                "StatTrak™ AK-47 | Red (Factory New)",
                "#eb4b4b",
                "red"
            ),
            row(
                "Gloves",
                "★ Sport Gloves | Vice (Field-Tested)",
                "#eb4b4b",
                "glove"
            ),
            row(
                "Pistols",
                "Desert Eagle | Rare (Factory New)",
                "#d32ce6",
                "limited"
            ),
            row("Rifles", "M4A4 | Howl (Factory New)", "#e4ae39", "howl"),
            doppler("418", "Phase 1"),
            doppler("419", "Phase 2"),
            vanilla("★ Karambit"),
            vanilla("★ StatTrak™ Karambit"),
        ]);
        let from = |id: &str, collection: &str, crates: &[&str]| {
            let named = |name: &&str| json!({"name": name});
            json!({
                "id": id,
                "collections": [{"name": collection}],
                "crates": crates.iter().map(named).collect::<Vec<_>>(),
            })
        };
        let origins = json!([
            from("blue", "One", &["Case"]),
            from("blue2", "Two", &["Other Case"]),
            from("purple", "One", &["Case"]),
            from("pink", "One", &["Case"]),
            from("red", "One", &["Case"]),
            from("limited", "Limited Edition Item", &[]),
            {"id": "glove", "crates": [{"name": "Case"}]},
            {"id": "p", "crates": [{"name": "Case"}]},
            {"id": "vanilla", "crates": [{"name": "Case"}]},
        ]);
        let rows = parse_rows(rows.to_string().as_bytes(), "Skin").unwrap();
        let origins = parse_origins(origins.to_string().as_bytes()).unwrap();
        Slim::from_rows(rows, origins).into()
    }

    fn names(families: &[Family]) -> Vec<&str> {
        families.iter().map(|family| family.name.as_str()).collect()
    }

    #[test]
    fn a_contract_leads_to_the_next_tier_of_the_same_collection() {
        let catalog = catalog();
        let outcomes = |name: &str| catalog.contract_outcomes(name);
        assert_eq!(
            names(&outcomes("MP7 | Skulls (Factory New)")),
            ["Glock-18 | Purple"]
        );
        assert_eq!(
            names(&outcomes("Glock-18 | Purple (Minimal Wear)")),
            ["AWP | Pink"]
        );
        assert!(outcomes("StatTrak™ MP7 | Skulls (Factory New)").is_empty());
        assert!(outcomes("MP9 | Slide (Factory New)").is_empty());
        assert_eq!(
            names(&catalog.contract_inputs("AWP | Pink (Field-Tested)")),
            ["Glock-18 | Purple"]
        );
    }

    #[test]
    fn five_covert_skins_lead_to_knives_and_gloves_of_their_case() {
        let catalog = catalog();
        let red = "AK-47 | Red (Factory New)";
        assert_eq!(catalog.contract_size(red), Some(5));
        assert_eq!(
            catalog.contract_size("MP7 | Skulls (Factory New)"),
            Some(10)
        );
        assert_eq!(
            names(&catalog.contract_outcomes(red)),
            [
                "★ Karambit | Doppler Phase 1",
                "★ Karambit | Doppler Phase 2",
                "★ Sport Gloves | Vice",
                "★ Karambit",
            ]
        );
        assert_eq!(
            names(&catalog.contract_outcomes("StatTrak™ AK-47 | Red (Factory New)")),
            ["★ Karambit"]
        );
        assert_eq!(
            names(&catalog.contract_inputs("★ Karambit | Doppler Phase 2 (Factory New)")),
            ["AK-47 | Red"]
        );
    }

    #[test]
    fn knives_contraband_and_limited_skins_take_part_in_no_contract() {
        let catalog = catalog();
        for name in [
            "★ Karambit",
            "★ Sport Gloves | Vice (Field-Tested)",
            "M4A4 | Howl (Factory New)",
            "Desert Eagle | Rare (Factory New)",
            "Fracture Case",
        ] {
            assert!(catalog.contract_outcomes(name).is_empty(), "{name}");
        }
        assert_eq!(catalog.contract_size("★ Karambit"), None);
        assert_eq!(catalog.contract_size("M4A4 | Howl (Factory New)"), None);
    }

    #[test]
    fn a_case_has_five_tiers_and_other_boxes_none() {
        let catalog = catalog();
        let tiers = catalog.case_tiers("Case").unwrap();
        assert_eq!(
            tiers.each_ref().map(|tier| names(tier).len()),
            [1, 1, 1, 1, 4]
        );
        assert_eq!(catalog.case_tiers("Other Case"), None);
        assert_eq!(catalog.case_tiers("Unbekannt"), None);
    }

    #[test]
    fn variants_get_the_exact_market_name() {
        let catalog = catalog();
        let phase = catalog
            .known_family("★ Karambit | Doppler Phase 2 (Factory New)")
            .unwrap();
        assert_eq!(phase.floats, Some((0.0, 0.5)));
        assert_eq!(
            phase.variant(true, Some("Factory New")),
            "★ StatTrak™ Karambit | Doppler Phase 2 (Factory New)"
        );
        let bare = catalog.known_family("★ Karambit").unwrap();
        assert!(bare.is_bare() && bare.has_stattrak);
        assert_eq!(bare.variant(false, Some("Factory New")), "★ Karambit");
        let skulls = catalog.known_family("MP7 | Skulls (Factory New)").unwrap();
        assert_eq!(
            skulls.variant(false, Some("Well-Worn")),
            "MP7 | Skulls (Well-Worn)"
        );
        assert_eq!(catalog.known_family("AK-47 | Neu (Factory New)"), None);
    }
}
