use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::http::HttpError;
use skinwatch_core::names::{PHASES, is_plain_doppler, market_hash_name, split_phase};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{asks, scripts, wanted_only};
use crate::{
    Coverage, FetchContext, Fetched, Market, MarketError, MarketQuote, market_info, one_by_one,
    unknown_fees,
};

const HOMEPAGE: &str = "https://skinsell.gg/market";
const MAX_ITEMS: usize = 40;
const PAUSE: Duration = Duration::from_secs(1);

pub struct SkinSell;

#[async_trait]
impl Market for SkinSell {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            note: Some("Nur Kauf, Zahlung in Krypto. Der Ankaufspreis ist nicht bekannt.".into()),
            ..market_info(
                "skinsell",
                "SkinSell",
                HOMEPAGE,
                MarketKind::Shop,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            balance_reusable: true,
            payout_possible: false,
            source_url: Some("https://skinsell.gg/terms".into()),
            note: Some(
                "Gebühren zeigt die Seite erst vor dem Bezahlen. Guthaben lässt sich nicht auszahlen."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!("{HOMEPAGE}/{}", slug(name))
    }

    fn coverage(&self) -> Coverage {
        Coverage::WantedOnly {
            max_items: MAX_ITEMS,
        }
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(15 * 60)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let fetched = one_by_one(context, MAX_ITEMS, PAUSE, pages, |name, answer| {
            parse(&market_hash_name(name), &answer?.body, context.rates)
        })
        .await?;
        Ok(Fetched {
            quotes: wanted_only(fetched.quotes, context),
            ..fetched
        })
    }
}

fn slug(name: &str) -> String {
    let (name, phase) = split_phase(name);
    let name = format!("{name} {}", phase.unwrap_or_default()).to_lowercase();
    let words: Vec<_> = name
        .split(|char: char| !char.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    words.join("-")
}

fn pages(name: &str) -> Vec<String> {
    let page = SkinSell.item_url(name);
    if !is_plain_doppler(name) {
        return vec![page];
    }
    let is_gamma = name.contains("Gamma Doppler");
    PHASES
        .into_iter()
        .filter(|phase| match *phase {
            "Emerald" => is_gamma,
            "Ruby" | "Sapphire" | "Black Pearl" => !is_gamma,
            _ => true,
        })
        .map(|phase| format!("{page}-{}", slug(phase)))
        .collect()
}

#[derive(Deserialize)]
struct Product {
    name: String,
    offers: Offer,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Offer {
    price_currency: String,
    price: String,
    availability: String,
    url: String,
}

fn parse(searched: &str, body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let html = String::from_utf8_lossy(body);
    if html.contains("<title>Item not found</title>") {
        return Ok(Vec::new());
    }
    let product = scripts(&html, r#"<script type="application/ld+json">"#)
        .find_map(|block| serde_json::from_str::<Product>(block).ok())
        .filter(|product| product.name == searched)
        .ok_or_else(|| HttpError::Decode("Preis fehlt auf der Seite".into()))?;
    let offer = product.offers;
    if !offer.availability.ends_with("/InStock") {
        return Ok(Vec::new());
    }
    let price = offer.price.parse().ok();
    let cents = price
        .and_then(|price| rates.to_eur_cents(price, &offer.price_currency))
        .ok_or_else(|| HttpError::Decode("Preis ist nicht lesbar".into()))?;
    let phase = PHASES.into_iter().find(|phase| {
        is_plain_doppler(searched) && offer.url.ends_with(&format!("-{}", slug(phase)))
    });
    Ok(asks(searched, phase, cents, None))
}

#[cfg(test)]
mod tests {
    use super::super::testing::{REDLINE, find, live, rates, without_dollars};
    use super::*;

    const FIXTURE: &str = include_str!("../../fixtures/skinsell.html");
    const MISSING: &[u8] = include_bytes!("../../fixtures/skinsell_missing.html");
    const DOPPLER: &str = "★ Karambit | Doppler (Factory New)";
    const PHASE: &str = "★ Karambit | Doppler Phase 2 (Factory New)";

    #[test]
    fn reads_the_price_and_the_phase_of_the_page() {
        let quotes = parse(DOPPLER, FIXTURE.as_bytes(), &rates()).unwrap();
        assert_eq!(quotes.len(), 2);
        for name in [DOPPLER, PHASE] {
            assert_eq!(*find(&quotes, name), MarketQuote::ask(name, 135_382, None));
        }
    }

    #[test]
    fn missing_and_sold_out_skins_have_no_offer() {
        assert_eq!(parse(DOPPLER, MISSING, &rates()).unwrap(), []);
        let sold_out = FIXTURE.replace("schema.org/InStock", "schema.org/OutOfStock");
        assert_eq!(parse(DOPPLER, sold_out.as_bytes(), &rates()).unwrap(), []);
    }

    #[test]
    fn pages_of_other_skins_and_pages_without_a_price_are_errors() {
        let unreadable = FIXTURE.replace("1692.27\",\"avail", "-\",\"avail");
        for (name, body) in [
            (REDLINE, FIXTURE),
            (DOPPLER, "<html>"),
            (DOPPLER, unreadable.as_str()),
        ] {
            assert!(matches!(
                parse(name, body.as_bytes(), &rates()),
                Err(MarketError::Http(HttpError::Decode(_)))
            ));
        }
        assert!(matches!(
            parse(DOPPLER, FIXTURE.as_bytes(), &without_dollars()),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    #[test]
    fn addresses_match_the_site_map() {
        for (name, page) in [
            (
                "StatTrak™ AK-47 | Redline (Field-Tested)",
                "stattrak-ak-47-redline-field-tested",
            ),
            (PHASE, "karambit-doppler-factory-new-phase-2"),
            (
                "Desert Eagle | Emerald Jörmungandr (Well-Worn)",
                "desert-eagle-emerald-j-rmungandr-well-worn",
            ),
        ] {
            assert_eq!(pages(name), [format!("https://skinsell.gg/market/{page}")]);
        }
        assert_eq!(pages(DOPPLER).len(), 7);
        let gamma = pages("★ Karambit | Gamma Doppler (Factory New)");
        assert_eq!(gamma.len(), 5);
        assert!(gamma[4].ends_with("/karambit-gamma-doppler-factory-new-emerald"));
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_skinsell() {
        live(SkinSell, &[REDLINE, DOPPLER, PHASE, "Fracture Case"]).await;
    }
}
