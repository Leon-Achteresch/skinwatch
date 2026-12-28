use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::{HttpError, parse_json};
use skinwatch_core::names::{market_hash_name, split_phase};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind, SellTier,
};

use crate::{
    Coverage, FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info,
    merge_cheapest, one_by_one, unknown_fees,
};

const API: &str = "https://api.csmarketapi.com";
const MAX_ITEMS: usize = 25;
const PAUSE: Duration = Duration::from_millis(600);
const INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Clone, Copy)]
pub struct CsMarketApi {
    id: &'static str,
    name: &'static str,
    homepage: &'static str,
    code: &'static str,
    kind: MarketKind,
    can_sell: bool,
    trade_value: bool,
    fees: fn() -> FeeProfile,
    item: fn(&str) -> String,
}

pub const MARKETS: [CsMarketApi; 5] = [
    CsMarketApi {
        id: "csmoney",
        name: "CS.Money",
        homepage: "https://cs.money/",
        code: "CSMONEY",
        kind: MarketKind::PeerToPeer,
        can_sell: true,
        trade_value: false,
        fees: csmoney_fees,
        item: |name| {
            let name = encode(&market_hash_name(name));
            format!("https://cs.money/market/buy/?search={name}&sort=price&order=asc")
        },
    },
    CsMarketApi {
        id: "buffmarket",
        name: "BUFF Market",
        homepage: "https://buff.market/",
        code: "BUFFMARKET",
        kind: MarketKind::PeerToPeer,
        can_sell: true,
        trade_value: false,
        fees: buffmarket_fees,
        item: |name| {
            let name = encode(&market_hash_name(name));
            format!("https://buff.market/market/goods/cs2/{name}")
        },
    },
    CsMarketApi {
        id: "skinland",
        name: "Skin.Land",
        homepage: "https://skin.land/",
        code: "SKINLAND",
        kind: MarketKind::Shop,
        can_sell: false,
        trade_value: false,
        fees: skinland_fees,
        item: |name| {
            let slug = name.to_lowercase().replace(['™', '(', ')', '|'], "");
            let words: Vec<_> = slug.split_whitespace().collect();
            format!(
                "https://skin.land/market/csgo/{}/",
                encode(&words.join("-"))
            )
        },
    },
    CsMarketApi {
        id: "skinflow",
        name: "Skinflow",
        homepage: "https://skinflow.gg/buy",
        code: "SKINFLOW",
        kind: MarketKind::Shop,
        can_sell: false,
        trade_value: false,
        fees: skinflow_fees,
        item: |name| {
            let name = encode(&market_hash_name(name));
            format!("https://skinflow.gg/buy?search={name}")
        },
    },
    CsMarketApi {
        id: "skinsmonkey",
        name: "SkinsMonkey",
        homepage: "https://skinsmonkey.com/",
        code: "SKINSMONKEY",
        kind: MarketKind::TradeBot,
        can_sell: false,
        trade_value: true,
        fees: skinsmonkey_fees,
        item: |name| {
            let name = encode(&market_hash_name(name));
            format!("https://skinsmonkey.com/trade?q={name}")
        },
    },
];

fn csmoney_fees() -> FeeProfile {
    FeeProfile {
        sell_bps: 500,
        sell_tiers: vec![SellTier {
            from_cents: 94_000,
            bps: 300,
        }],
        payout_min_cents: 940,
        balance_reusable: true,
        confidence: Confidence::ThirdParty,
        source_url: Some("https://veriloot.gg/en/marketplaces/csmoney".into()),
        note: Some(
            "3 % ab 1000 USD. Auszahlung nur auf Visa-Karte, für Deutschland nicht bestätigt. Der Zahlungsanbieter kann Gebühren nehmen."
                .into(),
        ),
        ..unknown_fees()
    }
}

fn buffmarket_fees() -> FeeProfile {
    FeeProfile {
        sell_bps: 250,
        payout_bps: 100,
        payout_fixed_cents: 752,
        payout_min_cents: 4700,
        balance_reusable: true,
        confidence: Confidence::ThirdParty,
        source_url: Some("https://buff.market/faq?game=csgo&slug=csgo_en_6.1".into()),
        note: Some(
            "Gerechnet mit SWIFT (1 % + 8 $), Banken nehmen oft über 15 $ extra. Lokal nur 1 % + 2,50 $. Auszahlung ab 50 $. Einzahlungsgebühr unbekannt."
                .into(),
        ),
        ..unknown_fees()
    }
}

fn skinland_fees() -> FeeProfile {
    FeeProfile {
        note: Some(
            "Nur Kauf: Der Ankaufspreis ist nicht bekannt. SEPA-Auszahlung nach Ausweisprüfung."
                .into(),
        ),
        ..unknown_fees()
    }
}

fn skinflow_fees() -> FeeProfile {
    FeeProfile {
        note: Some(
            "Nur Kauf: Der Ankaufspreis ist nicht bekannt. Auszahlung per PayPal, SEPA oder Krypto ab 25 USD."
                .into(),
        ),
        ..unknown_fees()
    }
}

fn skinsmonkey_fees() -> FeeProfile {
    FeeProfile {
        balance_reusable: true,
        payout_possible: false,
        source_url: Some("https://skinsmonkey.com/llms.txt".into()),
        note: Some("Tauschwert, kein Geldpreis. Guthaben lässt sich nicht auszahlen.".into()),
        ..unknown_fees()
    }
}

#[async_trait]
impl Market for CsMarketApi {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: self.can_sell,
            trade_value: self.trade_value,
            key_url: Some("https://csmarketapi.com/dashboard".into()),
            note: Some(
                "Gratis-Schlüssel von CSMarketAPI (Drittanbieter). Anbindung noch nicht mit echtem Schlüssel geprüft."
                    .into(),
            ),
            ..market_info(
                self.id,
                self.name,
                self.homepage,
                self.kind,
                MarketAccess::RequiresKey,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        (self.fees)()
    }

    fn item_url(&self, name: &str) -> String {
        (self.item)(name)
    }

    fn coverage(&self) -> Coverage {
        Coverage::WantedOnly {
            max_items: MAX_ITEMS,
        }
    }

    fn min_interval(&self) -> Duration {
        INTERVAL
    }

    fn key_id(&self) -> String {
        "csmarketapi".into()
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(API, self.code, PAUSE, context).await
    }
}

async fn load(
    api: &str,
    code: &str,
    pause: Duration,
    context: &FetchContext<'_>,
) -> Result<Fetched, MarketError> {
    let key = context
        .key
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .map(encode)
        .ok_or(MarketError::MissingKey)?;
    let url = |name: &str| {
        let (plain, phase) = split_phase(name);
        let name = encode(&plain);
        let phase = phase.map_or_else(String::new, |phase| format!("&phase={}", encode(phase)));
        vec![format!(
            "{api}/v2/listings/latest/aggregate?market_hash_name={name}&markets={code}&currency=EUR{phase}&key={key}"
        )]
    };
    one_by_one(
        context,
        MAX_ITEMS,
        pause,
        url,
        |name, answer| match answer {
            Err(HttpError::Status(404)) => Ok(Vec::new()),
            answer => parse(name, code, &answer?.body, context.rates),
        },
    )
    .await
}

#[derive(Deserialize)]
struct Row {
    market: String,
    ask_price: Option<f64>,
    listings: u32,
    bid_price: Option<f64>,
    bid_volume: Option<u32>,
    available: Option<bool>,
    phase: Option<String>,
}

fn parse(
    name: &str,
    code: &str,
    body: &[u8],
    rates: &Rates,
) -> Result<Vec<MarketQuote>, MarketError> {
    let mut answer: Value = parse_json(body)?;
    let Some(Value::Array(rows)) = answer.get_mut("listings").map(Value::take) else {
        return Err(HttpError::Decode("Preisliste fehlt".into()).into());
    };
    let phase = split_phase(name).1;
    let quotes = rows
        .into_iter()
        .filter_map(|row| Row::deserialize(row).ok())
        .filter(|row| row.market == code && row.available != Some(false))
        .filter(|row| phase.is_none() || row.phase.as_deref() == phase)
        .filter_map(|row| {
            let price = |amount: Option<f64>| rates.to_eur_cents(amount?, "EUR");
            let ask = price(row.ask_price).filter(|_| row.listings > 0);
            let bid = price(row.bid_price).filter(|bid| ask.is_none_or(|ask| *bid <= ask));
            ask.or(bid).map(|_| MarketQuote {
                name: name.into(),
                ask_cents: ask,
                ask_count: ask.map(|_| row.listings),
                bid_cents: bid,
                bid_count: bid.and(row.bid_volume),
            })
        });
    Ok(merge_cheapest(quotes))
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::Http;
    use wiremock::matchers::{any, method, path, query_param, query_param_is_missing};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::super::testing::{REDLINE, find, names, rates};
    use super::*;

    const FIXTURE: &str = include_str!("../../fixtures/csmarketapi.json");
    const KEY: &str = "csmarketapi_key_geheim+4711";
    const RUBY: &str = "★ Karambit | Doppler Ruby (Factory New)";
    const DOPPLER: &str = "★ Karambit | Doppler (Factory New)";

    fn read(name: &str, code: &str, body: &str) -> Vec<MarketQuote> {
        parse(name, code, body.as_bytes(), &rates()).unwrap()
    }

    fn row(phase: &str, ask: f64) -> String {
        format!(
            r#"{{"listings":[{{"market":"CSMONEY","ask_price":{ask},"listings":1,"phase":"{phase}"}}]}}"#
        )
    }

    async fn ask(
        server: &MockServer,
        key: Option<&str>,
        wanted: &[String],
    ) -> Result<Fetched, MarketError> {
        let (http, rates) = (Http::default(), rates());
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key,
            wanted,
        };
        load(&server.uri(), "CSMONEY", Duration::ZERO, &context).await
    }

    #[test]
    fn reads_only_the_row_of_the_asked_market() {
        assert_eq!(
            read(REDLINE, "CSMONEY", FIXTURE),
            [MarketQuote::ask(REDLINE, 1790, Some(142))]
        );
        let with_bid = MarketQuote {
            bid_cents: Some(1650),
            bid_count: Some(12),
            ..MarketQuote::ask(REDLINE, 1790, Some(142))
        };
        assert_eq!(read(REDLINE, "BUFFMARKET", FIXTURE), [with_bid]);
    }

    #[test]
    fn outdated_and_sold_out_rows_are_no_offer_and_broken_documents_are_errors() {
        for code in ["SKINLAND", "SKINFLOW", "TRADEIT"] {
            assert_eq!(read(REDLINE, code, FIXTURE), [], "{code}");
        }
        for body in ["<html>", "{}", r#"{"listings":7}"#] {
            assert!(matches!(
                parse(REDLINE, "CSMONEY", body.as_bytes(), &rates()),
                Err(MarketError::Http(HttpError::Decode(_)))
            ));
        }
    }

    #[test]
    fn a_phase_only_takes_its_own_price() {
        let other_phase = row("Phase 1", 900.0);
        assert_eq!(read(RUBY, "CSMONEY", &other_phase), []);
        assert_eq!(
            read(DOPPLER, "CSMONEY", &other_phase),
            [MarketQuote::ask(DOPPLER, 90_000, Some(1))]
        );
    }

    #[tokio::test]
    async fn asks_once_per_skin_with_key_market_currency_and_phase() {
        let server = MockServer::start().await;
        let request = || {
            Mock::given(method("GET"))
                .and(path("/v2/listings/latest/aggregate"))
                .and(query_param("markets", "CSMONEY"))
                .and(query_param("currency", "EUR"))
                .and(query_param("key", KEY))
        };
        let answer = |body: String| ResponseTemplate::new(200).set_body_string(body);
        request()
            .and(query_param("market_hash_name", DOPPLER))
            .and(query_param("phase", "Ruby"))
            .respond_with(answer(row("Ruby", 6000.0)))
            .expect(1)
            .mount(&server)
            .await;
        request()
            .and(query_param("market_hash_name", REDLINE))
            .and(query_param_is_missing("phase"))
            .respond_with(answer(FIXTURE.into()))
            .expect(1)
            .mount(&server)
            .await;

        let wanted = names(&[RUBY, "Fracture Case", REDLINE]);
        for key in [None, Some(" ")] {
            let error = ask(&server, key, &wanted).await.unwrap_err();
            assert!(matches!(error, MarketError::MissingKey));
        }
        let quotes = ask(&server, Some(KEY), &wanted).await.unwrap().quotes;
        assert_eq!(quotes.len(), 2);
        assert_eq!(find(&quotes, RUBY).ask_cents, Some(600_000));
        assert_eq!(find(&quotes, REDLINE).ask_cents, Some(1790));
        server.verify().await;
    }

    #[tokio::test]
    async fn refusals_have_clear_errors_that_never_show_the_key() {
        let server = MockServer::start().await;
        let echo = format!(r#"{{"detail":"{KEY}","listings":"{KEY}"}}"#);
        for (status, text, requests) in [
            (403, "Zugriff verweigert (403)", 1),
            (429, "Zu viele Anfragen", 1),
            (422, "Server antwortet mit 422", 2),
            (503, "Server antwortet mit 503", 2),
            (200, "Unerwartete Antwort: Preisliste fehlt", 2),
        ] {
            server.reset().await;
            Mock::given(any())
                .respond_with(ResponseTemplate::new(status).set_body_string(echo.clone()))
                .expect(requests)
                .mount(&server)
                .await;
            let wanted = names(&[REDLINE, "Fracture Case"]);
            let error = ask(&server, Some(KEY), &wanted).await.unwrap_err();
            assert_eq!(error.to_string(), text);
            assert!(!format!("{error:?}").contains("geheim"));
            server.verify().await;
        }
    }

    #[tokio::test]
    async fn an_unknown_skin_is_an_answer_without_offers() {
        let server = MockServer::start().await;
        Mock::given(any())
            .respond_with(ResponseTemplate::new(404))
            .mount(&server)
            .await;
        let fetched = ask(&server, Some(KEY), &names(&[REDLINE])).await.unwrap();
        assert!(fetched.quotes.is_empty() && fetched.failed.is_empty());
    }

    #[tokio::test]
    async fn a_lost_connection_does_not_show_the_key() {
        let (http, rates) = (Http::default(), rates());
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: Some(KEY),
            wanted: &names(&[REDLINE]),
        };
        let error = load("http://127.0.0.1:1", "CSMONEY", Duration::ZERO, &context)
            .await
            .unwrap_err();
        assert!(matches!(error, MarketError::Http(HttpError::Network(_))));
        assert!(!format!("{error} {error:?}").contains("geheim"));
    }

    #[test]
    fn all_markets_together_stay_inside_the_free_credits() {
        let rounds = Duration::from_secs(31 * 24 * 60 * 60).as_secs() / INTERVAL.as_secs();
        assert!(MARKETS.len() as u64 * MAX_ITEMS as u64 * rounds <= 20_000);
        assert!(
            MARKETS
                .iter()
                .all(|market| market.key_id() == "csmarketapi")
        );
    }

    #[test]
    fn links_follow_the_pattern_of_each_site() {
        let link = |id: &str, name: &str| {
            let market = MARKETS.iter().find(|market| market.id == id);
            market.unwrap().item_url(name)
        };
        assert_eq!(
            link("csmoney", REDLINE),
            "https://cs.money/market/buy/?search=AK-47%20%7C%20Redline%20%28Field-Tested%29&sort=price&order=asc"
        );
        assert_eq!(
            link("skinland", "StatTrak™ M4A4 | Howl (Factory New)"),
            "https://skin.land/market/csgo/stattrak-m4a4-howl-factory-new/"
        );
        assert_eq!(
            link("skinland", RUBY),
            "https://skin.land/market/csgo/%E2%98%85-karambit-doppler-ruby-factory-new/"
        );
        for id in ["buffmarket", "skinflow", "skinsmonkey"] {
            assert!(!link(id, RUBY).contains("Ruby"), "{id}");
        }
    }

    #[tokio::test]
    #[ignore = "braucht einen echten Schlüssel in SKINWATCH_KEY_CSMARKETAPI"]
    async fn live_csmarketapi() {
        let key = std::env::var("SKINWATCH_KEY_CSMARKETAPI").unwrap();
        let (http, rates) = (Http::default(), rates());
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: Some(&key),
            wanted: &names(&[REDLINE]),
        };
        for market in MARKETS {
            let quotes = market.fetch(&context).await.unwrap().quotes;
            println!("{}: {quotes:?}", market.id);
            assert!((500..=20_000).contains(&find(&quotes, REDLINE).ask_cents.unwrap()));
        }
    }
}
