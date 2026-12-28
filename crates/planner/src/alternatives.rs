use skinwatch_core::names::{is_plain_doppler, wear_rank};
use skinwatch_core::types::{Alternative, AlternativeKind, Cents, Edition, SkinVariant};

const MOST: usize = 3;
const BETTER_WEAR_PERCENT: Cents = 105;
const WORSE_WEAR_PERCENT: Cents = 85;

fn cost(variant: &SkinVariant) -> Option<Cents> {
    variant.buy.as_ref().map(|range| range.low_cents)
}

fn wear(variant: &SkinVariant) -> Option<usize> {
    variant.wear.as_deref().and_then(wear_rank)
}

pub fn alternatives(name: &str, variants: &[SkinVariant]) -> Vec<Alternative> {
    let wanted = variants.iter().find(|variant| variant.item.name == name);
    let Some((wanted, price)) = wanted.and_then(|wanted| Some((wanted, cost(wanted)?))) else {
        return Vec::new();
    };
    let kind_of = |variant: &SkinVariant, cost: Cents| {
        let is_same = (variant.edition, &variant.phase) == (wanted.edition, &wanted.phase);
        let is_upgrade = variant.edition == wanted.edition || variant.edition != Edition::Normal;
        let costs_at_most = |percent: Cents| cost * 100 <= price * percent;
        let (found, wished) = (wear(variant), wear(wanted));
        if is_same && found < wished && costs_at_most(BETTER_WEAR_PERCENT) {
            Some(AlternativeKind::BetterWear)
        } else if !is_same && is_upgrade && found <= wished && cost <= price {
            Some(AlternativeKind::OtherEdition)
        } else if is_same && found > wished && costs_at_most(WORSE_WEAR_PERCENT) {
            Some(AlternativeKind::WorseWear)
        } else {
            None
        }
    };
    let mut found: Vec<_> = variants
        .iter()
        .filter(|variant| !is_plain_doppler(&variant.item.name))
        .filter_map(|variant| {
            let cost = cost(variant)?;
            Some(Alternative {
                kind: kind_of(variant, cost)?,
                variant: variant.clone(),
                difference_cents: cost - price,
            })
        })
        .collect();
    found.sort_by_key(|alternative| (alternative.kind as u8, alternative.difference_cents));
    found.truncate(MOST);
    found
}

#[cfg(test)]
mod tests {
    use skinwatch_core::names::unpriced_variant;
    use skinwatch_core::types::{CatalogItem, PriceRange};

    use super::*;

    fn variant(name: &str, cents: impl Into<Option<Cents>>) -> SkinVariant {
        let item = CatalogItem {
            name: name.into(),
            image_url: None,
            category: None,
            rarity_color: None,
        };
        SkinVariant {
            buy: cents.into().map(|low_cents| PriceRange {
                low_cents,
                low_market_id: "a".into(),
                low_market_name: "A".into(),
                high_cents: low_cents,
                high_market_id: "a".into(),
                high_market_name: "A".into(),
                offers: 4,
            }),
            ..unpriced_variant(item)
        }
    }

    fn found(name: &str, variants: &[SkinVariant]) -> Vec<(AlternativeKind, String, Cents)> {
        alternatives(name, variants)
            .into_iter()
            .map(|found| (found.kind, found.variant.item.name, found.difference_cents))
            .collect()
    }

    #[test]
    fn limits_are_105_percent_for_better_and_85_percent_for_worse_wear() {
        let wanted = "M4A1-S | Fade (Minimal Wear)";
        let check = |better: Cents, worse: Cents| {
            found(
                wanted,
                &[
                    variant("M4A1-S | Fade (Factory New)", better),
                    variant(wanted, 10_000),
                    variant("M4A1-S | Fade (Field-Tested)", worse),
                ],
            )
        };
        assert_eq!(
            check(10_500, 8_500),
            [
                (
                    AlternativeKind::BetterWear,
                    "M4A1-S | Fade (Factory New)".to_owned(),
                    500
                ),
                (
                    AlternativeKind::WorseWear,
                    "M4A1-S | Fade (Field-Tested)".to_owned(),
                    -1_500
                ),
            ]
        );
        assert_eq!(check(10_501, 8_501), []);
    }

    #[test]
    fn another_edition_must_not_cost_more_or_look_worse() {
        let wanted = "AK-47 | Redline (Field-Tested)";
        let variants = [
            variant(wanted, 2_000),
            variant("StatTrak™ AK-47 | Redline (Field-Tested)", 2_000),
            variant("StatTrak™ AK-47 | Redline (Minimal Wear)", 2_001),
            variant("StatTrak™ AK-47 | Redline (Well-Worn)", 900),
        ];
        assert_eq!(
            found(wanted, &variants),
            [(
                AlternativeKind::OtherEdition,
                "StatTrak™ AK-47 | Redline (Field-Tested)".to_owned(),
                0
            )]
        );
        let stattrak = "StatTrak™ AK-47 | Redline (Field-Tested)";
        assert_eq!(
            found(stattrak, &variants)
                .iter()
                .map(|(_, name, _)| name.as_str())
                .collect::<Vec<_>>(),
            [
                "StatTrak™ AK-47 | Redline (Minimal Wear)",
                "StatTrak™ AK-47 | Redline (Well-Worn)"
            ]
        );
    }

    #[test]
    fn a_doppler_without_phase_is_never_proposed() {
        let wanted = "★ Karambit | Doppler Phase 2 (Factory New)";
        let variants = [
            variant(wanted, 100_000),
            variant("★ Karambit | Doppler (Factory New)", 80_000),
            variant("★ Karambit | Doppler Phase 4 (Factory New)", 99_000),
            variant("★ Karambit | Doppler Ruby (Factory New)", None),
        ];
        assert_eq!(
            found(wanted, &variants),
            [(
                AlternativeKind::OtherEdition,
                "★ Karambit | Doppler Phase 4 (Factory New)".to_owned(),
                -1_000
            )]
        );
    }

    #[test]
    fn at_most_three_and_the_biggest_advantage_first() {
        let wanted = "P250 | Sand Dune (Battle-Scarred)";
        let variants = [
            variant("P250 | Sand Dune (Factory New)", 104),
            variant("P250 | Sand Dune (Minimal Wear)", 90),
            variant("P250 | Sand Dune (Field-Tested)", 95),
            variant("Souvenir P250 | Sand Dune (Factory New)", 50),
            variant(wanted, 100),
        ];
        let names: Vec<_> = found(wanted, &variants)
            .into_iter()
            .map(|(_, _, difference)| difference)
            .collect();
        assert_eq!(names, [-10, -5, 4]);
        assert_eq!(found("P250 | Sand Dune (Well-Worn)", &variants), []);
        let unpriced = [
            variant(wanted, None),
            variant("P250 | Sand Dune (Factory New)", 1),
        ];
        assert_eq!(found(wanted, &unpriced), []);
    }
}
