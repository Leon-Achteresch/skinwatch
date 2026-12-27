use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::http::{Http, parse_json};
use skinwatch_core::names::market_hash_name;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{Row, ask, valid, with_plain_names};
use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info, merge_cheapest,
    unknown_fees,
};

const PRICES_URL: &str = "https://market.csgo.com/api/v2/prices";

pub struct MarketCsgo;

#[derive(Deserialize)]
#[serde(bound(deserialize = "T: serde::de::DeserializeOwned"))]
struct Prices<T> {
    currency: String,
    items: Vec<Row<T>>,
}

#[derive(Deserialize)]
struct Listing {
    market_hash_name: String,
    price: String,
    volume: u32,
}

#[derive(Deserialize)]
struct Order {
    market_hash_name: String,
    price: f64,
    volume: u32,
}

fn parse(
    listings: &[u8],
    orders: Option<&[u8]>,
    rates: &Rates,
) -> Result<Vec<MarketQuote>, MarketError> {
    let listings: Prices<Listing> = parse_json(listings)?;
    let asks: Vec<_> = valid(listings.items)
        .filter_map(|item| {
            ask(
                rates,
                &item.market_hash_name,
                item.price.parse().ok()?,
                &listings.currency,
                item.volume,
            )
        })
        .collect();
    if asks.is_empty() {
        return Err(MarketError::Empty);
    }
    let bids = orders
        .and_then(|body| parse_json::<Prices<Order>>(body).ok())
        .into_iter()
        .flat_map(|orders| {
            let currency = orders.currency;
            valid(orders.items)
                .filter(|order| order.volume > 0)
                .filter_map(move |order| {
                    Some(MarketQuote {
                        name: order.market_hash_name,
                        ask_cents: None,
                        ask_count: None,
                        bid_cents: Some(rates.to_eur_cents(order.price, &currency)?),
                        bid_count: Some(order.volume),
                    })
                })
        });
    with_plain_names(merge_cheapest(asks.into_iter().chain(bids)))
}

async fn load(http: &Http, rates: &Rates, base: &str) -> Result<Vec<MarketQuote>, MarketError> {
    let (listings_url, orders_url) = (
        format!("{base}/EUR.json"),
        format!("{base}/orders/EUR.json"),
    );
    let (listings, orders) = tokio::join!(http.get(&listings_url, &[]), http.get(&orders_url, &[]));
    parse(
        &listings?.body,
        orders.ok().map(|orders| orders.body).as_deref(),
        rates,
    )
}

#[async_trait]
impl Market for MarketCsgo {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            usable_in_germany: None,
            note: Some("Ob eine Auszahlung nach Deutschland klappt, ist nicht bestätigt".into()),
            ..market_info(
                "marketcsgo",
                "Market.CSGO",
                "https://market.csgo.com",
                MarketKind::PeerToPeer,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 500,
            payout_bps: 500,
            balance_reusable: true,
            confidence: Confidence::ThirdParty,
            source_url: Some("https://market.csgo.com/en/faq/withdrawals/what%20is%20the%20commission%20for%20withdrawing%20money%3f?id=136".into()),
            note: Some(
                "Mindestauszahlung unbekannt, kleine Beträge können mehr als 5 % kosten: Kleine Verkäufe wirken zu gut. Erlös 8 Tage gesperrt. Einzahlungsgebühr unbekannt."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "https://market.csgo.com/de/?search={}",
            encode(&market_hash_name(name))
        )
    }

    fn merges_phases(&self) -> bool {
        true
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(context.http, context.rates, PRICES_URL)
            .await
            .map(Fetched::from)
    }
}

#[cfg(test)]
mod tests {
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::super::testing::{REDLINE, ask_of, check_live, no_rates};
    use super::*;

    const LISTINGS: &[u8] = include_bytes!("../../fixtures/marketcsgo.json");
    const ORDERS: &[u8] = include_bytes!("../../fixtures/marketcsgo_orders.json");

    fn quote<'a>(quotes: &'a [MarketQuote], name: &str) -> &'a MarketQuote {
        quotes.iter().find(|quote| quote.name == name).unwrap()
    }

    #[test]
    fn merges_listings_with_buy_orders() {
        let quotes = parse(LISTINGS, Some(ORDERS), &no_rates()).unwrap();
        let redline = quote(&quotes, REDLINE);
        assert_eq!(
            (redline.ask_cents, redline.ask_count),
            (Some(2547), Some(351))
        );
        assert_eq!(
            (redline.bid_cents, redline.bid_count),
            (Some(2282), Some(264))
        );
        let only_listed = quote(&quotes, "AUG | Commando Company (Battle-Scarred)");
        assert_eq!(
            (only_listed.ask_cents, only_listed.bid_cents),
            (Some(1), None)
        );
        let only_wanted = quote(&quotes, "AK-47 | Consequence of the Jinn (Factory New)");
        assert_eq!(
            (only_wanted.ask_cents, only_wanted.bid_cents),
            (None, Some(132_160))
        );
        assert_eq!(quotes.len(), 12);
    }

    #[test]
    fn unusable_listings_are_an_error_and_unusable_orders_are_not() {
        assert!(matches!(
            parse(br#"{"success":false}"#, Some(ORDERS), &no_rates()),
            Err(MarketError::Http(_))
        ));
        let empty = br#"{"currency":"EUR","items":[]}"#;
        assert!(matches!(
            parse(empty, Some(ORDERS), &no_rates()),
            Err(MarketError::Empty)
        ));
        assert_eq!(
            parse(LISTINGS, Some(b"<html>"), &no_rates()).unwrap().len(),
            11
        );
    }

    #[tokio::test]
    async fn a_failed_orders_request_keeps_the_asks() {
        let server = MockServer::start().await;
        for (route, answer) in [
            (
                "/EUR.json",
                ResponseTemplate::new(200).set_body_bytes(LISTINGS),
            ),
            ("/orders/EUR.json", ResponseTemplate::new(502)),
        ] {
            Mock::given(path(route))
                .respond_with(answer)
                .mount(&server)
                .await;
        }
        let http = Http::default();
        let quotes = load(&http, &no_rates(), &server.uri()).await.unwrap();
        assert_eq!(ask_of(&quotes, REDLINE), Some((2547, 351)));
        assert!(quotes.iter().all(|quote| quote.bid_cents.is_none()));

        let missing = format!("{}/orders", server.uri());
        assert!(matches!(
            load(&http, &no_rates(), &missing).await,
            Err(MarketError::Http(_))
        ));
    }

    #[test]
    fn links_search_without_the_phase() {
        assert_eq!(
            MarketCsgo.item_url("★ Karambit | Doppler Phase 2 (Factory New)"),
            "https://market.csgo.com/de/?search=%E2%98%85%20Karambit%20%7C%20Doppler%20%28Factory%20New%29"
        );
    }

    #[tokio::test]
    #[ignore = "echtes Netz"]
    async fn live_marketcsgo() {
        let quotes = check_live(&MarketCsgo).await;
        assert!(quote(&quotes, REDLINE).bid_cents.is_some());
    }
}
