use std::collections::HashMap;
use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::{Value, json};
use skinwatch_core::http::{Http, HttpError, parse_json};
use skinwatch_core::names::{PHASES, market_hash_name, with_phase};
use skinwatch_core::now_ms;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Bps, Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info, unknown_fees,
};

pub(crate) const FILES: &str = "https://prices.csgotrader.app/latest";
pub(crate) const MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Clone, Copy)]
pub struct CsgoTrader {
    id: &'static str,
    name: &'static str,
    homepage: &'static str,
    search: Option<&'static str>,
    sell_bps: Bps,
}

pub const MARKETS: [CsgoTrader; 3] = [
    CsgoTrader {
        id: "buff163",
        name: "BUFF163",
        homepage: "https://buff.163.com/",
        search: Some("https://buff.163.com/market/csgo#tab=selling&page_num=1&search="),
        sell_bps: 150,
    },
    CsgoTrader {
        id: "youpin898",
        name: "YouPin898",
        homepage: "https://www.youpin898.com/",
        search: None,
        sell_bps: 100,
    },
    CsgoTrader {
        id: "c5game",
        name: "C5Game",
        homepage: "https://www.c5game.com/csgo",
        search: None,
        sell_bps: 100,
    },
];

#[async_trait]
impl Market for CsgoTrader {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            usable_in_germany: Some(false),
            note: Some("Nur Vergleichspreis: Handel braucht chinesischen Ausweis. Über CSGO Trader, bis 24 h alt.".into()),
            ..market_info(self.id, self.name, self.homepage, MarketKind::PeerToPeer, MarketAccess::Aggregated)
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: self.sell_bps,
            balance_reusable: true,
            payout_possible: false,
            confidence: Confidence::ThirdParty,
            source_url: Some("https://cs2cap.com/marketplaces".into()),
            note: Some("Auszahlung nur über Alipay oder WeChat mit chinesischem Ausweis.".into()),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        self.search.map_or_else(
            || self.homepage.to_owned(),
            |search| format!("{search}{}", encode(&market_hash_name(name))),
        )
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(60 * 60)
    }

    fn source_delay(&self) -> Duration {
        MAX_AGE
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(
            context.http,
            context.rates,
            &format!("{FILES}/{}.json", self.id),
        )
        .await
    }
}

pub(crate) async fn load(http: &Http, rates: &Rates, url: &str) -> Result<Fetched, MarketError> {
    Ok(load_changed(http, rates, url, None).await?.0)
}

pub(crate) async fn load_changed(
    http: &Http,
    rates: &Rates,
    url: &str,
    known: Option<&str>,
) -> Result<(Fetched, Option<String>), MarketError> {
    let known: Vec<_> = known
        .map(|etag| ("If-None-Match", etag))
        .into_iter()
        .collect();
    let response = http.get(url, &known).await?;
    let modified = response
        .last_modified
        .ok_or_else(|| HttpError::Decode("Datum der Preisdatei fehlt".into()))?;
    let age = now_ms() - modified.timestamp_millis();
    if u128::try_from(age).is_ok_and(|age| age > MAX_AGE.as_millis()) {
        return Err(MarketError::Outdated(24));
    }
    let fetched = Fetched {
        priced_at: Some(modified.timestamp_millis()),
        ..parse(&response.body, rates)?.into()
    };
    Ok((fetched, response.etag))
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Row {
    #[serde(flatten)]
    only_price: Level,
    starting_at: Option<Level>,
    highest_order: Level,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Level {
    price: Option<f64>,
    doppler: HashMap<String, Option<f64>>,
}

impl Level {
    fn phase(&self, phase: &str) -> Option<f64> {
        self.doppler.get(phase).copied().flatten()
    }
}

pub(crate) fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let rows: HashMap<String, Value> = parse_json(body)?;
    let mut quotes = Vec::with_capacity(rows.len());
    for (name, row) in rows {
        let row = if row.is_number() {
            json!({ "price": row })
        } else {
            row
        };
        let Ok(row) = Row::deserialize(row) else {
            continue;
        };
        let asks = row.starting_at.unwrap_or(row.only_price);
        let quote = |name: String, ask: Option<f64>, bid: Option<f64>| MarketQuote {
            name,
            ask_cents: ask.and_then(|price| rates.to_eur_cents(price, "USD")),
            ask_count: None,
            bid_cents: bid.and_then(|price| rates.to_eur_cents(price, "USD")),
            bid_count: None,
        };
        let phases = PHASES.map(|phase| {
            quote(
                with_phase(&name, Some(phase)),
                asks.phase(phase),
                row.highest_order.phase(phase),
            )
        });
        let mut plain = quote(name, asks.price, row.highest_order.price);
        plain.ask_cents = phases
            .iter()
            .filter_map(|phase| phase.ask_cents)
            .chain(plain.ask_cents)
            .min();
        for mut quote in phases.into_iter().chain([plain]) {
            quote.bid_cents = quote
                .bid_cents
                .filter(|bid| quote.ask_cents.is_none_or(|ask| *bid <= ask));
            if quote.ask_cents.or(quote.bid_cents).is_some() {
                quotes.push(quote);
            }
        }
    }
    if quotes.is_empty() {
        Err(MarketError::Empty)
    } else {
        Ok(quotes)
    }
}

#[cfg(test)]
mod tests {
    use wiremock::matchers::any;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/buff163.json");

    fn rates() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: [("USD".into(), 1.0695)].into(),
        }
    }

    fn prices(quotes: &[MarketQuote], name: &str) -> Option<(Option<i64>, Option<i64>)> {
        quotes
            .iter()
            .find(|quote| quote.name == name)
            .map(|quote| (quote.ask_cents, quote.bid_cents))
    }

    #[test]
    fn reads_asks_and_bids_in_euros() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        for (name, expected) in [
            ("AK-47 | Redline (Field-Tested)", (Some(2336), Some(2284))),
            (
                "StatTrak™ AK-47 | Redline (Field-Tested)",
                (Some(5315), Some(4975)),
            ),
            ("Fracture Case", (Some(31), Some(31))),
            (
                "Desert Eagle | Emerald Jörmungandr (Well-Worn)",
                (None, Some(2803)),
            ),
            (
                "★ StatTrak™ Shadow Daggers | Crimson Web (Field-Tested)",
                (Some(16727), None),
            ),
        ] {
            assert_eq!(prices(&quotes, name), Some(expected), "{name}");
        }
    }

    #[test]
    fn every_phase_has_its_own_price_and_the_plain_name_never_gets_a_ruby_bid() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(
            prices(&quotes, "★ Karambit | Doppler Ruby (Factory New)"),
            Some((Some(669_707), Some(578_841)))
        );
        assert_eq!(
            prices(&quotes, "★ Karambit | Doppler Phase 1 (Factory New)"),
            Some((Some(104_182), Some(99_650)))
        );
        assert_eq!(
            prices(&quotes, "★ Karambit | Doppler (Factory New)"),
            Some((Some(104_182), Some(97_968)))
        );
        assert_eq!(
            prices(&quotes, "Glock-18 | Gamma Doppler Emerald (Factory New)"),
            Some((Some(44_745), Some(39_524)))
        );
        assert_eq!(
            prices(
                &quotes,
                "★ StatTrak™ Karambit | Doppler Black Pearl (Factory New)"
            ),
            Some((None, Some(565_526)))
        );
        assert_eq!(
            prices(
                &quotes,
                "★ StatTrak™ Huntsman Knife | Doppler (Minimal Wear)"
            ),
            Some((None, Some(27_331)))
        );
    }

    #[test]
    fn a_plain_name_without_its_own_price_takes_the_cheapest_phase() {
        let body = r#"{"★ Bayonet | Doppler (Factory New)":{"starting_at":{"price":null,"doppler":{"Ruby":200,"Phase 3":100,"Unknown":1}}}}"#;
        let quotes = parse(body.as_bytes(), &rates()).unwrap();
        assert_eq!(quotes.len(), 3);
        assert_eq!(
            prices(&quotes, "★ Bayonet | Doppler (Factory New)"),
            Some((Some(9350), None))
        );
    }

    #[test]
    fn a_buy_order_above_the_cheapest_offer_is_not_for_every_copy() {
        let body = r#"{"★ Bloodhound Gloves | Snakebite (Battle-Scarred)":{"starting_at":{"price":69.85},"highest_order":{"price":94.93}}}"#;
        assert_eq!(
            prices(
                &parse(body.as_bytes(), &rates()).unwrap(),
                "★ Bloodhound Gloves | Snakebite (Battle-Scarred)"
            ),
            Some((Some(6531), None))
        );
    }

    #[test]
    fn rows_without_a_usable_price_are_skipped_and_broken_documents_are_errors() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        for name in [
            "Sticker Slab | f0rest (Foil) | Berlin 2019",
            "Broken Row",
            "Negative Row",
        ] {
            assert_eq!(prices(&quotes, name), None, "{name}");
        }
        assert!(matches!(parse(b"{}", &rates()), Err(MarketError::Empty)));
        assert!(matches!(
            parse(b"<html>", &rates()),
            Err(MarketError::Http(HttpError::Decode(_)))
        ));
        let no_dollars = Rates {
            date: String::new(),
            per_eur: Default::default(),
        };
        assert!(matches!(
            parse(FIXTURE, &no_dollars),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    async fn load_with_date(last_modified: Option<&str>) -> Result<Fetched, MarketError> {
        let server = MockServer::start().await;
        let mut response = ResponseTemplate::new(200).set_body_bytes(FIXTURE);
        if let Some(date) = last_modified {
            response = response.insert_header("Last-Modified", date);
        }
        Mock::given(any())
            .respond_with(response)
            .mount(&server)
            .await;
        load(&Http::default(), &rates(), &server.uri()).await
    }

    #[tokio::test]
    async fn frozen_and_undated_files_are_rejected() {
        assert!(matches!(
            load_with_date(Some("Wed, 02 Sep 2026 08:00:00 GMT")).await,
            Err(MarketError::Outdated(24))
        ));
        assert!(matches!(
            load_with_date(None).await,
            Err(MarketError::Http(HttpError::Decode(_)))
        ));
        let fetched = load_with_date(Some("Fri, 01 Jan 2100 00:00:00 GMT"))
            .await
            .unwrap();
        assert_eq!(fetched.priced_at, Some(4_102_444_800_000));
    }

    #[test]
    fn the_search_link_uses_the_steam_name() {
        assert_eq!(
            MARKETS[0].item_url("★ Karambit | Doppler Ruby (Factory New)"),
            "https://buff.163.com/market/csgo#tab=selling&page_num=1&search=%E2%98%85%20Karambit%20%7C%20Doppler%20%28Factory%20New%29"
        );
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_csgotrader() {
        let http = Http::default();
        let rates = Rates::fetch(&http, skinwatch_core::rates::RATES_URL)
            .await
            .unwrap();
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &[],
        };
        for market in MARKETS {
            let quotes = market.fetch(&context).await.unwrap().quotes;
            let redline = prices(&quotes, "AK-47 | Redline (Field-Tested)").unwrap();
            println!(
                "{}: {} Preise, Redline {redline:?}",
                market.id,
                quotes.len()
            );
            assert!((500..20_000).contains(&redline.0.unwrap()));
        }
    }
}
