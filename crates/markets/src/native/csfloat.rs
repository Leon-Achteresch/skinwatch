use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::market_hash_name;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{Row, ask, valid, with_plain_names};
use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info, unknown_fees,
};

const PRICES_URL: &str = "https://csfloat.com/api/v1/listings/price-list";

pub struct CsFloat;

#[derive(Deserialize)]
struct Item {
    market_hash_name: String,
    quantity: u32,
    min_price: f64,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let quotes = valid(parse_json::<Vec<Row<Item>>>(body)?)
        .filter_map(|item| {
            ask(
                rates,
                &item.market_hash_name,
                item.min_price / 100.0,
                "USD",
                item.quantity,
            )
        })
        .collect();
    with_plain_names(quotes)
}

#[async_trait]
impl Market for CsFloat {
    fn info(&self) -> MarketInfo {
        market_info(
            "csfloat",
            "CSFloat",
            "https://csfloat.com",
            MarketKind::PeerToPeer,
            MarketAccess::Public,
        )
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 200,
            payout_bps: 350,
            payout_min_cents: 470,
            deposit_bps: 280,
            balance_reusable: true,
            confidence: Confidence::Official,
            source_url: Some("https://csfloat.com/faq#withdrawals/fees".into()),
            note: Some(
                "Auszahlung 2,5 % plus bis 1 % Umrechnung in Euro. Erlös erst nach etwa 8 Tagen frei. Einzahlung per Karte 2,8 % laut CSFloat-Blog von 2023."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "https://csfloat.com/search?market_hash_name={}",
            encode(&market_hash_name(name))
        )
    }

    fn merges_phases(&self) -> bool {
        true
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

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/csfloat.json");

    #[test]
    fn reads_dollar_cents_and_skips_unusable_rows() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(ask_of(&quotes, REDLINE), Some((2300, 3389)));
        assert_eq!(
            ask_of(&quotes, "StatTrak™ AK-47 | Redline (Field-Tested)"),
            Some((5045, 589))
        );
        assert_eq!(
            ask_of(&quotes, "P250 | Sand Dune (Battle-Scarred)"),
            Some((3, 223))
        );
        assert_eq!(
            ask_of(&quotes, "★ Karambit | Doppler (Factory New)"),
            Some((102_085, 697))
        );
        assert_eq!(quotes.len(), 10);
        assert!(matches!(
            parse(FIXTURE, &no_rates()),
            Err(MarketError::MissingRate("USD"))
        ));
        assert!(matches!(parse(b"[]", &rates()), Err(MarketError::Empty)));
    }

    #[test]
    fn links_search_without_the_phase() {
        assert_eq!(
            CsFloat.item_url("★ Karambit | Doppler Phase 2 (Factory New)"),
            "https://csfloat.com/search?market_hash_name=%E2%98%85%20Karambit%20%7C%20Doppler%20%28Factory%20New%29"
        );
    }

    #[tokio::test]
    #[ignore = "echtes Netz"]
    async fn live_csfloat() {
        check_live(&CsFloat).await;
    }
}
