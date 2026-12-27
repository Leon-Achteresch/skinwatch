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
    "Factory New",
    "Minimal Wear",
    "Field-Tested",
    "Well-Worn",
    "Battle-Scarred",
];

fn split_wear(name: &str) -> (&str, Option<&str>) {
    WEARS
        .iter()
        .find_map(|wear| {
            let base = name
                .strip_suffix(')')?
                .strip_suffix(wear)?
                .strip_suffix(" (")?;
            Some((base, Some(&name[base.len()..])))
        })
        .unwrap_or((name, None))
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
