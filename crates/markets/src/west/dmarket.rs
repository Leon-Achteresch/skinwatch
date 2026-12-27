use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::{Value, json};
use skinwatch_core::http::{Http, parse_json};
use skinwatch_core::names::market_hash_name;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Cents, Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{not_empty, rows};
use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info, unknown_fees,
};

const PRICES: &str = "https://api.dmarket.com/marketplace-api/v1/aggregated-prices";
const MAX_PAGES: usize = 60;
const PAUSE: Duration = Duration::from_millis(500);

pub struct DMarket;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Answer {
    aggregated_prices: Vec<Value>,
    #[serde(default)]
    next_cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    title: String,
    order_best_price: Option<Price>,
    order_count: String,
    offer_best_price: Option<Price>,
    offer_count: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Price {
    currency: String,
    amount: String,
}

fn side(price: Option<Price>, count: &str, rates: &Rates) -> Option<(Cents, u32)> {
    let count = count.parse().ok().filter(|count| *count > 0)?;
    let price = price?;
    Some((
        rates.to_eur_cents(price.amount.parse::<f64>().ok()? / 100.0, &price.currency)?,
        count,
    ))
}

fn parse(body: &[u8], rates: &Rates) -> Result<(Vec<MarketQuote>, Option<String>), MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let answer: Answer = parse_json(body)?;
    let quotes = rows::<Row>(answer.aggregated_prices).filter_map(|row| {
        let ask = side(row.offer_best_price, &row.offer_count, rates);
        let bid = side(row.order_best_price, &row.order_count, rates)
            .filter(|(bid, _)| ask.is_none_or(|(ask, _)| *bid <= ask));
        (ask.is_some() || bid.is_some()).then(|| MarketQuote {
            name: row.title,
            ask_cents: ask.map(|(cents, _)| cents),
            ask_count: ask.map(|(_, count)| count),
            bid_cents: bid.map(|(cents, _)| cents),
            bid_count: bid.map(|(_, count)| count),
        })
    });
    Ok((
        quotes.collect(),
        answer.next_cursor.filter(|cursor| !cursor.is_empty()),
    ))
}

async fn fetch_pages(
    http: &Http,
    url: &str,
    rates: &Rates,
    pause: Duration,
) -> Result<Vec<MarketQuote>, MarketError> {
    let mut quotes = Vec::new();
    let mut body = json!({"filter": {"game": "a8db"}, "limit": "1000"});
    for _ in 0..MAX_PAGES {
        let (page, cursor) = parse(&http.post_json(url, &[], &body).await?.body, rates)?;
        quotes.extend(page);
        let Some(cursor) = cursor.filter(|cursor| body["cursor"] != **cursor) else {
            break;
        };
        body["cursor"] = cursor.into();
        tokio::time::sleep(pause).await;
    }
    not_empty(quotes)
}

#[async_trait]
impl Market for DMarket {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            note: Some("Doppler-Phasen sind zusammengefasst. Abruf der Gesamtliste ist nicht dokumentiert.".into()),
            ..market_info("dmarket", "DMarket", "https://dmarket.com", MarketKind::PeerToPeer, MarketAccess::Public)
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 200,
            instant_sell_bps: Some(1_000),
            payout_fixed_cents: 94,
            payout_min_cents: 470,
            balance_reusable: true,
            confidence: Confidence::ThirdParty,
            source_url: Some("https://support.dmarket.com/hc/en-us/articles/51106363939857-How-much-does-P2P-trading-cost".into()),
            note: Some(
                "2 % im P2P-Verkauf mit Chrome-Erweiterung. Über den Bot und im Sofortverkauf 2 bis 10 %. Auszahlung ab 5 $ für etwa 1 $ ist nicht offiziell bestätigt."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        let name = encode(&market_hash_name(name));
        format!("https://dmarket.com/ingame-items/item-list/csgo-skins?title={name}")
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(600)
    }

    fn merges_phases(&self) -> bool {
        true
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        fetch_pages(context.http, PRICES, context.rates, PAUSE)
            .await
            .map(Fetched::from)
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::HttpError;
    use wiremock::matchers::body_partial_json;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::super::testing::{REDLINE, find, live, rates, without_dollars};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/dmarket.json");

    #[test]
    fn reads_offers_and_buy_orders() {
        let (quotes, cursor) = parse(FIXTURE, &rates()).unwrap();
        let redline = find(&quotes, REDLINE);
        assert_eq!(
            (redline.ask_cents, redline.ask_count),
            (Some(1935), Some(899))
        );
        assert_eq!(
            (redline.bid_cents, redline.bid_count),
            (Some(1909), Some(210))
        );
        assert_eq!(
            find(&quotes, "★ Bayonet | Doppler (Factory New)").ask_cents,
            Some(25_998)
        );
        assert_eq!(
            find(&quotes, "AUG | Contractor (Field-Tested)").bid_cents,
            None
        );
        assert_eq!(quotes.len(), 10);
        assert!(cursor.is_some());
    }

    #[test]
    fn an_item_without_offers_keeps_only_its_buy_order() {
        let (quotes, _) = parse(FIXTURE, &rates()).unwrap();
        let wanted = find(&quotes, "AK-47 | AUTOEXEC (Factory New)");
        assert_eq!(
            (wanted.ask_cents, wanted.ask_count, wanted.bid_cents),
            (None, None, Some(116_400))
        );
    }

    #[test]
    fn a_buy_order_above_the_cheapest_offer_is_not_for_every_copy() {
        let (quotes, _) = parse(FIXTURE, &rates()).unwrap();
        let asiimov = find(&quotes, "AK-47 | Asiimov (Field-Tested)");
        assert_eq!(
            (asiimov.ask_cents, asiimov.bid_cents, asiimov.bid_count),
            (Some(2551), None, None)
        );
    }

    #[test]
    fn useless_answers_are_errors() {
        assert!(matches!(
            parse(br#"{"message":"x"}"#, &rates()),
            Err(MarketError::Http(_))
        ));
        assert!(matches!(
            parse(FIXTURE, &without_dollars()),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    fn page(title: &str, cursor: &str) -> ResponseTemplate {
        let price = json!({"Currency": "USD", "Amount": "125"});
        ResponseTemplate::new(200).set_body_json(json!({
            "aggregatedPrices": [{
                "title": title, "orderBestPrice": null, "orderCount": "0", "offerBestPrice": price, "offerCount": "1"
            }],
            "nextCursor": cursor
        }))
    }

    #[tokio::test]
    async fn follows_the_cursor_to_the_last_page_and_never_in_circles() {
        for end in ["", "two"] {
            let server = MockServer::start().await;
            Mock::given(body_partial_json(json!({"cursor": "two"})))
                .respond_with(page("B", end))
                .expect(1)
                .mount(&server)
                .await;
            Mock::given(body_partial_json(
                json!({"filter": {"game": "a8db"}, "limit": "1000"}),
            ))
            .respond_with(page("A", "two"))
            .expect(1)
            .mount(&server)
            .await;
            let quotes = fetch_pages(&Http::default(), &server.uri(), &rates(), Duration::ZERO)
                .await
                .unwrap();
            assert_eq!(
                quotes,
                vec![
                    MarketQuote::ask("A", 100, Some(1)),
                    MarketQuote::ask("B", 100, Some(1))
                ]
            );
        }
    }

    #[tokio::test]
    async fn a_missing_page_fails_the_whole_list() {
        let server = MockServer::start().await;
        Mock::given(body_partial_json(json!({"cursor": "two"})))
            .respond_with(ResponseTemplate::new(429))
            .mount(&server)
            .await;
        Mock::given(body_partial_json(json!({"limit": "1000"})))
            .respond_with(page("A", "two"))
            .mount(&server)
            .await;
        let result = fetch_pages(&Http::default(), &server.uri(), &rates(), Duration::ZERO).await;
        assert!(matches!(
            result,
            Err(MarketError::Http(HttpError::RateLimited { .. }))
        ));
    }

    #[tokio::test]
    #[ignore = "fragt DMarket mit rund 28 Seiten ab"]
    async fn live_dmarket() {
        live(
            DMarket,
            &[
                REDLINE,
                "★ Karambit | Doppler (Factory New)",
                "Fracture Case",
            ],
        )
        .await;
    }
}
