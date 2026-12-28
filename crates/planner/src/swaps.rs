use skinwatch_core::types::Cents;

const FINEST_SCALE: Cents = 50_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Tradable {
    pub credit: Cents,
    pub loss: Cents,
}

pub fn cheapest_swap(skins: &[Tradable], need: Cents) -> Option<Vec<usize>> {
    if need <= 0 {
        return None;
    }
    let unit = need / FINEST_SCALE + 1;
    let goal = usize::try_from((need + unit - 1) / unit).ok()?;
    let units = |credit: Cents| usize::try_from(credit / unit).unwrap_or(0).min(goal);
    let mut least = vec![None; goal + 1];
    least[0] = Some(0);
    let mut taken = Vec::with_capacity(skins.len());
    for skin in skins {
        let mut row = vec![false; goal + 1];
        let covers = units(skin.credit);
        if covers > 0 {
            for reached in (1..=goal).rev() {
                let before: Option<Cents> = least[reached.saturating_sub(covers)];
                let with = before.map(|loss| loss + skin.loss.max(0));
                if with.is_some_and(|with| least[reached].is_none_or(|known| with < known)) {
                    least[reached] = with;
                    row[reached] = true;
                }
            }
        }
        taken.push(row);
    }
    least[goal]?;
    let mut left = goal;
    let mut chosen = Vec::new();
    for (index, row) in taken.iter().enumerate().rev() {
        if row[left] {
            chosen.push(index);
            left = left.saturating_sub(units(skins[index].credit));
        }
    }
    chosen.reverse();
    Some(chosen)
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    fn skins(all: &[(Cents, Cents)]) -> Vec<Tradable> {
        all.iter()
            .map(|(credit, loss)| Tradable {
                credit: *credit,
                loss: *loss,
            })
            .collect()
    }

    fn loss(skins: &[Tradable], chosen: &[usize]) -> Cents {
        chosen.iter().map(|index| skins[*index].loss).sum()
    }

    #[test]
    fn the_cheapest_combination_wins_even_with_credit_left_over() {
        let skins = skins(&[(1_000, 900), (600, 400), (500, 350), (2_000, 1_900)]);
        assert_eq!(cheapest_swap(&skins, 1_050), Some(vec![1, 2]));
        assert_eq!(cheapest_swap(&skins, 1_000), Some(vec![1, 2]));
        assert_eq!(cheapest_swap(&skins, 500), Some(vec![2]));
        assert_eq!(cheapest_swap(&skins, 4_100), Some(vec![0, 1, 2, 3]));
    }

    #[test]
    fn nothing_is_proposed_when_the_credit_never_reaches() {
        assert_eq!(cheapest_swap(&skins(&[(1_000, 1), (999, 1)]), 2_000), None);
        assert_eq!(cheapest_swap(&skins(&[(0, 0), (-5, 0)]), 1), None);
        assert_eq!(cheapest_swap(&[], 100), None);
        assert_eq!(cheapest_swap(&skins(&[(100, 1)]), 0), None);
    }

    #[test]
    fn expensive_wishes_are_scaled_but_always_covered() {
        let skins = skins(&[(400_100, 380_000), (650_000, 600_000), (300_000, 250_000)]);
        assert_eq!(cheapest_swap(&skins, 700_000), Some(vec![0, 2]));
        assert_eq!(cheapest_swap(&skins, 700_099), Some(vec![1, 2]));
    }

    proptest! {
        #[test]
        fn matches_trying_every_combination(
            all in prop::collection::vec((0..400_i64, 0..400_i64), 1..9),
            need in 1..1_500_i64,
        ) {
            let skins = skins(&all);
            let best = (0..1_usize << skins.len())
                .map(|mask| (0..skins.len()).filter(|index| mask >> index & 1 == 1).collect::<Vec<_>>())
                .filter(|chosen| chosen.iter().map(|index| skins[*index].credit).sum::<Cents>() >= need)
                .map(|chosen| loss(&skins, &chosen))
                .min();
            let found = cheapest_swap(&skins, need);
            prop_assert_eq!(found.as_ref().map(|chosen| loss(&skins, chosen)), best);
            if let Some(chosen) = found {
                prop_assert!(chosen.iter().map(|index| skins[*index].credit).sum::<Cents>() >= need);
            }
        }
    }
}
