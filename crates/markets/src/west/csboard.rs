use std::collections::HashMap;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::parse_json;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::not_empty;
use crate::{FetchContext, Fetched, Market, MarketError, MarketQuote, market_info, unknown_fees};

const PRICES: &str = "https://csboard.com/v1/public/prices";

pub struct CsBoard;

#[derive(Deserialize)]
struct Answer {
    currency: String,
    items: HashMap<String, Value>,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let answer: Answer = parse_json(body)?;
    let quotes = answer.items.into_iter().filter_map(|(name, price)| {
        Some(MarketQuote::ask(
            name,
            rates.to_eur_cents(price.as_f64()?, &answer.currency)?,
            None,
        ))
    });
    not_empty(quotes.collect())
}

#[async_trait]
impl Market for CsBoard {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            usable_in_germany: None,
            note: Some("Nur Kauf. Preis gilt oft nur Minuten. Billigste Skins meist bis 7 Tage gesperrt, Doppler gemischt.".into()),
            ..market_info(
                "csboard",
                "CSBoard",
                "https://csboard.com",
                MarketKind::Shop,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            note: Some("CSBoard nimmt 0 % auf Einzahlungen. Kosten für Karte oder Krypto-Netz kommen dazu und stehen erst beim Bezahlen fest.".into()),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        let name = name.replace('™', "").to_lowercase();
        let words: Vec<_> = name
            .split(|char: char| !char.is_ascii_alphanumeric())
            .filter(|word| !word.is_empty())
            .collect();
        format!("https://csboard.com/en/items/{}", words.join("-"))
    }

    fn merges_phases(&self) -> bool {
        true
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let response = context.http.get(PRICES, &[]).await?;
        parse(&response.body, context.rates).map(Fetched::from)
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{REDLINE, find, live, rates, without_dollars};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/csboard.json");

    #[test]
    fn reads_prices_and_skips_broken_rows() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(
            *find(&quotes, REDLINE),
            MarketQuote::ask(REDLINE, 1798, None)
        );
        assert_eq!(
            find(&quotes, "★ Karambit | Doppler (Factory New)").ask_cents,
            Some(91_280)
        );
        assert_eq!(
            find(&quotes, "AUG | Commando Company (Factory New)").ask_cents,
            Some(5)
        );
        assert_eq!(quotes.len(), 10);
    }

    #[test]
    fn useless_answers_are_errors() {
        assert!(matches!(
            parse(br#"{"currency":"USD","items":{}}"#, &rates()),
            Err(MarketError::Empty)
        ));
        assert!(matches!(
            parse(br#"{"error":"limit"}"#, &rates()),
            Err(MarketError::Http(_))
        ));
        assert!(matches!(
            parse(FIXTURE, &without_dollars()),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    #[test]
    fn links_use_the_spelling_of_the_site() {
        for (name, slug) in [
            (REDLINE, "ak-47-redline-field-tested"),
            (
                "★ StatTrak™ Karambit | Doppler (Factory New)",
                "stattrak-karambit-doppler-factory-new",
            ),
            (
                "★ Karambit | Doppler Black Pearl (Factory New)",
                "karambit-doppler-black-pearl-factory-new",
            ),
            (
                "Five-SeveN | Case Hardened (Factory New)",
                "five-seven-case-hardened-factory-new",
            ),
        ] {
            assert_eq!(
                CsBoard.item_url(name),
                format!("https://csboard.com/en/items/{slug}")
            );
        }
    }

    #[tokio::test]
    #[ignore = "fragt CSBoard ab"]
    async fn live_csboard() {
        live(CsBoard, &[REDLINE]).await;
    }
}
