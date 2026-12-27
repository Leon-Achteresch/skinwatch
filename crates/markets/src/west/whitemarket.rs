use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::split_phase;
use skinwatch_core::now_ms;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{asks, not_empty, phase, rows};
use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info, merge_cheapest,
    unknown_fees,
};

const PRICES: &str = "https://export.white.market/v1/prices/730.json";
const MAX_AGE_HOURS: i64 = 6;

pub struct WhiteMarket;

#[derive(Deserialize)]
struct Row {
    market_hash_name: String,
    price: String,
    market_product_link: String,
    market_product_count: u32,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let quotes = rows::<Row>(parse_json::<Vec<Value>>(body)?)
        .filter(|row| row.market_product_count > 0)
        .filter_map(|row| {
            let cents = rates.to_eur_cents(row.price.parse().ok()?, "USD")?;
            let phase = row
                .market_product_link
                .split_once("csgoPhase=")
                .and_then(|(_, code)| phase(code));
            Some(asks(
                &row.market_hash_name,
                phase,
                cents,
                Some(row.market_product_count),
            ))
        });
    not_empty(merge_cheapest(quotes.flatten()))
}

async fn fetch_from(url: &str, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
    let response = context.http.get(url, &[]).await?;
    let priced_at = response.last_modified.map(|at| at.timestamp_millis());
    if priced_at.is_some_and(|at| now_ms() - at >= MAX_AGE_HOURS * 3_600_000) {
        return Err(MarketError::Outdated(MAX_AGE_HOURS));
    }
    Ok(Fetched {
        priced_at,
        ..parse(&response.body, context.rates)?.into()
    })
}

#[async_trait]
impl Market for WhiteMarket {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            note: Some("Auszahlung nur in Kryptowährung, keine Überweisung bekannt.".into()),
            ..market_info(
                "whitemarket",
                "White.Market",
                "https://white.market",
                MarketKind::PeerToPeer,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 500,
            payout_bps: 300,
            payout_min_cents: 940,
            purchase_min_cents: 940,
            deposit_bps: 300,
            balance_reusable: true,
            confidence: Confidence::Official,
            source_url: Some("https://white.market/faq".into()),
            note: Some(
                "Ein- und Auszahlung kosten 1 bis 3 %, gerechnet wird mit 3 %. Beides erst ab 10 $. Erlös erst nach etwa 8 Tagen frei."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        let (plain, phase) = split_phase(name);
        let link = format!(
            "https://white.market/item?appId=730&nameHash={}",
            encode(&plain)
        );
        match phase {
            Some(phase) => format!(
                "{link}&csgoPhase={}",
                phase
                    .to_uppercase()
                    .replace("PHASE ", "PHASE")
                    .replace(' ', "_")
            ),
            None => link,
        }
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        fetch_from(PRICES, context).await
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::Http;
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::super::testing::{REDLINE, find, live, rates, without_dollars};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/whitemarket.json");

    #[test]
    fn reads_prices_and_keeps_doppler_phases_apart() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(
            *find(&quotes, REDLINE),
            MarketQuote::ask(REDLINE, 2134, Some(3131))
        );
        assert_eq!(
            find(&quotes, "AUG | Commando Company (Factory New)").ask_cents,
            Some(2)
        );
        assert_eq!(
            find(
                &quotes,
                "★ Butterfly Knife | Doppler Black Pearl (Factory New)"
            )
            .ask_cents,
            Some(972_818)
        );
        assert_eq!(
            find(&quotes, "★ Butterfly Knife | Doppler Phase 3 (Factory New)").ask_cents,
            Some(160_742)
        );
        assert_eq!(
            find(&quotes, "★ Butterfly Knife | Doppler (Factory New)").ask_cents,
            Some(160_742)
        );
        assert_eq!(
            find(&quotes, "Sticker | Doppler Poison Frog (Foil)").ask_cents,
            Some(2380)
        );
    }

    #[test]
    fn two_finishes_with_one_name_become_the_cheaper_one() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(
            find(&quotes, "★ Bayonet | Blue Steel (Field-Tested)").ask_cents,
            Some(14_510)
        );
    }

    #[test]
    fn rows_without_stock_and_broken_rows_are_skipped() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert!(
            !quotes
                .iter()
                .any(|quote| quote.name == "Clutch Case" || quote.name == "Broken")
        );
    }

    #[test]
    fn useless_answers_are_errors() {
        assert!(matches!(parse(b"[]", &rates()), Err(MarketError::Empty)));
        assert!(matches!(
            parse(b"<html>", &rates()),
            Err(MarketError::Http(_))
        ));
        assert!(matches!(
            parse(FIXTURE, &without_dollars()),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    #[test]
    fn links_open_the_exact_phase() {
        let link = WhiteMarket.item_url("★ Karambit | Doppler Black Pearl (Factory New)");
        assert!(
            link.ends_with("Karambit%20%7C%20Doppler%20%28Factory%20New%29&csgoPhase=BLACK_PEARL"),
            "{link}"
        );
        assert!(
            WhiteMarket
                .item_url("★ Karambit | Doppler Phase 2 (Factory New)")
                .ends_with("&csgoPhase=PHASE2")
        );
        assert!(!WhiteMarket.item_url(REDLINE).contains("csgoPhase"));
    }

    #[tokio::test]
    async fn an_old_file_is_refused_and_a_newer_one_brings_its_own_time() {
        let server = MockServer::start().await;
        for (route, date) in [
            ("/old", "Sun, 27 Dec 2020 20:29:00 GMT"),
            ("/new", "Sat, 27 Dec 2098 20:29:00 GMT"),
        ] {
            Mock::given(path(route))
                .respond_with(
                    ResponseTemplate::new(200)
                        .insert_header("Last-Modified", date)
                        .set_body_bytes(FIXTURE),
                )
                .mount(&server)
                .await;
        }
        let (http, rates) = (Http::default(), rates());
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &[],
        };
        let old = fetch_from(&format!("{}/old", server.uri()), &context).await;
        assert!(matches!(old, Err(MarketError::Outdated(MAX_AGE_HOURS))));
        let new = fetch_from(&format!("{}/new", server.uri()), &context)
            .await
            .unwrap();
        assert_eq!(new.priced_at, Some(4_070_550_540_000));
    }

    #[tokio::test]
    #[ignore = "fragt White.Market ab"]
    async fn live_whitemarket() {
        live(WhiteMarket, &[REDLINE]).await;
    }
}
