use skinwatch_core::types::{AlertEvent, Cents};

fn euro(cents: Cents) -> String {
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

pub fn alert(alert: &AlertEvent) -> String {
    format!(
        "{}\n{} bei {}",
        alert.item.name,
        euro(alert.total_cents),
        alert.market_name
    )
}

pub fn tooltip(net_cents: Option<Cents>) -> String {
    match net_cents {
        None => "Skinwatch".into(),
        Some(0) => "Skinwatch: Geht genau auf".into(),
        Some(net) if net < 0 => format!("Skinwatch: Du zahlst noch {}", euro(net.saturating_neg())),
        Some(net) => format!("Skinwatch: Dir bleiben {}", euro(net)),
    }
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

    #[test]
    fn notification_names_item_amount_and_market() {
        let event: AlertEvent = serde_json::from_value(serde_json::json!({
            "id": 1,
            "entryId": 1,
            "side": "buy",
            "item": { "name": "AK-47 | Redline (Field-Tested)", "imageUrl": null, "rarityColor": null },
            "marketName": "Skinport",
            "totalCents": 123_450,
            "targetCents": 125_000,
            "url": "https://skinport.com/",
            "at": 0,
            "seen": false,
        }))
        .unwrap();
        assert_eq!(
            alert(&event),
            "AK-47 | Redline (Field-Tested)\n1.234,50\u{a0}€ bei Skinport"
        );
    }

    #[test]
    fn tooltip_tells_the_net_result() {
        assert_eq!(tooltip(None), "Skinwatch");
        assert_eq!(tooltip(Some(0)), "Skinwatch: Geht genau auf");
        assert_eq!(tooltip(Some(990)), "Skinwatch: Dir bleiben 9,90\u{a0}€");
        assert_eq!(tooltip(Some(-990)), "Skinwatch: Du zahlst noch 9,90\u{a0}€");
    }
}
