mod csdeals;
mod dupefi;
mod manncostore;
mod rapidskins;
mod shadowpay;

use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde_json::Value;
use skinwatch_core::http::{HttpError, parse_json};
use skinwatch_core::names;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Cents, MarketAccess, MarketInfo, MarketKind};

use crate::{FetchContext, MarketError, MarketQuote, SharedMarket, market_info, merge_cheapest};

pub fn all() -> Vec<SharedMarket> {
    vec![
        Arc::new(csdeals::CsDeals),
        Arc::new(shadowpay::ShadowPay),
        Arc::new(manncostore::ManncoStore::default()),
        Arc::new(rapidskins::RapidSkins),
        Arc::new(dupefi::DupeFi),
    ]
}

fn keyed_info(
    id: &str,
    name: &str,
    homepage: &str,
    kind: MarketKind,
    key_url: &str,
    hint: &str,
) -> MarketInfo {
    MarketInfo {
        usable_in_germany: None,
        key_url: Some(key_url.into()),
        note: Some(format!(
            "{hint} Anbindung noch nicht mit echtem Schlüssel geprüft."
        )),
        ..market_info(id, name, homepage, kind, MarketAccess::RequiresKey)
    }
}

fn key<'a>(context: &FetchContext<'a>) -> Result<&'a str, MarketError> {
    context
        .key
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .ok_or(MarketError::MissingKey)
}

fn field(body: &[u8], name: &str) -> Result<Value, MarketError> {
    let mut document: Value = parse_json(body)?;
    let value = document.get_mut(name).map(Value::take);
    value.ok_or_else(|| HttpError::Decode("Preisliste fehlt".into()).into())
}

fn rows<T: DeserializeOwned>(
    body: &[u8],
    name: &str,
) -> Result<impl Iterator<Item = T>, MarketError> {
    match field(body, name)? {
        Value::Array(rows) => Ok(rows
            .into_iter()
            .filter_map(|row| serde_json::from_value(row).ok())),
        _ => Err(HttpError::Decode("Preisliste fehlt".into()).into()),
    }
}

fn asks(name: &str, phase: Option<&str>, cents: Cents, count: u32) -> Vec<MarketQuote> {
    let phase = phase.filter(|phase| name.contains("Doppler") && names::PHASES.contains(phase));
    let phased = phase.map(|phase| names::with_phase(name, Some(phase)));
    let plain = Some(name.to_owned());
    [phased, plain]
        .into_iter()
        .flatten()
        .map(|name| MarketQuote::ask(name, cents, Some(count)))
        .collect()
}

fn finish(quotes: Vec<MarketQuote>, rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    if rates.rate("USD").is_none() {
        return Err(MarketError::MissingRate("USD"));
    }
    if quotes.is_empty() {
        return Err(MarketError::Empty);
    }
    Ok(merge_cheapest(quotes))
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::Http;
    use skinwatch_core::rates::RATES_URL;
    use wiremock::matchers::any;
    use wiremock::{Mock, MockBuilder, MockServer, ResponseTemplate};

    use super::*;

    pub const KEY: &str = "geheim-4711";

    pub fn rates() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: [("USD".into(), 1.25)].into(),
        }
    }

    pub fn context<'a>(http: &'a Http, rates: &'a Rates, key: Option<&'a str>) -> FetchContext<'a> {
        FetchContext {
            http,
            rates,
            key,
            wanted: &[],
        }
    }

    pub fn find(quotes: &[MarketQuote], name: &str) -> MarketQuote {
        let mut found = quotes.iter().filter(|quote| quote.name == name);
        let quote = found
            .next()
            .unwrap_or_else(|| panic!("{name} fehlt"))
            .clone();
        assert!(found.next().is_none(), "{name} ist doppelt");
        quote
    }

    pub async fn check_request(
        fixture: &str,
        request: MockBuilder,
        load: impl AsyncFn(&str, &FetchContext<'_>) -> Result<Vec<MarketQuote>, MarketError>,
    ) {
        let (http, rates, server) = (Http::default(), rates(), MockServer::start().await);

        for key in [None, Some(" ")] {
            let error = load(&server.uri(), &context(&http, &rates, key))
                .await
                .unwrap_err();
            assert!(matches!(error, MarketError::MissingKey));
        }
        assert!(server.received_requests().await.unwrap().is_empty());

        let response = ResponseTemplate::new(200).set_body_string(fixture);
        request
            .respond_with(response)
            .expect(2)
            .mount(&server)
            .await;
        assert!(
            !load(&server.uri(), &context(&http, &rates, Some(KEY)))
                .await
                .unwrap()
                .is_empty()
        );

        let without_dollars = Rates {
            date: "2026-12-24".into(),
            per_eur: Default::default(),
        };
        let error = load(&server.uri(), &context(&http, &without_dollars, Some(KEY)))
            .await
            .unwrap_err();
        assert!(matches!(error, MarketError::MissingRate("USD")));
    }

    pub async fn check_rejections(
        load: impl AsyncFn(&str, &FetchContext<'_>) -> Result<Vec<MarketQuote>, MarketError>,
    ) {
        let (http, rates, server) = (Http::default(), rates(), MockServer::start().await);
        let echo = format!(
            r#"{{"error":"{KEY}","data":"{KEY}","prices":"{KEY}","listings":"{KEY}","730":"{KEY}","content":"{KEY}"}}"#
        );
        let answers = [
            (401, "Zugriff verweigert (401)"),
            (403, "Zugriff verweigert (403)"),
            (429, "Zu viele Anfragen"),
            (200, "Unerwartete Antwort: "),
        ];
        for (status, text) in answers {
            server.reset().await;
            Mock::given(any())
                .respond_with(ResponseTemplate::new(status).set_body_string(echo.clone()))
                .mount(&server)
                .await;
            let error = load(&server.uri(), &context(&http, &rates, Some(KEY)))
                .await
                .unwrap_err();
            assert!(error.to_string().starts_with(text), "{error}");
            assert!(!format!("{error} {error:?}").contains(KEY));
        }
    }

    #[test]
    fn notes_are_short_and_say_that_the_connection_is_untested() {
        for market in all() {
            let info = market.info();
            let note = info.note.unwrap();
            assert!(
                note.contains("nicht mit echtem Schlüssel geprüft"),
                "{}",
                info.id
            );
            assert!(
                note.chars().count() <= 100,
                "{}: {}",
                info.id,
                note.chars().count()
            );
            let fee_note = market.fees().note.unwrap();
            assert!(
                fee_note.chars().count() <= 160,
                "{}: {}",
                info.id,
                fee_note.chars().count()
            );
        }
    }

    #[test]
    fn only_real_doppler_phases_become_part_of_the_name() {
        let names = |name, phase| {
            asks(name, phase, 1, 1)
                .into_iter()
                .map(|quote| quote.name)
                .collect::<Vec<_>>()
        };
        let doppler = "★ Karambit | Doppler (Factory New)";
        assert_eq!(
            names(doppler, Some("Ruby")),
            ["★ Karambit | Doppler Ruby (Factory New)", doppler]
        );
        assert_eq!(names(doppler, Some("Phase 9")), [doppler]);
        let fade = "★ Bayonet | Marble Fade (Minimal Wear)";
        assert_eq!(names(fade, Some("Ruby")), [fade]);
    }

    #[tokio::test]
    #[ignore = "braucht echte Schlüssel in SKINWATCH_KEY_<ID>"]
    async fn live_keyed_markets() {
        let http = Http::default();
        let rates = Rates::fetch(&http, RATES_URL).await.unwrap();
        let mut checked = 0;
        for market in all() {
            let id = market.info().id;
            let Ok(key) = std::env::var(format!("SKINWATCH_KEY_{}", id.to_uppercase())) else {
                continue;
            };
            let quotes = market
                .fetch(&context(&http, &rates, Some(&key)))
                .await
                .unwrap()
                .quotes;
            let cents = find(&quotes, "AK-47 | Redline (Field-Tested)")
                .ask_cents
                .unwrap();
            println!("{id}: {} Preise, Redline {cents} Cent", quotes.len());
            assert!((500..20_000).contains(&cents), "{id}: {cents}");
            checked += 1;
        }
        assert!(checked > 0, "kein Schlüssel gesetzt");
    }
}
