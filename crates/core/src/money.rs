use crate::types::Cents;

pub fn euro(cents: Cents) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let cents = cents.unsigned_abs();
    let digits = (cents / 100).to_string();
    let mut euros = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            euros.push('.');
        }
        euros.push(digit);
    }
    format!("{sign}{euros},{:02}\u{a0}€", cents % 100)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_is_written_the_german_way() {
        for (cents, text) in [
            (0, "0,00\u{a0}€"),
            (5, "0,05\u{a0}€"),
            (99_999, "999,99\u{a0}€"),
            (100_000, "1.000,00\u{a0}€"),
            (123_456_789, "1.234.567,89\u{a0}€"),
            (-1_234, "-12,34\u{a0}€"),
        ] {
            assert_eq!(euro(cents), text);
        }
    }
}
