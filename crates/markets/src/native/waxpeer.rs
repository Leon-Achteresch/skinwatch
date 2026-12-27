use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::http::parse_json;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{Row, ask, slug, valid, with_plain_names};
use crate::{FetchContext, Fetched, Market, MarketError, MarketQuote, market_info, unknown_fees};

const PRICES_URL: &str = "https://api.waxpeer.com/v1/prices?game=csgo";

pub struct Waxpeer;

#[derive(Deserialize)]
struct Prices {
    items: Vec<Row<Item>>,
}

#[derive(Deserialize)]
struct Item {
    name: String,
    count: u32,
    min: f64,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let quotes = valid(parse_json::<Prices>(body)?.items)
        .filter_map(|item| ask(rates, &item.name, item.min / 1000.0, "USD", item.count))
        .collect();
    with_plain_names(quotes)
}

#[async_trait]
impl Market for Waxpeer {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            note: Some("Auszahlung nur per PayPal ab 150 $ oder als Krypto, nicht per SEPA".into()),
            ..market_info(
                "waxpeer",
                "Waxpeer",
                "https://waxpeer.com",
                MarketKind::PeerToPeer,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 600,
            payout_bps: 500,
            payout_min_cents: 14_100,
            deposit_bps: 150,
            deposit_fixed_cents: 33,
            purchase_min_cents: 470,
            balance_reusable: true,
            confidence: Confidence::Official,
            source_url: Some("https://waxpeer.com/faq/fees-withdraw".into()),
            note: Some(
                "Verkauf 2 % nur mit Waxpeer-App, sonst 6 %. Gerechnet mit PayPal: 5 % ab 150 $. Einzahlung ab 5 $. USDT über Polygon kostet 1 % ab 5 $. Keine SEPA-Auszahlung."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!("https://waxpeer.com/{}/item", slug(name))
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let response = context.http.get(PRICES_URL, &[]).await?;
        parse(&response.body, context.rates).map(Fetched::from)
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{REDLINE, ask_of, check_live, no_rates, rates};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/waxpeer.json");

    #[test]
    fn reads_thousandths_of_dollars_and_phases() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(ask_of(&quotes, REDLINE), Some((2451, 2609)));
        assert_eq!(
            ask_of(&quotes, "P250 | Sand Dune (Battle-Scarred)"),
            Some((1, 132))
        );
        assert_eq!(
            ask_of(&quotes, "★ Karambit | Doppler Phase 2 (Factory New)"),
            Some((162_853, 73))
        );
        assert_eq!(
            ask_of(&quotes, "★ Karambit | Doppler (Factory New)"),
            Some((102_861, 346))
        );
        assert_eq!(
            ask_of(&quotes, "★ StatTrak™ Nomad Knife | Doppler (Minimal Wear)"),
            Some((192_849, 1))
        );
        assert_eq!(quotes.len(), 15);
        assert!(matches!(
            parse(FIXTURE, &no_rates()),
            Err(MarketError::MissingRate("USD"))
        ));
        assert!(matches!(
            parse(br#"{"success":false}"#, &rates()),
            Err(MarketError::Http(_))
        ));
    }

    #[test]
    fn links_open_the_page_of_the_phase() {
        assert_eq!(
            Waxpeer.item_url("★ Karambit | Doppler Phase 2 (Factory New)"),
            "https://waxpeer.com/karambit-doppler-phase-2-factory-new/item"
        );
    }

    #[tokio::test]
    #[ignore = "echtes Netz"]
    async fn live_waxpeer() {
        check_live(&Waxpeer).await;
    }
}
