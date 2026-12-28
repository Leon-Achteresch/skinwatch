mod csboard;
mod dmarket;
mod pirateswap;
mod skinbaron;
mod skinscom;
mod skinsell;
mod skinvault;
mod whitemarket;

use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde_json::Value;
use skinwatch_core::names::{PHASES, with_phase};
use skinwatch_core::types::Cents;

use crate::{FetchContext, MarketError, MarketQuote, SharedMarket};

pub fn all() -> Vec<SharedMarket> {
    vec![
        Arc::new(whitemarket::WhiteMarket),
        Arc::new(dmarket::DMarket),
        Arc::new(csboard::CsBoard),
        Arc::new(skinscom::SkinsCom),
        Arc::new(skinbaron::SkinBaron),
        Arc::new(pirateswap::PirateSwap),
        Arc::new(skinsell::SkinSell),
        Arc::new(skinvault::SkinVault),
    ]
}

fn rows<T: DeserializeOwned>(values: Vec<Value>) -> impl Iterator<Item = T> {
    values
        .into_iter()
        .filter_map(|value| serde_json::from_value(value).ok())
}

fn phase(code: &str) -> Option<&'static str> {
    let code: String = code.chars().filter(char::is_ascii_alphanumeric).collect();
    PHASES
        .into_iter()
        .find(|phase| phase.replace(' ', "").eq_ignore_ascii_case(&code))
}

fn asks(name: &str, phase: Option<&str>, cents: Cents, count: Option<u32>) -> Vec<MarketQuote> {
    let mut quotes = vec![MarketQuote::ask(name, cents, count)];
    if phase.is_some() {
        quotes.push(MarketQuote::ask(with_phase(name, phase), cents, count));
    }
    quotes
}

fn trailing_phase(name: &str) -> (&str, Option<&str>) {
    name.rsplit_once(" - ")
        .filter(|(_, phase)| PHASES.contains(phase))
        .map_or((name, None), |(name, phase)| (name, Some(phase)))
}

fn scripts<'a>(html: &'a str, tag: &'a str) -> impl Iterator<Item = &'a str> {
    let blocks = html.split(tag).skip(1);
    blocks.filter_map(|block| Some(block.split_once("</script>")?.0))
}

fn wanted_only(mut quotes: Vec<MarketQuote>, context: &FetchContext<'_>) -> Vec<MarketQuote> {
    quotes.retain(|quote| context.wanted.contains(&quote.name));
    quotes
}

fn not_empty(quotes: Vec<MarketQuote>) -> Result<Vec<MarketQuote>, MarketError> {
    if quotes.is_empty() {
        Err(MarketError::Empty)
    } else {
        Ok(quotes)
    }
}

#[cfg(test)]
mod testing {
    use skinwatch_core::http::Http;
    use skinwatch_core::rates::{RATES_URL, Rates};

    use super::*;
    use crate::Market;

    pub const REDLINE: &str = "AK-47 | Redline (Field-Tested)";

    pub fn rates() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: [("USD".into(), 1.25)].into(),
        }
    }

    pub fn without_dollars() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: Default::default(),
        }
    }

    pub fn find<'a>(quotes: &'a [MarketQuote], name: &str) -> &'a MarketQuote {
        let mut found = quotes.iter().filter(|quote| quote.name == name);
        let quote = found.next().unwrap_or_else(|| panic!("{name} fehlt"));
        assert!(found.next().is_none(), "{name} ist doppelt");
        quote
    }

    pub async fn live(market: impl Market, wanted: &[&str]) {
        let http = Http::default();
        let rates = Rates::fetch(&http, RATES_URL).await.unwrap();
        let wanted: Vec<_> = wanted.iter().map(|name| name.to_string()).collect();
        let start = std::time::Instant::now();
        let quotes = market
            .fetch(&FetchContext {
                http: &http,
                rates: &rates,
                key: None,
                wanted: &wanted,
            })
            .await
            .unwrap()
            .quotes;
        let bids = quotes
            .iter()
            .filter(|quote| quote.bid_cents.is_some())
            .count();
        println!(
            "{}: {} Preise, {bids} Gebote, {:?}",
            market.info().id,
            quotes.len(),
            start.elapsed()
        );
        for quote in quotes.iter().filter(|quote| wanted.contains(&quote.name)) {
            println!("{quote:?}");
        }
        assert!((500..=20_000).contains(&find(&quotes, REDLINE).ask_cents.unwrap()));
    }

    #[test]
    fn every_spelling_of_a_phase_is_understood() {
        for code in ["BLACK_PEARL", "blackpearl", "Black Pearl"] {
            assert_eq!(phase(code), Some("Black Pearl"));
        }
        assert_eq!(phase("phase2"), Some("Phase 2"));
        assert_eq!(phase("PHASE9"), None);
        assert_eq!(phase(""), None);
    }
}
