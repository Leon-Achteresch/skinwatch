use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::names;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketInfo, MarketKind};

use super::{asks, finish, key, keyed_info, rows};
use crate::{FetchContext, Fetched, Market, MarketError, MarketQuote, encode, unknown_fees};

const API: &str = "https://api.cs.deals";

pub struct CsDeals;

#[derive(Deserialize)]
struct Row {
    market_hash_name: String,
    lowest_listing_price: f64,
    stock: u32,
}

#[async_trait]
impl Market for CsDeals {
    fn info(&self) -> MarketInfo {
        keyed_info(
            "csdeals",
            "CS.Deals",
            "https://cs.deals",
            MarketKind::PeerToPeer,
            "https://cs.deals/settings",
            "Schlüssel kann auch kaufen und auszahlen.",
        )
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 200,
            balance_reusable: true,
            confidence: Confidence::ThirdParty,
            source_url: Some("https://cs.deals/fees".into()),
            note: Some(
                "2 % sind offiziell. Kosten und Mindestbetrag der Auszahlung zeigt CS.Deals erst beim Auszahlen, sie fehlen in der Rechnung."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "https://cs.deals/market/csgo?search={}",
            encode(&names::market_hash_name(name))
        )
    }

    fn merges_phases(&self) -> bool {
        true
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(API, context).await.map(Fetched::from)
    }
}

async fn load(api: &str, context: &FetchContext<'_>) -> Result<Vec<MarketQuote>, MarketError> {
    let token = format!("Bearer {}", key(context)?);
    let url = format!("{api}/public/v1/prices/all?app_id=730");
    let response = context.http.get(&url, &[("Authorization", &token)]).await?;
    finish(parse(&response.body, context.rates)?, context.rates)
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    let quotes = rows::<Row>(body, "prices")?
        .filter(|row| row.stock > 0)
        .filter_map(|row| {
            let cents = rates.to_eur_cents(row.lowest_listing_price / 100.0, "USD")?;
            Some(asks(&row.market_hash_name, None, cents, row.stock))
        });
    Ok(quotes.flatten().collect())
}

#[cfg(test)]
mod tests {
    use wiremock::Mock;
    use wiremock::matchers::{header, method, path, query_param};

    use super::super::tests::{check_rejections, check_request, find, rates};
    use super::*;

    const FIXTURE: &str = include_str!("../../fixtures/csdeals.json");

    #[test]
    fn reads_the_cheapest_listing_and_never_the_suggested_price() {
        let quotes = parse(FIXTURE.as_bytes(), &rates()).unwrap();
        assert_eq!(quotes.len(), 6);
        let redline = find(&quotes, "AK-47 | Redline (Field-Tested)");
        assert_eq!(
            redline,
            MarketQuote::ask("AK-47 | Redline (Field-Tested)", 3400, Some(12))
        );
        assert_eq!(
            find(&quotes, "MAG-7 | Storm (Battle-Scarred)").ask_cents,
            Some(2)
        );
        assert_eq!(
            find(&quotes, "★ Karambit | Doppler (Factory New)").ask_cents,
            Some(80_000)
        );
    }

    #[tokio::test]
    async fn asks_for_all_prices_with_the_key_as_bearer_token() {
        let request = Mock::given(method("GET"))
            .and(path("/public/v1/prices/all"))
            .and(query_param("app_id", "730"))
            .and(header("Authorization", "Bearer geheim-4711"));
        check_request(FIXTURE, request, load).await;
        check_rejections(load).await;
    }

    #[test]
    fn links_to_the_search_without_the_phase() {
        assert_eq!(
            CsDeals.item_url("★ Karambit | Doppler Phase 2 (Factory New)"),
            "https://cs.deals/market/csgo?search=%E2%98%85%20Karambit%20%7C%20Doppler%20%28Factory%20New%29"
        );
    }
}
