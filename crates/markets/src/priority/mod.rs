mod csmarketapi;
mod csmoneytrade;
pub mod steam;
mod tradeit;

use std::sync::Arc;

use crate::SharedMarket;

pub fn all() -> Vec<SharedMarket> {
    let mut markets: Vec<SharedMarket> = vec![
        Arc::new(steam::Steam),
        Arc::new(tradeit::Tradeit),
        Arc::new(csmoneytrade::CsMoneyTrade),
    ];
    markets.extend(csmarketapi::MARKETS.map(|market| Arc::new(market) as SharedMarket));
    markets
}

#[cfg(test)]
mod testing {
    use skinwatch_core::http::Http;
    use skinwatch_core::names::market_hash_name;
    use skinwatch_core::rates::{RATES_URL, Rates};

    use super::*;
    use crate::{FetchContext, Market, MarketQuote};

    pub const REDLINE: &str = "AK-47 | Redline (Field-Tested)";

    pub fn rates() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: [("USD".into(), 1.25)].into(),
        }
    }

    pub fn find<'a>(quotes: &'a [MarketQuote], name: &str) -> &'a MarketQuote {
        let mut found = quotes.iter().filter(|quote| quote.name == name);
        let quote = found.next().unwrap_or_else(|| panic!("{name} fehlt"));
        assert!(found.next().is_none(), "{name} ist doppelt");
        quote
    }

    pub fn names(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    pub async fn live(market: impl Market, wanted: &[&str]) {
        let http = Http::default();
        let rates = Rates::fetch(&http, RATES_URL).await.unwrap();
        let wanted = names(wanted);
        let start = std::time::Instant::now();
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &wanted,
        };
        let quotes = market.fetch(&context).await.unwrap().quotes;
        println!(
            "{}: {} Preise, {:?}",
            market.info().id,
            quotes.len(),
            start.elapsed()
        );
        for quote in quotes.iter().filter(|quote| {
            wanted.contains(&quote.name) || wanted.contains(&market_hash_name(&quote.name))
        }) {
            println!("{quote:?}");
        }
        assert!((500..=20_000).contains(&find(&quotes, REDLINE).ask_cents.unwrap()));
    }

    #[test]
    fn notes_fit() {
        for market in all() {
            let info = market.info();
            for (note, limit) in [(info.note, 100), (market.fees().note, 160)] {
                let length = note.unwrap().chars().count();
                assert!((1..=limit).contains(&length), "{}: {length}", info.id);
            }
        }
    }
}
