use std::collections::HashMap;
use std::sync::LazyLock;

use skinwatch_core::names::{split_name, with_phase};

const VIVID: f64 = 0.055;
const STRONG: f64 = 0.12;
const BLACK: f64 = 0.18;
const NEAR: f64 = 0.11;
const LIGHTNESS: f64 = 0.15;
const PALENESS: f64 = 0.5;
const CALM_SCORE: f64 = 0.5;
const COLORFUL: f64 = 10.0;
const LOUD: f64 = 25.0;

static KNOWN: LazyLock<HashMap<String, Vec<Color>>> = LazyLock::new(|| {
    let raw: HashMap<String, String> =
        serde_json::from_str(include_str!("colors.json")).unwrap_or_default();
    let read = |text: &str| {
        let colors = text.split(' ');
        colors
            .filter_map(|color| {
                let (hex, share) = color.split_once(':')?;
                Color::new(hex, share.parse().ok()?)
            })
            .collect()
    };
    raw.iter()
        .map(|(name, text)| (name.clone(), read(text)))
        .collect()
});

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Color {
    pub rgb: u32,
    pub share: f64,
    light: f64,
    tone: [f64; 2],
}

fn linear(channel: u32) -> f64 {
    let value = f64::from(channel & 0xff) / 255.0;
    if value <= 0.040_45 {
        value / 12.92
    } else {
        ((value + 0.055) / 1.055).powf(2.4)
    }
}

impl Color {
    pub fn new(hex: &str, share: f64) -> Option<Self> {
        let hex = hex.trim_start_matches('#');
        let rgb = u32::from_str_radix(hex, 16)
            .ok()
            .filter(|_| hex.len() == 6)?;
        let [red, green, blue] = [16, 8, 0].map(|shift| linear(rgb >> shift));
        let cone = |[r, g, b]: [f64; 3]| (r * red + g * green + b * blue).cbrt();
        let long = cone([0.412_221_470_8, 0.536_332_536_3, 0.051_445_992_9]);
        let middle = cone([0.211_903_498_2, 0.680_699_545_1, 0.107_396_956_6]);
        let short = cone([0.088_302_461_9, 0.281_718_837_6, 0.629_978_700_5]);
        let light = 0.210_454_255_3 * long + 0.793_617_785 * middle - 0.004_072_046_8 * short;
        let tone = [
            1.977_998_495_1 * long - 2.428_592_205 * middle + 0.450_593_709_9 * short,
            0.025_904_037_1 * long + 0.782_771_766_2 * middle - 0.808_675_766 * short,
        ];
        Some(Self {
            rgb,
            share,
            light,
            tone: tone.map(|part| part * 0.8 / (light + 0.1)),
        })
    }

    pub fn shared_by(&self, skins: usize) -> Self {
        Self {
            share: self.share / skins as f64,
            ..*self
        }
    }

    fn vividness(&self) -> f64 {
        match self.light > BLACK {
            true => self.tone[0].hypot(self.tone[1]),
            false => 0.0,
        }
    }

    fn weight(&self) -> f64 {
        self.share * self.vividness()
    }

    fn likeness(&self, other: &Self) -> f64 {
        let [red, yellow] = [0, 1].map(|part| self.tone[part] - other.tone[part]);
        let strength = |color: &Self| color.tone[0].hypot(color.tone[1]);
        let paler = (strength(self) - strength(other)).powi(2);
        let hue = (red.powi(2) + yellow.powi(2) - paler).max(0.0);
        let light = ((self.light - other.light) * LIGHTNESS).powi(2);
        (-(light + hue + paler * PALENESS.powi(2)) / NEAR.powi(2)).exp()
    }
}

pub fn of(name: &str) -> Option<&'static [Color]> {
    let name = split_name(name);
    let exact = KNOWN.get(&with_phase(&name.family, name.phase));
    exact.or_else(|| KNOWN.get(&name.family)).map(Vec::as_slice)
}

fn vivid(colors: &[Color]) -> Vec<Color> {
    let colors = colors.iter().copied();
    colors.filter(|color| color.vividness() > VIVID).collect()
}

fn covered(colors: &[Color], by: &[Color]) -> f64 {
    let total: f64 = colors.iter().map(Color::weight).sum();
    let matched: f64 = colors
        .iter()
        .map(|color| {
            let likeness = by.iter().map(|other| color.likeness(other));
            color.weight() * likeness.fold(0.0, f64::max)
        })
        .sum();
    matched / total
}

fn colorfulness(colors: &[Color]) -> f64 {
    let colors = colors.iter();
    colors
        .map(|color| color.share * (color.vividness() / STRONG).min(1.0))
        .sum()
}

pub fn score(colors: &[Color], wanted: &[Color]) -> u32 {
    let (own, wanted) = (vivid(colors), vivid(wanted));
    let (loud, asked) = (colorfulness(&own), colorfulness(&wanted));
    let calm = (1.0 - loud / LOUD).max(0.0);
    if wanted.is_empty() {
        return (calm * 100.0).round() as u32;
    }
    let shared = match own.is_empty() {
        true => 0.0,
        false => 0.75 * covered(&own, &wanted) + 0.25 * covered(&wanted, &own),
    };
    let blend = |part: f64, one: f64, other: f64| part * one + (1.0 - part) * other;
    let matched = blend((loud / COLORFUL).min(1.0), shared, CALM_SCORE);
    (blend((asked / COLORFUL).min(1.0), matched, calm) * 100.0).round() as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    const KNIFE: &str = "★ StatTrak™ Survival Knife | Doppler Phase 2 (Factory New)";

    fn fit(name: &str, to: &str) -> u32 {
        score(of(name).unwrap(), of(to).unwrap())
    }

    #[test]
    fn pink_goes_with_pink_and_not_with_orange() {
        let pink = fit("AWP | Fever Dream (Field-Tested)", KNIFE);
        let calm = fit("AWP | Printstream (Factory New)", KNIFE);
        let orange = fit("AWP | Asiimov (Field-Tested)", KNIFE);
        assert!(pink > calm && calm > orange, "{pink} > {calm} > {orange}");
        assert_eq!(fit(KNIFE, KNIFE), 100);
    }

    #[test]
    fn black_and_white_wants_calm_skins() {
        let to = "USP-S | Printstream (Factory New)";
        let calm = fit("AWP | The End (Factory New)", to);
        for loud in [
            "AK-47 | Wintergreen (Factory New)",
            "M4A1-S | Black Lotus (Factory New)",
            "AWP | Electric Hive (Factory New)",
        ] {
            let loud = fit(loud, to);
            assert!(calm > 90 && loud < 40, "{calm} {loud}");
        }
    }

    #[test]
    fn many_calm_skins_do_not_add_up_to_a_loud_one() {
        let calm = [
            "AK-47 | Redline (Field-Tested)",
            "AK-47 | Elite Build (Field-Tested)",
            "P2000 | Lifted Spirits (Field-Tested)",
            "SSG 08 | Memorial (Field-Tested)",
        ];
        let colors = calm.iter().flat_map(|name| of(name).unwrap());
        let wanted: Vec<_> = colors.map(|color| color.shared_by(calm.len())).collect();
        let fit = |name| score(of(name).unwrap(), &wanted);
        let (slate, rush) = (
            fit("AK-47 | Slate (Field-Tested)"),
            fit("P90 | Randy Rush (Field-Tested)"),
        );
        assert!(slate > 70 && rush < slate, "{slate} > {rush}");
    }

    #[test]
    fn a_dark_green_is_still_green() {
        let green = [Color::new("#1fae6a", 20.0).unwrap()];
        let rifle = |name| score(of(name).unwrap(), &green);
        let dark = rifle("AK-47 | Wintergreen (Factory New)");
        let grey = rifle("AK-47 | Slate (Factory New)");
        let red = rifle("AK-47 | Bloodsport (Factory New)");
        assert!(dark > 65 && grey == 50 && red < 20, "{dark} {grey} {red}");
    }

    #[test]
    fn a_wished_color_is_a_target_too() {
        let turquoise = [Color::new("#40d0c8", 20.0).unwrap()];
        let gloves = |name| score(of(name).unwrap(), &turquoise);
        let blue = gloves("★ Hand Wraps | Overprint (Field-Tested)");
        let red = gloves("★ Driver Gloves | Crimson Weave (Field-Tested)");
        assert!(blue > 60 && red < 20, "{blue} {red}");
        assert!(Color::new("türkis", 1.0).is_none());
    }
}
