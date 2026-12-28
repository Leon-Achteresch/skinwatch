use skinwatch_core::euro;
use skinwatch_core::types::Cents;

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
    fn tooltip_tells_the_net_result() {
        assert_eq!(tooltip(None), "Skinwatch");
        assert_eq!(tooltip(Some(0)), "Skinwatch: Geht genau auf");
        assert_eq!(tooltip(Some(990)), "Skinwatch: Dir bleiben 9,90\u{a0}€");
        assert_eq!(tooltip(Some(-990)), "Skinwatch: Du zahlst noch 9,90\u{a0}€");
    }
}
