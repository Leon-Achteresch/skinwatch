use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::names;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketInfo, MarketKind};

use super::{asks, finish, key, keyed_info, rows};
use crate::{FetchContext, Fetched, Market, MarketError, MarketQuote, encode, unknown_fees};

const API: &str = "https://api.shadowpay.com/api/v2";

pub struct ShadowPay;

#[derive(Deserialize)]
struct Row {
    steam_market_hash_name: String,
    price: f64,
    volume: u32,
    phase: Option<String>,
}

#[async_trait]
impl Market for ShadowPay {
    fn info(&self) -> MarketInfo {
        keyed_info(
            "shadowpay",
            "ShadowPay",
            "https://shadowpay.com",
            MarketKind::PeerToPeer,
            "https://shadowpay.com/profile",
            "Schlüssel kann auch kaufen.",
        )
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 500,
            payout_bps: 500,
            payout_min_cents: 4_700,
            balance_reusable: true,
            confidence: Confidence::ThirdParty,
            source_url: Some("https://shadowpay.com/faq".into()),
            note: Some(
                "Auszahlung per Karte ab etwa 50 $, nicht offiziell bestätigt. Erlös 8 Tage gesperrt. Einzahlungsgebühr unbekannt."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "https://shadowpay.com/csgo-items?search={}",
            encode(&names::market_hash_name(name))
        )
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(600)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(API, context).await.map(Fetched::from)
    }
}

async fn load(api: &str, context: &FetchContext<'_>) -> Result<Vec<MarketQuote>, MarketError> {
    let token = format!("Bearer {}", key(context)?);
    let url = format!("{api}/user/items/prices?project=csgo");
    let response = context.http.get(&url, &[("Authorization", &token)]).await?;
    finish(parse(&response.body, context.rates)?, context.rates)
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    let quotes = rows::<Row>(body, "data")?
        .filter(|row| row.volume > 0)
        .filter_map(|row| {
            let cents = rates.to_eur_cents(row.price, "USD")?;
            Some(asks(
                &row.steam_market_hash_name,
                row.phase.as_deref(),
                cents,
                row.volume,
            ))
        });
    Ok(quotes.flatten().collect())
}

#[cfg(test)]
mod tests {
    use wiremock::Mock;
    use wiremock::matchers::{header, method, path, query_param};

    use super::super::tests::{check_rejections, check_request, find, rates};
    use super::*;

    const FIXTURE: &str = include_str!("../../fixtures/shadowpay.json");

    #[test]
    fn gives_every_phase_its_own_price_and_the_plain_name_the_cheapest() {
        let quotes = finish(parse(FIXTURE.as_bytes(), &rates()).unwrap(), &rates()).unwrap();
        assert_eq!(quotes.len(), 9);
        assert_eq!(
            find(&quotes, "MAG-7 | Storm (Battle-Scarred)").ask_cents,
            Some(10)
        );
        assert_eq!(
            find(&quotes, "★ Karambit | Doppler Ruby (Factory New)").ask_cents,
            Some(640_000)
        );
        assert_eq!(
            find(&quotes, "★ Karambit | Doppler (Factory New)"),
            MarketQuote::ask("★ Karambit | Doppler (Factory New)", 96_000, Some(3))
        );
    }

    #[tokio::test]
    async fn asks_for_all_prices_with_the_key_as_bearer_token() {
        let request = Mock::given(method("GET"))
            .and(path("/user/items/prices"))
            .and(query_param("project", "csgo"))
            .and(header("Authorization", "Bearer geheim-4711"));
        check_request(FIXTURE, request, load).await;
        check_rejections(load).await;
    }
}
