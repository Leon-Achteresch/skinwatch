use std::time::Duration;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::{HttpError, parse_json};
use skinwatch_core::names::split_name;
use skinwatch_core::now_ms;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind, UnixMs};

use super::{asks, rows, scripts, trailing_phase};
use crate::{
    Coverage, FetchContext, Fetched, Market, MarketError, MarketQuote, concerns_one_item, encode,
    market_info, merge_cheapest, one_by_one, unknown_fees,
};

const SITE: &str = "https://pirateswap.com";
const MAX_ITEMS: usize = 40;
const PAUSE: Duration = Duration::from_secs(1);
const ROUNDS: usize = 3;
const MAX_AGE: Duration = Duration::from_secs(60 * 60);

pub struct PirateSwap;

#[async_trait]
impl Market for PirateSwap {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            usable_in_germany: None,
            note: Some("Nur Kauf zum Geldpreis, nur Waffen, Messer und Handschuhe.".into()),
            ..market_info(
                "pirateswap",
                "PirateSwap",
                "https://pirateswap.com/store",
                MarketKind::TradeBot,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            payout_possible: false,
            note: Some(
                "Mögliche Zahlungsgebühren und ob Geld ausgezahlt wird, sind nicht bekannt.".into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        page(SITE, name).unwrap_or_else(|| format!("{SITE}/store"))
    }

    fn coverage(&self) -> Coverage {
        Coverage::WantedOnly {
            max_items: MAX_ITEMS,
        }
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(30 * 60)
    }

    fn source_delay(&self) -> Duration {
        MAX_AGE
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(SITE, PAUSE, context).await
    }
}

async fn load(
    site: &str,
    pause: Duration,
    context: &FetchContext<'_>,
) -> Result<Fetched, MarketError> {
    let wanted = context.wanted.len();
    let mut fetched = Fetched {
        failed: context.wanted.to_vec(),
        ..Fetched::default()
    };
    for round in 1..=ROUNDS {
        let open = std::mem::take(&mut fetched.failed);
        let context = FetchContext {
            wanted: &open,
            ..*context
        };
        match ask(site, pause, &context).await {
            Ok(answer) => {
                fetched.quotes.extend(answer.quotes);
                fetched.not_asked.extend(answer.not_asked);
                fetched.failed = answer.failed;
                fetched.failure = answer.failure;
            }
            Err(error) => {
                let is_final = round == ROUNDS || !concerns_one_item(&error);
                if is_final && open.len() == wanted {
                    return Err(error);
                }
                fetched.failed = open;
                fetched.failure = Some(error).filter(|error| !concerns_one_item(error));
            }
        }
        if fetched.failed.is_empty() || fetched.failure.is_some() || round == ROUNDS {
            break;
        }
        tokio::time::sleep(pause * 3).await;
    }
    Ok(fetched)
}

async fn ask(
    site: &str,
    pause: Duration,
    context: &FetchContext<'_>,
) -> Result<Fetched, MarketError> {
    let pages = |name: &str| page(site, name).into_iter().collect();
    one_by_one(context, MAX_ITEMS, pause, pages, |_, answer| match answer {
        Err(HttpError::Status(404)) => Ok(Vec::new()),
        answer => parse(&answer?.body, context.rates, now_ms()),
    })
    .await
}

fn page(site: &str, name: &str) -> Option<String> {
    let name = split_name(name);
    name.wear?;
    let family = name
        .family
        .to_lowercase()
        .replace('ö', "o")
        .replace('ā', "a");
    let words: Vec<String> = family
        .split(" (")
        .next()?
        .split([' ', '|', '-'])
        .map(|word| {
            word.chars()
                .filter(|char| char.is_alphanumeric() || *char == '_')
                .collect()
        })
        .filter(|word: &String| !word.is_empty())
        .collect();
    Some(format!("{site}/product/{}", encode(&words.join("-"))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page {
    generated_at_utc: DateTime<Utc>,
    variants: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Variant {
    market_hash_name: String,
    phase: Option<String>,
    stock: u32,
    lowest_store_price: f64,
}

fn parse(body: &[u8], rates: &Rates, now: UnixMs) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let html = String::from_utf8_lossy(body);
    let tag = r#"<script id="__NEXT_DATA__" type="application/json">"#;
    let data = scripts(&html, tag).next().unwrap_or_default();
    let mut data: Value = parse_json(data.as_bytes())?;
    let page = data["props"]["pageProps"]["page"].take();
    let page = Page::deserialize(page).map_err(|error| HttpError::Decode(error.to_string()))?;
    let age = now - page.generated_at_utc.timestamp_millis();
    if u128::try_from(age).is_ok_and(|age| age > MAX_AGE.as_millis()) {
        return Err(HttpError::Decode("Seite ist älter als eine Stunde".into()).into());
    }
    let variants = rows::<Variant>(page.variants).filter(|variant| variant.stock > 0);
    let quotes = variants.flat_map(|variant| {
        let (name, trailing) = trailing_phase(&variant.market_hash_name);
        let phase = variant.phase.as_deref().or(trailing);
        rates
            .to_eur_cents(variant.lowest_store_price, "USD")
            .map_or_else(Vec::new, |cents| {
                asks(name, phase, cents, Some(variant.stock))
            })
    });
    Ok(merge_cheapest(quotes))
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::Http;
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::super::testing::{REDLINE, find, live, rates, without_dollars};
    use super::*;

    const FIXTURE: &str = include_str!("../../fixtures/pirateswap.html");
    const GENERATED: &str = "2026-12-28T08:50:41.1344917Z";

    fn generated() -> UnixMs {
        GENERATED
            .parse::<DateTime<Utc>>()
            .unwrap()
            .timestamp_millis()
    }

    #[test]
    fn takes_the_money_price_and_never_the_higher_trade_value() {
        let quotes = parse(FIXTURE.as_bytes(), &rates(), generated()).unwrap();
        assert_eq!(quotes.len(), 6);
        assert_eq!(
            *find(&quotes, REDLINE),
            MarketQuote::ask(REDLINE, 2165, Some(16))
        );
        let souvenir = "Souvenir AK-47 | Redline (Field-Tested)";
        assert!(quotes.iter().all(|quote| quote.name != souvenir));
    }

    #[test]
    fn both_spellings_of_a_phase_are_understood() {
        let doppler = "★ Karambit | Doppler (Factory New)";
        let ruby = "★ Karambit | Doppler Ruby (Factory New)";
        for (name, phase) in [
            (format!("{doppler} - Ruby"), "null"),
            (doppler.to_owned(), "\"Ruby\""),
        ] {
            let body = FIXTURE
                .replace(REDLINE, &name)
                .replace("\"phase\": null", &format!("\"phase\": {phase}"));
            let quotes = parse(body.as_bytes(), &rates(), generated()).unwrap();
            assert_eq!(find(&quotes, ruby).ask_cents, Some(2165));
            assert_eq!(find(&quotes, doppler).ask_cents, Some(2165));
        }
    }

    #[test]
    fn old_and_broken_pages_are_errors() {
        let hour = 60 * 60 * 1000;
        assert!(parse(FIXTURE.as_bytes(), &rates(), generated() + hour).is_ok());
        for (body, now) in [
            (FIXTURE, generated() + hour + 1),
            ("<html>", generated()),
            (&FIXTURE.replace("variants", "gone"), generated()),
        ] {
            assert!(matches!(
                parse(body.as_bytes(), &rates(), now),
                Err(MarketError::Http(HttpError::Decode(_)))
            ));
        }
        assert!(matches!(
            parse(FIXTURE.as_bytes(), &without_dollars(), generated()),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    #[test]
    fn addresses_match_the_site_map() {
        for (name, slug) in [
            ("StatTrak™ AK-47 | Redline (Well-Worn)", "ak-47-redline"),
            (
                "★ StatTrak™ Karambit | Gamma Doppler Phase 2 (Factory New)",
                "karambit-gamma-doppler",
            ),
            ("AWP | Queen's Gambit (Minimal Wear)", "awp-queens-gambit"),
            (
                "P90 | Astral Jörmungandr (Factory New)",
                "p90-astral-jormungandr",
            ),
            ("UMP-45 | K.O. Factory (Factory New)", "ump-45-ko-factory"),
            (
                "M4A4 | 龍王 (Dragon King) (Field-Tested)",
                "m4a4-%E9%BE%8D%E7%8E%8B",
            ),
        ] {
            assert_eq!(
                PirateSwap.item_url(name),
                format!("https://pirateswap.com/product/{slug}")
            );
        }
        assert_eq!(page(SITE, "Fracture Case"), None);
    }

    #[tokio::test]
    async fn an_old_page_is_asked_again_and_other_items_need_no_request() {
        let server = MockServer::start().await;
        let route = || Mock::given(path("/product/ak-47-redline"));
        let answer = |body: String| ResponseTemplate::new(200).set_body_string(body);
        route()
            .respond_with(answer(FIXTURE.replace("2026-12-28", "2026-12-01")))
            .up_to_n_times(2)
            .expect(2)
            .mount(&server)
            .await;
        let now = Utc::now().to_rfc3339();
        route()
            .respond_with(answer(FIXTURE.replace(GENERATED, &now)))
            .expect(1)
            .mount(&server)
            .await;
        let wanted = [REDLINE.to_owned(), "Fracture Case".to_owned()];
        let context = FetchContext {
            http: &Http::default(),
            rates: &rates(),
            key: None,
            wanted: &wanted,
        };
        let fetched = load(&server.uri(), Duration::ZERO, &context).await.unwrap();
        assert_eq!(find(&fetched.quotes, REDLINE).ask_cents, Some(2165));
        assert!(fetched.failed.is_empty() && fetched.not_asked.is_empty());
        server.verify().await;
    }

    #[tokio::test]
    async fn a_page_that_stays_old_is_an_error_after_three_requests() {
        let server = MockServer::start().await;
        Mock::given(path("/product/ak-47-redline"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_string(FIXTURE.replace("2026-12-28", "2026-12-01")),
            )
            .expect(3)
            .mount(&server)
            .await;
        let context = FetchContext {
            http: &Http::default(),
            rates: &rates(),
            key: None,
            wanted: &[REDLINE.to_owned()],
        };
        assert!(matches!(
            load(&server.uri(), Duration::ZERO, &context).await,
            Err(MarketError::Http(HttpError::Decode(_)))
        ));
        server.verify().await;
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_pirateswap() {
        live(
            PirateSwap,
            &[REDLINE, "AWP | Asiimov (Field-Tested)", "Fracture Case"],
        )
        .await;
    }
}
