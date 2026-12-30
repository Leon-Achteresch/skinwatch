#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    Rifle,
    Pistol,
    Smg,
    Heavy,
    Sniper,
    Knife,
    Grenade,
    Other,
}

pub const ZEUS: &str = "Zeus x27";

pub struct Weapon {
    pub name: &'static str,
    pub class: Class,
    pub top_speed: f32,
}

const fn weapon(name: &'static str, class: Class, top_speed: f32) -> Weapon {
    Weapon {
        name,
        class,
        top_speed,
    }
}

pub fn weapon_of(id: &str) -> Weapon {
    use Class::{Grenade, Heavy, Knife, Other, Pistol, Rifle, Smg, Sniper};
    let id = id.strip_prefix("weapon_").unwrap_or(id);
    match id {
        "ak47" => weapon("AK-47", Rifle, 215.0),
        "m4a1" => weapon("M4A4", Rifle, 225.0),
        "m4a1_silencer" | "m4a1_silencer_off" => weapon("M4A1-S", Rifle, 225.0),
        "aug" => weapon("AUG", Rifle, 220.0),
        "sg556" => weapon("SG 553", Rifle, 210.0),
        "famas" => weapon("FAMAS", Rifle, 220.0),
        "galilar" => weapon("Galil AR", Rifle, 215.0),
        "awp" => weapon("AWP", Sniper, 200.0),
        "ssg08" => weapon("SSG 08", Sniper, 230.0),
        "g3sg1" => weapon("G3SG1", Sniper, 215.0),
        "scar20" => weapon("SCAR-20", Sniper, 215.0),
        "glock" => weapon("Glock-18", Pistol, 240.0),
        "usp_silencer" | "usp_silencer_off" => weapon("USP-S", Pistol, 240.0),
        "hkp2000" => weapon("P2000", Pistol, 240.0),
        "p250" => weapon("P250", Pistol, 240.0),
        "fiveseven" => weapon("Five-SeveN", Pistol, 240.0),
        "tec9" => weapon("Tec-9", Pistol, 240.0),
        "cz75a" => weapon("CZ75-Auto", Pistol, 240.0),
        "elite" => weapon("Dual Berettas", Pistol, 240.0),
        "deagle" => weapon("Desert Eagle", Pistol, 230.0),
        "revolver" => weapon("R8 Revolver", Pistol, 220.0),
        "mac10" => weapon("MAC-10", Smg, 240.0),
        "mp9" => weapon("MP9", Smg, 240.0),
        "mp7" => weapon("MP7", Smg, 220.0),
        "mp5sd" => weapon("MP5-SD", Smg, 235.0),
        "ump45" => weapon("UMP-45", Smg, 230.0),
        "p90" => weapon("P90", Smg, 230.0),
        "bizon" => weapon("PP-Bizon", Smg, 240.0),
        "nova" => weapon("Nova", Heavy, 220.0),
        "xm1014" => weapon("XM1014", Heavy, 215.0),
        "mag7" => weapon("MAG-7", Heavy, 225.0),
        "sawedoff" => weapon("Sawed-Off", Heavy, 210.0),
        "m249" => weapon("M249", Heavy, 195.0),
        "negev" => weapon("Negev", Heavy, 150.0),
        "taser" => weapon(ZEUS, Other, 220.0),
        "hegrenade" => weapon("Splittergranate", Grenade, 245.0),
        "inferno" | "molotov" | "incgrenade" => weapon("Feuer", Grenade, 245.0),
        "flashbang" => weapon("Blendgranate", Grenade, 245.0),
        "smokegrenade" => weapon("Rauchgranate", Grenade, 245.0),
        "decoy" => weapon("Köder", Grenade, 245.0),
        "world" | "worldspawn" | "" => weapon("Umgebung", Other, 250.0),
        "planted_c4" | "c4" => weapon("Bombe", Other, 250.0),
        id if id.starts_with("knife") || id == "bayonet" => weapon("Messer", Knife, 250.0),
        _ => weapon("Andere", Other, 250.0),
    }
}

pub fn glove_name(item: u32) -> Option<&'static str> {
    Some(match item {
        4725 => "Broken Fang Gloves",
        5027 => "Bloodhound Gloves",
        5030 => "Sport Gloves",
        5031 => "Driver Gloves",
        5032 => "Hand Wraps",
        5033 => "Moto Gloves",
        5034 => "Specialist Gloves",
        5035 => "Hydra Gloves",
        _ => return None,
    })
}

pub fn real_weapon<'a>(hurt: &'a str, fired: &'a str) -> &'a str {
    let fired = fired.strip_prefix("weapon_").unwrap_or(fired);
    match (hurt, fired) {
        ("m4a1", "m4a1_silencer" | "m4a1_silencer_off")
        | ("hkp2000", "usp_silencer" | "usp_silencer_off")
        | ("p250", "cz75a")
        | ("deagle", "revolver")
        | ("mp7", "mp5sd") => fired,
        _ => hurt,
    }
}

pub fn shown_name(name: &str) -> &str {
    match name {
        "Flashbang" => "Blendgranate",
        "Smoke Grenade" => "Rauchgranate",
        "High Explosive Grenade" => "Splittergranate",
        "Incendiary Grenade" | "Molotov" => "Brandgranate",
        "Decoy Grenade" => "Köder",
        "C4 Explosive" => "Bombe",
        name if ["knife", "Knife", "Bayonet", "Karambit", "Daggers"]
            .iter()
            .any(|knife| name.contains(knife)) =>
        {
            "Messer"
        }
        name => name,
    }
}

impl Weapon {
    pub fn is_gun(&self) -> bool {
        !matches!(self.class, Class::Knife | Class::Grenade | Class::Other)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn damage_counts_for_the_weapon_that_was_fired() {
        for (hurt, fired, expected) in [
            ("m4a1", "weapon_m4a1_silencer", "M4A1-S"),
            ("m4a1", "weapon_m4a1", "M4A4"),
            ("hkp2000", "weapon_usp_silencer", "USP-S"),
            ("hegrenade", "weapon_ak47", "Splittergranate"),
            ("p250", "", "P250"),
        ] {
            assert_eq!(weapon_of(real_weapon(hurt, fired)).name, expected);
        }
    }
}
