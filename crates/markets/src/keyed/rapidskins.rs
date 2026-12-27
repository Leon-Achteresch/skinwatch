use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::HttpError;
use skinwatch_core::names;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{FeeProfile, MarketInfo, MarketKind};

use super::{asks, field, finish, key, keyed_info};
use crate::{FetchContext, Fetched, Market, MarketError, MarketQuote, encode, unknown_fees};

const API: &str = "https://api.rapidskins.com/api/v1";

pub struct RapidSkins;

#[derive(Deserialize)]
struct Listing {
    price: f64,
    count: u32,
}

#[async_trait]
impl Market for RapidSkins {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            ..keyed_info(
                "rapidskins",
                "RapidSkins",
                "https://www.rapidskins.com",
                MarketKind::Shop,
                "https://www.rapidskins.com/account/api-key",
                "Nur das Recht LIST_STOCK vergeben.",
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            note: Some("Ankaufspreis steht erst nach der Anmeldung fest. Gebühren für Einzahlungen unbekannt.".into()),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "https://www.rapidskins.com/buy?search={}",
            encode(&names::market_hash_name(name))
        )
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(API, context).await.map(Fetched::from)
    }
}

async fn load(api: &str, context: &FetchContext<'_>) -> Result<Vec<MarketQuote>, MarketError> {
    let url = format!("{api}/stock/listings?appId=730");
    let response = context
        .http
        .get(&url, &[("x-api-key", key(context)?)])
        .await?;
    finish(parse(&response.body, context.rates)?, context.rates)
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    let Value::Object(listings) = field(body, "listings")? else {
        return Err(HttpError::Decode("Preisliste fehlt".into()).into());
    };
    let quotes = listings.into_iter().filter_map(|(name, listing)| {
        let listing: Listing = serde_json::from_value(listing)
            .ok()
            .filter(|listing: &Listing| listing.count > 0)?;
        let cents = rates.to_eur_cents(listing.price / 100.0, "USD")?;
        Some(match name.rsplit_once(" - ") {
            Some((base, phase)) if names::PHASES.contains(&phase) => {
                asks(base, Some(phase), cents, listing.count)
            }
            _ => asks(&name, None, cents, listing.count),
        })
    });
    Ok(quotes.flatten().collect())
}

#[cfg(test)]
mod tests {
    use wiremock::Mock;
    use wiremock::matchers::{header, method, path, query_param};

    use super::super::tests::{check_rejections, check_request, find, rates};
    use super::*;

    const FIXTURE: &str = include_str!("../../fixtures/rapidskins.json");

    #[test]
    fn moves_the_phase_from_the_end_into_the_name() {
        let quotes = finish(parse(FIXTURE.as_bytes(), &rates()).unwrap(), &rates()).unwrap();
        assert_eq!(quotes.len(), 8);
        assert_eq!(
            find(&quotes, "AK-47 | Redline (Field-Tested)").ask_cents,
            Some(3400)
        );
        let emerald = find(
            &quotes,
            "★ StatTrak™ Butterfly Knife | Gamma Doppler Emerald (Factory New)",
        );
        assert_eq!(emerald.ask_cents, Some(1_200_000));
        assert_eq!(
            find(
                &quotes,
                "★ StatTrak™ Butterfly Knife | Gamma Doppler (Factory New)"
            ),
            MarketQuote::ask(
                "★ StatTrak™ Butterfly Knife | Gamma Doppler (Factory New)",
                160_000,
                Some(2)
            )
        );
    }

    #[tokio::test]
    async fn asks_for_the_whole_stock_with_the_key_header() {
        let request = Mock::given(method("GET"))
            .and(path("/stock/listings"))
            .and(query_param("appId", "730"))
            .and(header("x-api-key", "geheim-4711"));
        check_request(FIXTURE, request, load).await;
        check_rejections(load).await;
    }
}
