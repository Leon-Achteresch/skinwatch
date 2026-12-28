use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::{Value, json};
use skinwatch_core::http::{HttpError, parse_json};
use skinwatch_core::names::market_hash_name;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{asks, rows, trailing_phase};
use crate::{
    Coverage, FetchContext, Fetched, Market, MarketError, MarketQuote, Request, ask_each,
    market_info, merge_cheapest, unknown_fees,
};

const API: &str = "https://api.skinvault.gg/trading";
const HOMEPAGE: &str = "https://skinvault.gg/buy-csgo-skins";
const MAX_ITEMS: usize = 40;
const PAUSE: Duration = Duration::from_secs(1);

pub struct SkinVault;

#[async_trait]
impl Market for SkinVault {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            usable_in_germany: None,
            note: Some("Nur Kauf zum Geldpreis. Der Ankaufspreis ist nicht bekannt.".into()),
            ..market_info(
                "skinvault",
                "Skinvault",
                HOMEPAGE,
                MarketKind::TradeBot,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            payout_possible: false,
            note: Some("Mögliche Zahlungsgebühren beim Kauf sind nicht bekannt.".into()),
            ..unknown_fees()
        }
    }

    fn item_url(&self, _name: &str) -> String {
        HOMEPAGE.into()
    }

    fn coverage(&self) -> Coverage {
        Coverage::WantedOnly {
            max_items: MAX_ITEMS,
        }
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(15 * 60)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let requests = |name: &str| vec![request(&market_hash_name(name))];
        ask_each(context, MAX_ITEMS, PAUSE, requests, |name, answer| {
            parse(&market_hash_name(name), &answer?.body, context.rates)
        })
        .await
    }
}

fn request(name: &str) -> Request {
    let is_plain_knife = name.starts_with('★') && !name.contains('|');
    let route = if is_plain_knife {
        "get_items_by_name"
    } else {
        "get_all_items"
    };
    let body = json!({ "name": name, "site": "buy", "sort": "desc", "currency": "USD" });
    (format!("{API}/{route}"), Some(body))
}

#[derive(Deserialize)]
struct Answer {
    items: Value,
}

#[derive(Deserialize)]
struct Row {
    market_hash_name: String,
    price: f64,
    count: Option<u32>,
}

fn parse(searched: &str, body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let items = match parse_json::<Answer>(body)?.items {
        Value::Array(items) => items,
        Value::Object(items) => items.into_iter().map(|(_, item)| item).collect(),
        _ => return Err(HttpError::Decode("Artikelliste fehlt".into()).into()),
    };
    let quotes = rows::<Row>(items).flat_map(|row| {
        let (name, phase) = trailing_phase(&row.market_hash_name);
        let count = row.count.unwrap_or(1);
        rates
            .to_eur_cents(row.price / 100.0, "USD")
            .filter(|_| name == searched && count > 0)
            .map_or_else(Vec::new, |cents| asks(name, phase, cents, Some(count)))
    });
    Ok(merge_cheapest(quotes))
}

#[cfg(test)]
mod tests {
    use super::super::testing::{REDLINE, find, live, rates, without_dollars};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/skinvault.json");
    const DOPPLER: &str = "★ Karambit | Doppler (Factory New)";

    #[test]
    fn takes_the_cheapest_copy_of_exactly_the_searched_skin() {
        let quotes = parse(REDLINE, FIXTURE, &rates()).unwrap();
        assert_eq!(quotes, [MarketQuote::ask(REDLINE, 2010, Some(766))]);
    }

    #[test]
    fn every_phase_has_a_price_and_the_plain_name_takes_the_cheapest() {
        let quotes = parse(DOPPLER, FIXTURE, &rates()).unwrap();
        assert_eq!(quotes.len(), 8);
        let ruby = find(&quotes, "★ Karambit | Doppler Ruby (Factory New)");
        assert_eq!(ruby.ask_cents, Some(562_198));
        let cheapest = quotes.iter().filter_map(|quote| quote.ask_cents).min();
        assert_eq!(find(&quotes, DOPPLER).ask_cents, cheapest);
    }

    #[test]
    fn a_plain_knife_is_asked_copy_by_copy() {
        let (url, body) = request("★ Karambit");
        assert!(url.ends_with("/get_items_by_name"));
        assert_eq!(body.unwrap()["name"], "★ Karambit");
        assert!(request(DOPPLER).0.ends_with("/get_all_items"));
        let copies = r#"{"items":[{"market_hash_name":"★ Karambit","price":90576},{"market_hash_name":"★ Karambit","price":90576},{"market_hash_name":"★ Karambit","price":91362}]}"#;
        assert_eq!(
            parse("★ Karambit", copies.as_bytes(), &rates()).unwrap(),
            [MarketQuote::ask("★ Karambit", 72_461, Some(2))]
        );
    }

    #[test]
    fn unknown_skins_have_no_offer_and_broken_documents_are_errors() {
        for body in [r#"{"items":{}}"#, r#"{"items":[]}"#] {
            assert_eq!(parse(REDLINE, body.as_bytes(), &rates()).unwrap(), []);
        }
        for body in ["<html>", "{}", r#"{"items":7}"#] {
            assert!(matches!(
                parse(REDLINE, body.as_bytes(), &rates()),
                Err(MarketError::Http(HttpError::Decode(_)))
            ));
        }
        assert!(matches!(
            parse(REDLINE, FIXTURE, &without_dollars()),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_skinvault() {
        live(
            SkinVault,
            &[REDLINE, DOPPLER, "★ Karambit", "Fracture Case"],
        )
        .await;
    }
}
