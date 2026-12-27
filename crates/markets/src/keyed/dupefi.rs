use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketInfo, MarketKind};

use super::{finish, key, keyed_info, rows};
use crate::{FetchContext, Fetched, Market, MarketError, MarketQuote, unknown_fees};

const API: &str = "https://dupe.fi/api/v1";
const WEARS: [(&str, &str); 5] = [
    (" (Factory New)", "fn"),
    (" (Minimal Wear)", "mw"),
    (" (Field-Tested)", "ft"),
    (" (Well-Worn)", "ww"),
    (" (Battle-Scarred)", "bs"),
];

pub struct DupeFi;

#[derive(Deserialize)]
struct Row {
    name: String,
    price: f64,
    count: u32,
    highest_buy_offer: Option<f64>,
    buy_offer_count: Option<u32>,
}

#[async_trait]
impl Market for DupeFi {
    fn info(&self) -> MarketInfo {
        keyed_info(
            "dupefi",
            "Dupe.fi",
            "https://dupe.fi",
            MarketKind::PeerToPeer,
            "https://dupe.fi/settings",
            "Kauf per Schlüssel im Konto auslassen.",
        )
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 150,
            balance_reusable: true,
            confidence: Confidence::ThirdParty,
            source_url: Some("https://dupe.fi".into()),
            note: Some("Handel in USDC, gerechnet wie US-Dollar. Kosten und Mindestbetrag der Auszahlung in Euro sind unbekannt und fehlen in der Rechnung.".into()),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        let (base, wear) = WEARS
            .iter()
            .find_map(|(suffix, code)| Some((name.strip_suffix(suffix)?, format!("?wear={code}"))))
            .unwrap_or((name, String::new()));
        format!("https://dupe.fi/market/cs2/item/{}{wear}", slug(base))
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(330)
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
    let url = format!("{api}/market/get-all-listings-summary?game=cs2");
    let response = context.http.get(&url, &[("Authorization", &token)]).await?;
    finish(parse(&response.body, context.rates)?, context.rates)
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    let quotes = rows::<Row>(body, "730")?
        .filter(|row| row.count > 0)
        .filter_map(|row| {
            let ask = rates.to_eur_cents(row.price, "USD")?;
            let bid = row
                .highest_buy_offer
                .filter(|bid| *bid <= row.price && !row.name.contains("Doppler"))
                .and_then(|bid| rates.to_eur_cents(bid, "USD"));
            Some(MarketQuote {
                bid_cents: bid,
                bid_count: bid.and(row.buy_offer_count),
                ..MarketQuote::ask(row.name, ask, Some(row.count))
            })
        });
    Ok(quotes.collect())
}

fn slug(name: &str) -> String {
    let name = name
        .to_lowercase()
        .replace('★', "star ")
        .replace('&', " and ");
    let name = name
        .replace('ö', "o")
        .replace(['á', 'ā'], "a")
        .replace('ñ', "n");
    let parts = name
        .split(|char: char| !char.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty());
    parts.collect::<Vec<_>>().join("-")
}

#[cfg(test)]
mod tests {
    use wiremock::Mock;
    use wiremock::matchers::{header, method, path, query_param};

    use super::super::tests::{check_rejections, check_request, find, rates};
    use super::*;

    const FIXTURE: &str = include_str!("../../fixtures/dupefi.json");

    #[test]
    fn reads_the_lowest_price_and_the_highest_buy_offer() {
        let quotes = parse(FIXTURE.as_bytes(), &rates()).unwrap();
        assert_eq!(quotes.len(), 6);
        assert_eq!(
            find(&quotes, "AK-47 | Aquamarine Revenge (Well-Worn)"),
            MarketQuote {
                name: "AK-47 | Aquamarine Revenge (Well-Worn)".into(),
                ask_cents: Some(23_599),
                ask_count: Some(34),
                bid_cents: Some(22_600),
                bid_count: Some(12),
            }
        );
        assert_eq!(
            find(&quotes, "MAG-7 | Storm (Battle-Scarred)").bid_cents,
            None
        );
    }

    #[test]
    fn buy_offers_that_only_fit_special_copies_are_not_a_bid() {
        let quotes = parse(FIXTURE.as_bytes(), &rates()).unwrap();
        for name in [
            "★ Karambit | Doppler (Factory New)",
            "★ Karambit | Case Hardened (Field-Tested)",
        ] {
            let quote = find(&quotes, name);
            assert!(quote.ask_cents.is_some(), "{name}");
            assert_eq!((quote.bid_cents, quote.bid_count), (None, None), "{name}");
        }
    }

    #[tokio::test]
    async fn asks_for_the_summary_with_the_key_as_bearer_token() {
        let request = Mock::given(method("GET"))
            .and(path("/market/get-all-listings-summary"))
            .and(query_param("game", "cs2"))
            .and(header("Authorization", "Bearer geheim-4711"));
        check_request(FIXTURE, request, load).await;
        check_rejections(load).await;
    }

    #[test]
    fn builds_the_same_links_as_the_site() {
        for (name, link) in [
            ("AK-47 | Redline (Field-Tested)", "ak-47-redline?wear=ft"),
            (
                "★ StatTrak™ Skeleton Knife | Doppler Phase 1 (Factory New)",
                "star-stattrak-skeleton-knife-doppler-phase-1?wear=fn",
            ),
            (
                "★ Skeleton Knife | Doppler Sapphire (Minimal Wear)",
                "star-skeleton-knife-doppler-sapphire?wear=mw",
            ),
            (
                "P250 | Black & Tan (Well-Worn)",
                "p250-black-and-tan?wear=ww",
            ),
            (
                "AUG | Flame Jörmungandr (Battle-Scarred)",
                "aug-flame-jormungandr?wear=bs",
            ),
            (
                "AWP | Queen's Gambit (Factory New)",
                "awp-queen-s-gambit?wear=fn",
            ),
            (
                "M4A4 | 龍王 (Dragon King) (Field-Tested)",
                "m4a4-dragon-king?wear=ft",
            ),
            (
                "Sticker | 3DMAX (Holo) | Katowice 2014",
                "sticker-3dmax-holo-katowice-2014",
            ),
        ] {
            assert_eq!(
                DupeFi.item_url(name),
                format!("https://dupe.fi/market/cs2/item/{link}")
            );
        }
    }
}
