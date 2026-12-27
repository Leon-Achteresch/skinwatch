mod csmarketapi;
mod csmoneytrade;
mod steam;
mod tradeit;

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use skinwatch_core::http::{Http, HttpError};
use skinwatch_core::names::market_hash_name;

use crate::{MarketError, MarketQuote, SharedMarket};

pub fn all() -> Vec<SharedMarket> {
    let mut markets: Vec<SharedMarket> = vec![
        Arc::new(steam::Steam),
        Arc::new(tradeit::Tradeit),
        Arc::new(csmoneytrade::CsMoneyTrade),
    ];
    markets.extend(csmarketapi::MARKETS.map(|market| Arc::new(market) as SharedMarket));
    markets
}

fn plain_names(wanted: &[String], limit: usize) -> Vec<String> {
    let mut seen = HashSet::new();
    wanted
        .iter()
        .map(|name| market_hash_name(name))
        .filter(|name| seen.insert(name.clone()))
        .take(limit)
        .collect()
}

async fn one_by_one(
    http: &Http,
    names: &[String],
    pause: Duration,
    url: impl Fn(&str) -> String,
    parse: impl Fn(&str, &[u8]) -> Result<Vec<MarketQuote>, MarketError>,
) -> Result<Vec<MarketQuote>, MarketError> {
    let mut quotes = Vec::new();
    let mut failure = MarketError::Empty;
    for (index, name) in names.iter().enumerate() {
        if index > 0 {
            tokio::time::sleep(pause).await;
        }
        let answer = http.get(&url(name), &[]).await.map_err(MarketError::from);
        match answer.and_then(|response| parse(name, &response.body)) {
            Ok(found) => quotes.extend(found),
            Err(error) => {
                let one_item_only = matches!(
                    error,
                    MarketError::Http(
                        HttpError::Status(_) | HttpError::Decode(_) | HttpError::TooLarge
                    )
                );
                failure = error;
                if !one_item_only {
                    break;
                }
            }
        }
    }
    if quotes.is_empty() {
        Err(failure)
    } else {
        Ok(quotes)
    }
}

#[cfg(test)]
mod testing {
    use skinwatch_core::rates::{RATES_URL, Rates};
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;
    use crate::{FetchContext, Market};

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
        let quotes = market.fetch(&context).await.unwrap();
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

    #[test]
    fn phases_of_one_skin_are_asked_only_once() {
        let wanted = names(&[
            "★ Karambit | Doppler Ruby (Factory New)",
            REDLINE,
            "★ Karambit | Doppler (Factory New)",
            "Fracture Case",
        ]);
        assert_eq!(
            plain_names(&wanted, 2),
            ["★ Karambit | Doppler (Factory New)", REDLINE]
        );
    }

    #[tokio::test]
    async fn one_broken_answer_is_skipped_and_a_limit_ends_the_round() {
        let server = MockServer::start().await;
        for (route, status, hits) in [
            ("/broken", 500, 1),
            ("/a", 200, 1),
            ("/limit", 429, 2),
            ("/b", 200, 0),
        ] {
            Mock::given(path(route))
                .respond_with(ResponseTemplate::new(status))
                .expect(hits)
                .mount(&server)
                .await;
        }
        let http = Http::default();
        let url = |name: &str| format!("{}/{name}", server.uri());
        let parse = |name: &str, _: &[u8]| Ok(vec![MarketQuote::ask(name, 100, None)]);
        let wanted = names(&["broken", "a", "limit", "b"]);
        let quotes = one_by_one(&http, &wanted, Duration::ZERO, url, parse).await;
        assert_eq!(quotes.unwrap(), [MarketQuote::ask("a", 100, None)]);

        let blocked = one_by_one(&http, &wanted[2..], Duration::ZERO, url, parse).await;
        assert!(matches!(
            blocked,
            Err(MarketError::Http(HttpError::RateLimited { .. }))
        ));
    }
}
