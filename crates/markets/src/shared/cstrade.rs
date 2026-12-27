use std::collections::HashMap;
use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::market_hash_name;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};

use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, market_info, merge_cheapest,
    unknown_fees,
};

const PRICES: &str = "https://cdn.cs.trade:2096/api/prices_CSGO";
const HOMEPAGE: &str = "https://cs.trade/";

pub struct CsTrade;

#[async_trait]
impl Market for CsTrade {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            usable_in_germany: None,
            note: Some("Nur Kauf aus dem Bot-Lager zum Geldpreis. Verkauf bringt nur Guthaben, keine Auszahlung.".into()),
            ..market_info("cstrade", "CS.Trade", HOMEPAGE, MarketKind::TradeBot, MarketAccess::Public)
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

    fn min_interval(&self) -> Duration {
        Duration::from_secs(15 * 60)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let response = context.http.get(PRICES, &[]).await?;
        parse(&response.body, context.rates).map(Fetched::from)
    }
}

#[derive(Deserialize)]
struct Row {
    available_lowest_store_price: Option<f64>,
    available_stock: u32,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let rows: HashMap<String, Value> = parse_json(body)?;
    let quotes = merge_cheapest(rows.into_iter().flat_map(|(name, row)| {
        let quote = Row::deserialize(row)
            .ok()
            .filter(|row| row.available_stock > 0)
            .and_then(|row| {
                let cents = rates.to_eur_cents(row.available_lowest_store_price?, "USD")?;
                Some(MarketQuote::ask(name, cents, Some(row.available_stock)))
            });
        let plain = quote.as_ref().and_then(|quote| {
            let name = market_hash_name(&quote.name);
            (name != quote.name).then(|| MarketQuote {
                name,
                ..quote.clone()
            })
        });
        [quote, plain].into_iter().flatten()
    }));
    if quotes.is_empty() {
        Err(MarketError::Empty)
    } else {
        Ok(quotes)
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::{Http, HttpError};

    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/cstrade.json");

    fn rates() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: [("USD".into(), 1.0695)].into(),
        }
    }

    fn ask(quotes: &[MarketQuote], name: &str) -> Option<(i64, u32)> {
        quotes
            .iter()
            .find(|quote| quote.name == name)
            .and_then(|quote| Some((quote.ask_cents?, quote.ask_count?)))
    }

    #[test]
    fn takes_the_money_price_of_the_cheapest_copy_in_stock() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(ask(&quotes, "Fracture Case"), Some((35, 71)));
        assert_eq!(
            ask(&quotes, "StatTrak™ AK-47 | Vulcan (Factory New)"),
            Some((115_115, 2))
        );
        assert!(quotes.iter().all(|quote| quote.bid_cents.is_none()));
    }

    #[test]
    fn phases_also_count_for_the_plain_name() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(
            ask(&quotes, "★ Karambit | Doppler Phase 1 (Factory New)"),
            Some((127_308, 1))
        );
        assert_eq!(
            ask(&quotes, "★ Karambit | Doppler (Factory New)"),
            Some((127_308, 1))
        );
        assert_eq!(
            ask(
                &quotes,
                "★ StatTrak™ Karambit | Gamma Doppler (Factory New)"
            ),
            Some((649_128, 1))
        );
        let two = r#"{"★ Bayonet | Doppler Ruby (Factory New)":{"available_lowest_store_price":300,"available_stock":1},
            "★ Bayonet | Doppler Phase 1 (Factory New)":{"available_lowest_store_price":100,"available_stock":2}}"#;
        assert_eq!(
            ask(
                &parse(two.as_bytes(), &rates()).unwrap(),
                "★ Bayonet | Doppler (Factory New)"
            ),
            Some((9350, 2))
        );
    }

    #[test]
    fn sold_out_unpriced_and_broken_rows_are_skipped() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        for name in [
            "AK-47 | Redline (Field-Tested)",
            "★ Karambit | Doppler Ruby (Factory New)",
            "Name Tag",
            "Broken Row",
        ] {
            assert_eq!(ask(&quotes, name), None, "{name}");
        }
        assert!(matches!(parse(b"{}", &rates()), Err(MarketError::Empty)));
        assert!(matches!(
            parse(b"[]", &rates()),
            Err(MarketError::Http(HttpError::Decode(_)))
        ));
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_cstrade() {
        let http = Http::default();
        let rates = Rates::fetch(&http, skinwatch_core::rates::RATES_URL)
            .await
            .unwrap();
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &[],
        };
        let quotes = CsTrade.fetch(&context).await.unwrap().quotes;
        let redline = ask(&quotes, "AK-47 | Redline (Field-Tested)");
        let case = ask(&quotes, "Fracture Case");
        println!(
            "cstrade: {} Preise, Redline {redline:?}, Fracture Case {case:?}",
            quotes.len()
        );
        assert!(quotes.len() > 1000);
        assert!(redline.is_none_or(|(cents, _)| (500..20_000).contains(&cents)));
        assert!(case.is_none_or(|(cents, _)| (10..200).contains(&cents)));
    }
}
