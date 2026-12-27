use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::{market_hash_name, split_phase};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{asks, one_by_one, phase, rows};
use crate::{
    Coverage, FetchContext, Market, MarketError, MarketQuote, encode, market_info, merge_cheapest,
    unknown_fees,
};

const ITEMS: &str = "https://trading-api.skins.com/trading/items?per_page=200&sort=asc&order=market_value&auction=no";
const MAX_ITEMS: usize = 40;
const PAUSE: Duration = Duration::from_millis(600);

pub struct SkinsCom;

#[derive(Deserialize)]
struct Answer {
    data: Vec<Value>,
}

#[derive(Deserialize)]
struct Row {
    market_name: String,
    purchase_price: f64,
    auction_ends_at: Option<Value>,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let answer: Answer = parse_json(body)?;
    let quotes = rows::<Row>(answer.data)
        .filter(|row| row.auction_ends_at.is_none())
        .filter_map(|row| {
            let (name, phase) = row
                .market_name
                .rsplit_once(" - ")
                .and_then(|(name, code)| Some((name, Some(phase(code)?))))
                .unwrap_or((&row.market_name, None));
            Some(asks(
                name,
                phase,
                rates.to_eur_cents(row.purchase_price / 100.0, "USD")?,
                Some(1),
            ))
        });
    Ok(merge_cheapest(quotes.flatten()))
}

fn search(name: &str) -> String {
    let name = match split_phase(name) {
        (plain, Some(phase)) => format!("{plain} - {phase}"),
        (plain, None) => plain,
    };
    format!("{ITEMS}&search={}", encode(&name))
}

#[async_trait]
impl Market for SkinsCom {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            usable_in_germany: None,
            note: Some("Nur Kauf, weil die Verkaufsgebühr nicht dokumentiert ist. Preise nur für deine Skins.".into()),
            ..market_info("skinscom", "Skins.com", "https://skins.com", MarketKind::PeerToPeer, MarketAccess::Public)
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            note: Some("Gebühren beim Bezahlen sind nicht geprüft.".into()),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "https://skins.com/market?search={}",
            encode(&market_hash_name(name))
        )
    }

    fn coverage(&self) -> Coverage {
        Coverage::WantedOnly {
            max_items: MAX_ITEMS,
        }
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(600)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Vec<MarketQuote>, MarketError> {
        let urls = context
            .wanted
            .iter()
            .take(MAX_ITEMS)
            .map(|name| search(name))
            .collect();
        one_by_one(context, urls, PAUSE, |body| parse(body, context.rates)).await
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{REDLINE, find, live, rates, without_dollars};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/skinscom.json");

    #[test]
    fn takes_the_cheapest_listing_and_counts_the_rest() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(
            *find(&quotes, REDLINE),
            MarketQuote::ask(REDLINE, 2230, Some(2))
        );
        assert_eq!(
            find(&quotes, "★ Karambit | Doppler Ruby (Factory New)").ask_cents,
            Some(543_596)
        );
        assert_eq!(
            find(&quotes, "★ Karambit | Doppler (Factory New)").ask_cents,
            Some(89_640)
        );
        assert_eq!(
            find(
                &quotes,
                "★ StatTrak™ Karambit | Doppler Sapphire (Factory New)"
            )
            .ask_count,
            Some(1)
        );
    }

    #[test]
    fn auctions_are_not_offers_and_dashes_in_names_stay() {
        let body = br#"{"data":[
            {"market_name":"A - B","purchase_price":125,"auction_ends_at":null},
            {"market_name":"Auction","purchase_price":125,"auction_ends_at":1790276400}
        ]}"#;
        assert_eq!(
            parse(body, &rates()).unwrap(),
            vec![MarketQuote::ask("A - B", 100, Some(1))]
        );
    }

    #[test]
    fn useless_answers_are_errors() {
        assert!(matches!(
            parse(br#"{"success":false}"#, &rates()),
            Err(MarketError::Http(_))
        ));
        assert!(matches!(
            parse(FIXTURE, &without_dollars()),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    #[test]
    fn searches_with_the_phase_spelling_of_the_site() {
        let url = search("★ Karambit | Doppler Phase 2 (Factory New)");
        assert!(
            url.ends_with("Karambit%20%7C%20Doppler%20%28Factory%20New%29%20-%20Phase%202"),
            "{url}"
        );
    }

    #[tokio::test]
    #[ignore = "fragt Skins.com ab"]
    async fn live_skinscom() {
        live(
            SkinsCom,
            &[REDLINE, "★ Karambit | Doppler Phase 2 (Factory New)"],
        )
        .await;
    }
}
