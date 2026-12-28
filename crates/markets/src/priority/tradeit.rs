use std::collections::{HashMap, HashSet};
use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::market_hash_name;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};

use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info, merge_cheapest,
    unknown_fees,
};

const STOCK: &str = "https://tradeit.gg/api/v2/inventory/data";
const PAGE: usize = 500;
const LAST_ROW: usize = 10_000;
const DOLLARS: [(&str, &str); 4] = [("0.01", "1"), ("1", "3"), ("3", "20"), ("20", "1000000")];
const PAUSE: Duration = Duration::from_secs(2);
const WEARS: [&str; 5] = [
    " (Factory New)",
    " (Minimal Wear)",
    " (Field-Tested)",
    " (Well-Worn)",
    " (Battle-Scarred)",
];

pub struct Tradeit;

#[async_trait]
impl Market for Tradeit {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            note: Some(
                "Nur Kauf zum Geldpreis. Den Verkaufspreis zeigt die Seite erst nach der Anmeldung."
                    .into(),
            ),
            ..market_info(
                "tradeit",
                "Tradeit.gg",
                "https://tradeit.gg/csgo/store",
                MarketKind::TradeBot,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            payout_bps: 200,
            payout_min_cents: 940,
            balance_reusable: true,
            source_url: Some(
                "https://support.tradeit.gg/en/articles/8264346-how-can-i-withdraw-my-balance"
                    .into(),
            ),
            note: Some(
                "Kleine Zahlungsgebühr beim Kauf, Höhe erst vor dem Bezahlen sichtbar. Abgerechnet wird in US-Dollar."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        let name = market_hash_name(name);
        slug(&name).map_or_else(
            || format!("https://tradeit.gg/csgo/store?search={}", encode(&name)),
            |slug| format!("https://tradeit.gg/csgo/item/{slug}"),
        )
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(60 * 60)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(STOCK, PAUSE, context).await
    }
}

async fn load(
    stock: &str,
    pause: Duration,
    context: &FetchContext<'_>,
) -> Result<Fetched, MarketError> {
    let mut pages = Vec::new();
    for (from, to) in DOLLARS {
        for offset in (0..LAST_ROW).step_by(PAGE) {
            let url = format!(
                "{stock}?gameId=730&offset={offset}&limit={PAGE}&sortType=Price+-+low&minPrice={from}&maxPrice={to}"
            );
            let page: Answer = parse_json(&context.http.get(&url, &[]).await?.body)?;
            tokio::time::sleep(pause).await;
            if page.items.is_empty() {
                if offset == 0 {
                    return Err(MarketError::Empty);
                }
                break;
            }
            pages.push(page);
        }
    }
    parse(pages, context.rates).map(Fetched::from)
}

fn slug(name: &str) -> Option<String> {
    let base = WEARS.iter().find_map(|wear| name.strip_suffix(wear))?;
    let base = base
        .trim_start_matches("★ ")
        .trim_start_matches("StatTrak™ ")
        .trim_start_matches("Souvenir ")
        .to_lowercase();
    let is_plain = |char: char| char.is_ascii_alphanumeric() || " -|".contains(char);
    base.chars().all(is_plain).then(|| {
        let words: Vec<_> = base
            .split([' ', '|'])
            .filter(|word| !word.is_empty())
            .collect();
        words.join("-")
    })
}

#[derive(Deserialize)]
struct Answer {
    items: Vec<Value>,
    counts: HashMap<String, Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    name: String,
    group_id: u64,
    store_price: f64,
}

fn parse(pages: Vec<Answer>, rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let mut seen = HashSet::new();
    let mut quotes = Vec::new();
    for Answer { items, counts } in pages {
        let rows = items
            .into_iter()
            .filter_map(|row| Row::deserialize(row).ok());
        for row in rows {
            let stock = counts.get(&row.group_id.to_string());
            let stock = stock.and_then(|stock| u32::try_from(stock.as_u64()?).ok());
            let Some(stock) = stock.filter(|stock| *stock > 0) else {
                continue;
            };
            let Some(cents) = rates.to_eur_cents(row.store_price / 100.0, "USD") else {
                continue;
            };
            if !seen.insert(row.group_id) {
                continue;
            }
            let plain = market_hash_name(&row.name);
            if plain != row.name {
                quotes.push(MarketQuote::ask(plain, cents, Some(stock)));
            }
            quotes.push(MarketQuote::ask(row.name, cents, Some(stock)));
        }
    }
    if quotes.is_empty() {
        return Err(MarketError::Empty);
    }
    Ok(merge_cheapest(quotes))
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::{Http, HttpError};
    use wiremock::matchers::query_param;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::super::testing::{REDLINE, find, live, rates};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/tradeit.json");

    fn read(pages: &[&[u8]]) -> Result<Vec<MarketQuote>, MarketError> {
        let pages = pages.iter().map(|page| parse_json(page).unwrap());
        parse(pages.collect(), &rates())
    }

    #[test]
    fn takes_the_money_price_and_never_the_trade_value() {
        let quotes = read(&[FIXTURE]).unwrap();
        for (name, cents, count) in [(REDLINE, 2072, 34), ("Fracture Case", 29, 41)] {
            assert_eq!(
                *find(&quotes, name),
                MarketQuote::ask(name, cents, Some(count))
            );
        }
    }

    #[test]
    fn a_skin_on_two_pages_counts_once() {
        let quotes = read(&[FIXTURE, FIXTURE]).unwrap();
        assert_eq!(find(&quotes, REDLINE).ask_count, Some(34));
    }

    #[test]
    fn every_phase_has_a_price_and_the_plain_name_takes_the_cheapest() {
        let doppler = "★ Karambit | Doppler (Factory New)";
        let quotes = read(&[FIXTURE]).unwrap();
        for (name, cents, count) in [
            ("★ Karambit | Doppler Ruby (Factory New)", 569_710, 1),
            ("★ Karambit | Doppler Phase 3 (Factory New)", 87_682, 8),
            (doppler, 87_682, 8),
        ] {
            assert_eq!(
                *find(&quotes, name),
                MarketQuote::ask(name, cents, Some(count))
            );
        }
    }

    #[test]
    fn sold_out_and_broken_rows_are_skipped() {
        let quotes = read(&[FIXTURE]).unwrap();
        for name in ["★ Nomad Knife | Rust Coat (Battle-Scarred)", "Broken Row"] {
            assert!(quotes.iter().all(|quote| quote.name != name), "{name}");
        }
        assert!(matches!(read(&[]), Err(MarketError::Empty)));
        let no_rates = Rates {
            date: String::new(),
            per_eur: Default::default(),
        };
        assert!(matches!(
            parse(Vec::new(), &no_rates),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    async fn ask(server: &MockServer) -> Result<Fetched, MarketError> {
        let context = FetchContext {
            http: &Http::default(),
            rates: &rates(),
            key: None,
            wanted: &[],
        };
        load(&server.uri(), Duration::ZERO, &context).await
    }

    async fn stock(empty_from: &str) -> MockServer {
        let server = MockServer::start().await;
        let answer = |body: &[u8]| ResponseTemplate::new(200).set_body_bytes(body);
        let empty = || answer(br#"{"items":[],"counts":{}}"#);
        Mock::given(query_param("minPrice", empty_from))
            .respond_with(empty())
            .mount(&server)
            .await;
        for (from, to) in DOLLARS {
            Mock::given(query_param("offset", "0"))
                .and(query_param("minPrice", from))
                .and(query_param("maxPrice", to))
                .and(query_param("sortType", "Price - low"))
                .respond_with(answer(FIXTURE))
                .mount(&server)
                .await;
        }
        Mock::given(query_param("offset", "500"))
            .respond_with(empty())
            .mount(&server)
            .await;
        server
    }

    #[tokio::test]
    async fn every_price_range_is_read_until_its_first_empty_page() {
        let server = stock("none").await;
        let quotes = ask(&server).await.unwrap().quotes;
        assert_eq!(find(&quotes, REDLINE).ask_count, Some(34));
        assert_eq!(server.received_requests().await.unwrap().len(), 8);
    }

    #[tokio::test]
    async fn a_price_range_without_any_skin_is_an_error() {
        let server = stock("3").await;
        assert!(matches!(ask(&server).await, Err(MarketError::Empty)));
    }

    #[tokio::test]
    async fn an_incomplete_stock_is_never_taken_for_the_whole() {
        let server = MockServer::start().await;
        Mock::given(query_param("offset", "0"))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(FIXTURE))
            .mount(&server)
            .await;
        Mock::given(query_param("offset", "500"))
            .respond_with(ResponseTemplate::new(429))
            .mount(&server)
            .await;
        assert!(matches!(
            ask(&server).await,
            Err(MarketError::Http(HttpError::RateLimited { .. }))
        ));
    }

    #[test]
    fn links_open_the_item_page_or_the_search() {
        for (name, link) in [
            (
                "★ StatTrak™ M9 Bayonet | Doppler Ruby (Factory New)",
                "item/m9-bayonet-doppler",
            ),
            (
                "StatTrak™ AK-47 | Redline (Well-Worn)",
                "item/ak-47-redline",
            ),
            ("Fracture Case", "store?search=Fracture%20Case"),
            (
                "AWP | Queen's Gambit (Minimal Wear)",
                "store?search=AWP%20%7C%20Queen%27s%20Gambit%20%28Minimal%20Wear%29",
            ),
        ] {
            assert_eq!(
                Tradeit.item_url(name),
                format!("https://tradeit.gg/csgo/{link}")
            );
        }
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_tradeit() {
        let wanted = [
            REDLINE,
            "StatTrak™ AK-47 | Redline (Field-Tested)",
            "★ Karambit | Doppler Phase 2 (Factory New)",
        ];
        live(Tradeit, &wanted).await;
    }
}
