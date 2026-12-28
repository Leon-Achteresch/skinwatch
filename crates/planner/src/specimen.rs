use skinwatch_core::types::Cents;

const ENOUGH_FLOATS: usize = 8;
const ENOUGH_STICKER_SALES: usize = 5;
const CHEAPEST_STICKERS: f64 = 500.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sale {
    pub float_value: f64,
    pub float_factor: f64,
    pub price: f64,
    pub base_price: f64,
    pub stickers: f64,
    pub charm: f64,
}

fn is_factor(factor: f64) -> bool {
    (0.1..=100.0).contains(&factor)
}

pub fn float_factor(sales: &[Sale], float_value: f64) -> Option<f64> {
    let mut known: Vec<(f64, f64)> = sales
        .iter()
        .filter(|sale| (0.0..=1.0).contains(&sale.float_value) && is_factor(sale.float_factor))
        .map(|sale| (sale.float_value, sale.float_factor))
        .collect();
    if known.len() < ENOUGH_FLOATS || !(0.0..=1.0).contains(&float_value) {
        return None;
    }
    known.sort_by(|a, b| a.0.total_cmp(&b.0));
    let above = known.partition_point(|(float, _)| *float < float_value);
    let Some(&(high, high_factor)) = known.get(above) else {
        return known.last().map(|(_, factor)| *factor);
    };
    let Some(&(low, low_factor)) = above.checked_sub(1).and_then(|below| known.get(below)) else {
        return Some(high_factor);
    };
    let share = (float_value - low) / (high - low);
    Some(low_factor + share * (high_factor - low_factor))
}

pub fn sticker_share(sales: &[Sale]) -> Option<f64> {
    let mut shares: Vec<f64> = sales
        .iter()
        .filter(|sale| sale.stickers >= CHEAPEST_STICKERS && is_factor(sale.float_factor))
        .map(|sale| {
            let plain = sale.base_price * sale.float_factor + sale.charm;
            ((sale.price - plain) / sale.stickers).clamp(0.0, 1.0)
        })
        .filter(|share| share.is_finite())
        .collect();
    if shares.len() < ENOUGH_STICKER_SALES {
        return None;
    }
    shares.sort_by(f64::total_cmp);
    Some(shares[(shares.len() - 1) / 2])
}

pub fn is_worth_more(premium: Cents, base: Cents) -> bool {
    premium >= 200 && premium * 10 >= base
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sale(float_value: f64, float_factor: f64) -> Sale {
        Sale {
            float_value,
            float_factor,
            price: 2_400.0,
            base_price: 2_400.0,
            stickers: 0.0,
            charm: 0.0,
        }
    }

    fn redline() -> Vec<Sale> {
        [
            (0.16, 1.99),
            (0.20, 1.49),
            (0.25, 1.08),
            (0.30, 1.0),
            (0.32, 0.99),
            (0.33, 0.99),
            (0.35, 0.99),
            (0.36, 0.99),
        ]
        .map(|(float, factor)| sale(float, factor))
        .to_vec()
    }

    #[test]
    fn values_between_two_sales_are_interpolated_and_the_ends_stay_flat() {
        let sales = redline();
        for (float, factor) in [
            (0.20, 1.49),
            (0.18, 1.74),
            (0.275, 1.04),
            (0.15, 1.99),
            (0.379, 0.99),
        ] {
            let found = float_factor(&sales, float).unwrap();
            assert!((found - factor).abs() < 1e-9, "{float}: {found}");
        }
    }

    #[test]
    fn too_few_or_broken_sales_give_no_number() {
        let mut sales = redline();
        assert_eq!(float_factor(&sales, 1.5), None);
        sales[0].float_factor = f64::NAN;
        assert_eq!(float_factor(&sales, 0.2), None);
        assert_eq!(float_factor(&redline()[1..], 0.2), None);
        let same = vec![sale(0.2, 1.5); 8];
        assert_eq!(float_factor(&same, 0.2), Some(1.5));
    }

    #[test]
    fn the_sticker_share_is_the_median_of_real_sales() {
        let with = |price: f64, stickers: f64| Sale {
            price,
            stickers,
            charm: 100.0,
            ..sale(0.3, 1.0)
        };
        let mut sales = vec![
            with(2_550.0, 1_000.0),
            with(2_600.0, 1_000.0),
            with(2_700.0, 1_000.0),
            with(9_000.0, 1_000.0),
            with(100.0, 1_000.0),
            with(9_000.0, 499.0),
        ];
        assert_eq!(sticker_share(&sales), Some(0.1));
        sales.remove(0);
        assert_eq!(sticker_share(&sales), None);
    }

    #[test]
    fn a_warning_needs_ten_percent_and_two_euros() {
        assert!(is_worth_more(200, 2_000));
        assert!(!is_worth_more(199, 100));
        assert!(!is_worth_more(200, 2_001));
    }
}
