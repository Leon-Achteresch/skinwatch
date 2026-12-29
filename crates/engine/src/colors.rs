use std::collections::HashMap;
use std::sync::LazyLock;

use skinwatch_core::names::{split_name, with_phase};

const VIVID: f64 = 0.07;
const NEAR: f64 = 0.11;
const LIGHTNESS: f64 = 0.35;
const CALM_SCORE: f64 = 0.5;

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
    lab: [f64; 3],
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
        let lab = [
            0.210_454_255_3 * long + 0.793_617_785 * middle - 0.004_072_046_8 * short,
            1.977_998_495_1 * long - 2.428_592_205 * middle + 0.450_593_709_9 * short,
            0.025_904_037_1 * long + 0.782_771_766_2 * middle - 0.808_675_766 * short,
        ];
        Some(Self { rgb, share, lab })
    }

    fn vividness(&self) -> f64 {
        let [_, a, b] = self.lab;
        a.hypot(b)
    }

    fn weight(&self) -> f64 {
        self.share * self.vividness()
    }

    fn likeness(&self, other: &Self) -> f64 {
        let [light, a, b] = [0, 1, 2].map(|part| self.lab[part] - other.lab[part]);
        let distance = (light * LIGHTNESS).powi(2) + a.powi(2) + b.powi(2);
        (-distance / NEAR.powi(2)).exp()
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

pub fn score(colors: &[Color], wanted: &[Color]) -> u32 {
    let (own, wanted) = (vivid(colors), vivid(wanted));
    let share = |colors: &[Color]| colors.iter().map(|color| color.share).sum::<f64>();
    let fit = match (own.is_empty(), wanted.is_empty()) {
        (true, true) => 1.0,
        (true, false) => CALM_SCORE,
        (false, true) => (1.0 - share(&own) / 40.0).max(0.0),
        (false, false) => {
            let fit = 0.75 * covered(&own, &wanted) + 0.25 * covered(&wanted, &own);
            fit * (0.7 + 0.3 * (share(&own) / 25.0).min(1.0))
        }
    };
    (fit * 100.0).round() as u32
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
    fn a_wished_color_is_a_target_too() {
        let turquoise = [Color::new("#40d0c8", 1.0).unwrap()];
        let gloves = |name| score(of(name).unwrap(), &turquoise);
        let blue = gloves("★ Hand Wraps | Overprint (Field-Tested)");
        let red = gloves("★ Driver Gloves | Crimson Weave (Field-Tested)");
        assert!(blue > 60 && red < 20, "{blue} {red}");
        assert!(Color::new("türkis", 1.0).is_none());
    }
}
