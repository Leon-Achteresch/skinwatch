mod csboard;
mod dmarket;
mod skinbaron;
mod skinscom;
mod whitemarket;

use std::sync::Arc;
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde_json::Value;
use skinwatch_core::http::HttpError;
use skinwatch_core::names::{PHASES, with_phase};
use skinwatch_core::types::Cents;

use crate::{FetchContext, MarketError, MarketQuote, SharedMarket, merge_cheapest};

pub fn all() -> Vec<SharedMarket> {
    vec![
        Arc::new(whitemarket::WhiteMarket),
        Arc::new(dmarket::DMarket),
        Arc::new(csboard::CsBoard),
        Arc::new(skinscom::SkinsCom),
        Arc::new(skinbaron::SkinBaron),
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

fn not_empty(quotes: Vec<MarketQuote>) -> Result<Vec<MarketQuote>, MarketError> {
    if quotes.is_empty() {
        Err(MarketError::Empty)
    } else {
        Ok(quotes)
    }
}

async fn one_by_one(
    context: &FetchContext<'_>,
    urls: Vec<String>,
    pause: Duration,
    parse: impl Fn(&[u8]) -> Result<Vec<MarketQuote>, MarketError>,
) -> Result<Vec<MarketQuote>, MarketError> {
    let mut quotes = Vec::new();
    let mut failure = MarketError::Empty;
    for (index, url) in urls.into_iter().enumerate() {
        if index > 0 {
            tokio::time::sleep(pause).await;
        }
        let answer = context.http.get(&url, &[]).await;
        match answer
            .map_err(MarketError::from)
            .and_then(|response| parse(&response.body))
        {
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
    quotes.retain(|quote| context.wanted.contains(&quote.name));
    if quotes.is_empty() {
        Err(failure)
    } else {
        Ok(merge_cheapest(quotes))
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
            .unwrap();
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

    #[tokio::test]
    async fn single_items_survive_a_broken_answer_but_stop_at_the_limit() {
        use wiremock::matchers::path;
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let server = MockServer::start().await;
        for (route, status, hits) in [
            ("/broken", 500, 1),
            ("/a", 200, 1),
            ("/limit", 429, 1),
            ("/b", 200, 0),
        ] {
            Mock::given(path(route))
                .respond_with(ResponseTemplate::new(status).set_body_string(route))
                .expect(hits)
                .mount(&server)
                .await;
        }
        let (http, rates) = (Http::default(), rates());
        let wanted = ["/a".to_owned(), "/b".to_owned()];
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &wanted,
        };
        let parse = |body: &[u8]| {
            let name = String::from_utf8_lossy(body);
            Ok(vec![
                MarketQuote::ask(name, 100, None),
                MarketQuote::ask("nicht gefragt", 100, None),
            ])
        };
        let urls =
            ["/broken", "/a", "/limit", "/b"].map(|route| format!("{}{route}", server.uri()));
        let quotes = one_by_one(&context, urls.to_vec(), Duration::ZERO, parse)
            .await
            .unwrap();
        assert_eq!(quotes, vec![MarketQuote::ask("/a", 100, None)]);
        server.verify().await;

        server.reset().await;
        Mock::given(path("/a"))
            .respond_with(ResponseTemplate::new(429))
            .mount(&server)
            .await;
        let blocked = one_by_one(&context, vec![urls[1].clone()], Duration::ZERO, parse).await;
        assert!(matches!(
            blocked,
            Err(MarketError::Http(HttpError::RateLimited { .. }))
        ));
    }
}
