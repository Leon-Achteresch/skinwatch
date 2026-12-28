use std::iter::once;

use crate::types::{CatalogItem, Edition, SkinVariant};

pub const PHASES: [&str; 8] = [
    "Phase 1",
    "Phase 2",
    "Phase 3",
    "Phase 4",
    "Ruby",
    "Sapphire",
    "Black Pearl",
    "Emerald",
];

const WEARS: [&str; 5] = [
    " (Factory New)",
    " (Minimal Wear)",
    " (Field-Tested)",
    " (Well-Worn)",
    " (Battle-Scarred)",
];

const EDITIONS: [(Edition, &str); 3] = [
    (Edition::Normal, ""),
    (Edition::StatTrak, "StatTrak™ "),
    (Edition::Souvenir, "Souvenir "),
];

fn split_wear(name: &str) -> (&str, Option<&'static str>) {
    WEARS
        .iter()
        .find_map(|wear| Some((name.strip_suffix(wear)?, Some(*wear))))
        .unwrap_or((name, None))
}

pub fn wear_rank(wear: &str) -> Option<usize> {
    WEARS
        .iter()
        .position(|known| known.trim_matches([' ', '(', ')']) == wear)
}

pub fn wear_name(rank: usize) -> Option<&'static str> {
    WEARS
        .get(rank)
        .map(|wear| wear.trim_matches([' ', '(', ')']))
}

fn split_star(name: &str) -> (&str, &str) {
    name.split_at(if name.starts_with("★ ") {
        "★ ".len()
    } else {
        0
    })
}

pub struct SkinName {
    pub family: String,
    pub edition: Edition,
    pub phase: Option<&'static str>,
    pub wear: Option<&'static str>,
}

pub fn split_name(name: &str) -> SkinName {
    let (plain, phase) = split_phase(name);
    let (base, wear) = split_wear(&plain);
    let (star, rest) = split_star(base);
    let (edition, prefix) = EDITIONS[1..]
        .iter()
        .find(|(_, prefix)| rest.starts_with(prefix))
        .unwrap_or(&EDITIONS[0]);
    SkinName {
        family: format!("{star}{}", &rest[prefix.len()..]),
        edition: *edition,
        phase,
        wear: wear.map(|wear| wear.trim_matches([' ', '(', ')'])),
    }
}

pub fn family_names(family: &str) -> Vec<String> {
    let (star, rest) = split_star(family);
    let phases = PHASES.into_iter().filter(|_| is_plain_doppler(family));
    let phases: Vec<_> = once(None).chain(phases.map(Some)).collect();
    let mut names = Vec::new();
    for (_, prefix) in EDITIONS {
        for phase in &phases {
            for wear in once("").chain(WEARS) {
                names.push(with_phase(&format!("{star}{prefix}{rest}{wear}"), *phase));
            }
        }
    }
    names
}

pub fn unpriced_variant(item: CatalogItem) -> SkinVariant {
    let name = split_name(&item.name);
    SkinVariant {
        item,
        wear: name.wear.map(str::to_owned),
        edition: name.edition,
        phase: name.phase.map(str::to_owned),
        buy: None,
    }
}

pub fn with_phase(name: &str, phase: Option<&str>) -> String {
    let Some(phase) = phase.map(str::trim).filter(|phase| !phase.is_empty()) else {
        return name.to_owned();
    };
    let (base, wear) = split_wear(name);
    if base.ends_with(phase) {
        return name.to_owned();
    }
    format!("{base} {phase}{}", wear.unwrap_or_default())
}

pub fn split_phase(name: &str) -> (String, Option<&'static str>) {
    let (base, wear) = split_wear(name);
    if !base.contains("Doppler") {
        return (name.to_owned(), None);
    }
    for phase in PHASES {
        if let Some(rest) = base
            .strip_suffix(phase)
            .and_then(|rest| rest.strip_suffix(' '))
        {
            return (format!("{rest}{}", wear.unwrap_or_default()), Some(phase));
        }
    }
    (name.to_owned(), None)
}

pub fn is_plain_doppler(name: &str) -> bool {
    split_wear(name).0.ends_with("Doppler")
}

pub fn market_hash_name(name: &str) -> String {
    split_phase(name).0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phase_goes_before_the_wear_and_comes_off_again() {
        let plain = "★ Karambit | Gamma Doppler (Factory New)";
        let phased = "★ Karambit | Gamma Doppler Phase 2 (Factory New)";
        assert_eq!(with_phase(plain, Some("Phase 2")), phased);
        assert_eq!(with_phase(phased, Some("Phase 2")), phased);
        assert_eq!(with_phase(plain, None), plain);
        assert_eq!(with_phase(plain, Some(" ")), plain);
        assert_eq!(split_phase(phased), (plain.to_owned(), Some("Phase 2")));
        assert_eq!(
            market_hash_name("Glock-18 | Gamma Doppler Emerald (Minimal Wear)"),
            "Glock-18 | Gamma Doppler (Minimal Wear)"
        );
    }

    #[test]
    fn names_split_into_family_edition_phase_and_wear() {
        let split = |name: &str| {
            let name = split_name(name);
            (name.family, name.edition, name.phase, name.wear)
        };
        for (name, family, edition, phase, wear) in [
            (
                "★ StatTrak™ Karambit | Gamma Doppler Phase 2 (Minimal Wear)",
                "★ Karambit | Gamma Doppler",
                Edition::StatTrak,
                Some("Phase 2"),
                Some("Minimal Wear"),
            ),
            (
                "Souvenir AWP | Dragon Lore (Factory New)",
                "AWP | Dragon Lore",
                Edition::Souvenir,
                None,
                Some("Factory New"),
            ),
            (
                "★ StatTrak™ Karambit",
                "★ Karambit",
                Edition::StatTrak,
                None,
                None,
            ),
            (
                "Rio 2022 Dust II Souvenir Package",
                "Rio 2022 Dust II Souvenir Package",
                Edition::Normal,
                None,
                None,
            ),
            ("", "", Edition::Normal, None, None),
        ] {
            assert_eq!(split(name), (family.into(), edition, phase, wear), "{name}");
            assert!(family_names(family).iter().any(|known| known == name));
        }
        assert_eq!(family_names("AK-47 | Redline").len(), 18);
        assert_eq!(family_names("★ Karambit | Doppler").len(), 162);
    }

    #[test]
    fn names_that_only_look_like_phases_stay_untouched() {
        for name in [
            "AK-47 | Emerald Pinstripe (Field-Tested)",
            "Five-SeveN | Ruby",
            "Sticker | Sapphire",
            "",
            "★ Karambit",
        ] {
            assert_eq!(split_phase(name), (name.to_owned(), None));
        }
        assert_eq!(
            with_phase("★ Bayonet | Doppler", Some("Ruby")),
            "★ Bayonet | Doppler Ruby"
        );
        assert!(
            is_plain_doppler("★ Bayonet | Doppler (Factory New)")
                && is_plain_doppler("★ Bayonet | Doppler")
        );
        assert!(!is_plain_doppler("★ Bayonet | Doppler Ruby (Factory New)"));
        assert!(!is_plain_doppler("Sticker | Doppler Poison Frog (Foil)"));
    }
}
