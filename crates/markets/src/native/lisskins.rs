use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::http::parse_json;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{Row, ask, valid, with_plain_names};
use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info, unknown_fees,
};

const PRICES_URL: &str = "https://lis-skins.com/market_export_json/csgo.json";
const MARKET_URL: &str = "https://lis-skins.com/market/csgo/";

pub struct LisSkins;

#[derive(Deserialize)]
struct Item {
    name: String,
    price: f64,
    count: u32,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let quotes = valid(parse_json::<Vec<Row<Item>>>(body)?)
        .filter_map(|item| ask(rates, &item.name, item.price, "USD", item.count))
        .collect();
    with_plain_names(quotes)
}

#[async_trait]
impl Market for LisSkins {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            usable_in_germany: None,
            note: Some("Nur zum Kaufen: Der Ankaufspreis des Bots ist nicht öffentlich".into()),
            ..market_info(
                "lisskins",
                "LIS-Skins",
                "https://lis-skins.com",
                MarketKind::Shop,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            payout_bps: 350,
            payout_fixed_cents: 50,
            payout_min_cents: 94,
            balance_reusable: true,
            confidence: Confidence::ThirdParty,
            source_url: Some("https://steamdb.com/en/markets/lis-skins".into()),
            note: Some(
                "Keine Käufergebühr bekannt. Die Einzahlungsgebühr hängt von der Zahlungsart ab und steht erst vor dem Bezahlen fest."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        if name.contains("Doppler (") {
            return MARKET_URL.into();
        }
        let lower = name.to_lowercase();
        let words: Vec<_> = lower
            .split(|char: char| char.is_whitespace() || ":|()™-?龍王".contains(char))
            .filter(|word| !word.is_empty())
            .collect();
        format!("{MARKET_URL}{}/", encode(&words.join("-")))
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

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/lisskins.json");

    #[test]
    fn reads_dollars_and_adds_the_plain_name() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(ask_of(&quotes, REDLINE), Some((2429, 2834)));
        assert_eq!(
            ask_of(&quotes, "★ Karambit | Doppler Black Pearl (Factory New)"),
            Some((786_906, 4))
        );
        let plain = quotes
            .iter()
            .find(|quote| quote.name == "★ Karambit | Doppler (Factory New)")
            .unwrap();
        assert_eq!(plain.ask_cents, Some(102_861));
        assert_eq!(quotes.len(), 13);
        assert!(matches!(
            parse(FIXTURE, &no_rates()),
            Err(MarketError::MissingRate("USD"))
        ));
        assert!(matches!(parse(b"[]", &rates()), Err(MarketError::Empty)));
    }

    #[test]
    fn links_equal_the_item_pages_of_the_source() {
        let items: Vec<serde_json::Value> = serde_json::from_slice(FIXTURE).unwrap();
        let mut checked = 0;
        for item in items {
            let (Some(name), Some(page)) = (item["name"].as_str(), item["url"].as_str()) else {
                continue;
            };
            assert_eq!(LisSkins.item_url(name), page);
            checked += 1;
        }
        assert_eq!(checked, 14);
        assert_eq!(
            LisSkins.item_url("★ Karambit | Doppler (Factory New)"),
            MARKET_URL
        );
    }

    #[tokio::test]
    #[ignore = "echtes Netz"]
    async fn live_lisskins() {
        check_live(&LisSkins).await;
    }
}
