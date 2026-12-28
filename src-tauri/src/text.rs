use skinwatch_core::euro;
use skinwatch_core::types::{AlertEvent, Cents};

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
