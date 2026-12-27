use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::{Http, HttpError, Response, parse_json};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketInfo, MarketKind};
use tokio::sync::Mutex;

use super::{asks, finish, key, keyed_info, rows};
use crate::{FetchContext, Fetched, Market, MarketError, MarketQuote, unknown_fees};

const API: &str = "https://api.mannco.store";

#[derive(Default)]
pub struct ManncoStore {
    session: Mutex<Option<Session>>,
}

struct Session {
    key: String,
    token: String,
}

#[derive(Deserialize)]
struct Row {
    name: String,
    price: f64,
    assetcount: u32,
}

#[async_trait]
impl Market for ManncoStore {
    fn info(&self) -> MarketInfo {
        keyed_info(
            "manncostore",
            "Mannco.store",
            "https://mannco.store",
            MarketKind::PeerToPeer,
            "https://docs.mannco.store/api-reference/authentication",
            "Schlüssel hat volle Kontorechte.",
        )
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 500,
            balance_reusable: true,
            source_url: Some("https://docs.mannco.store/api-reference/inventory/set-item-price".into()),
            note: Some("5 % stehen nur in der API-Beschreibung. Auszahlungswege, Gebühren und Mindestbetrag sind nicht veröffentlicht.".into()),
            confidence: Confidence::Unknown,
            ..unknown_fees()
        }
    }

    fn item_url(&self, _name: &str) -> String {
        "https://mannco.store".into()
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(330)
    }

    fn merges_phases(&self) -> bool {
        true
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        self.load(API, context).await.map(Fetched::from)
    }
}

impl ManncoStore {
    async fn load(
        &self,
        api: &str,
        context: &FetchContext<'_>,
    ) -> Result<Vec<MarketQuote>, MarketError> {
        let key = key(context)?;
        let mut session = self.session.lock().await;
        let known = match session.as_ref().filter(|session| session.key == key) {
            Some(session) => prices(api, context.http, &session.token).await,
            None => Err(HttpError::Denied(401)),
        };
        let response = match known {
            Err(HttpError::Denied(_)) => {
                let token = login(api, context.http, key).await?;
                let session = session.insert(Session {
                    key: key.to_owned(),
                    token,
                });
                prices(api, context.http, &session.token).await?
            }
            known => known?,
        };
        finish(parse(&response.body, context.rates)?, context.rates)
    }
}

async fn login(api: &str, http: &Http, key: &str) -> Result<String, HttpError> {
    let response = http
        .post_form(
            &format!("{api}/user/login"),
            &[("apiKey".into(), key.into())],
        )
        .await?;
    let answer: Value = parse_json(&response.body)?;
    let token = answer.pointer("/content/jwt").and_then(Value::as_str);
    token
        .map(str::to_owned)
        .ok_or_else(|| HttpError::Decode("Anmeldung ohne Token".into()))
}

async fn prices(api: &str, http: &Http, token: &str) -> Result<Response, HttpError> {
    let url = format!("{api}/item/prices?game=730&outofstock=0");
    http.get(&url, &[("Authorization", &format!("Bearer {token}"))])
        .await
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    let quotes = rows::<Row>(body, "content")?
        .filter(|row| row.assetcount > 0)
        .filter_map(|row| {
            let cents = rates.to_eur_cents(row.price / 100.0, "USD")?;
            Some(asks(&row.name, None, cents, row.assetcount))
        });
    Ok(quotes.flatten().collect())
}

#[cfg(test)]
mod tests {
    use wiremock::matchers::{body_string, header, method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::super::tests::{KEY, check_rejections, context, find, rates};
    use super::*;

    const FIXTURE: &str = include_str!("../../fixtures/manncostore.json");

    async fn mount_login(server: &MockServer, token: &str, times: u64) {
        let answer = format!(r#"{{"err":false,"success":true,"content":{{"jwt":"{token}"}}}}"#);
        Mock::given(method("POST"))
            .and(path("/user/login"))
            .and(body_string("apiKey=geheim-4711"))
            .respond_with(ResponseTemplate::new(200).set_body_string(answer))
            .up_to_n_times(times)
            .expect(times)
            .mount(server)
            .await;
    }

    async fn mount_prices(server: &MockServer, token: &str, status: u16, times: u64) {
        Mock::given(method("GET"))
            .and(path("/item/prices"))
            .and(query_param("game", "730"))
            .and(query_param("outofstock", "0"))
            .and(header("Authorization", format!("Bearer {token}")))
            .respond_with(ResponseTemplate::new(status).set_body_string(FIXTURE))
            .up_to_n_times(times)
            .expect(times)
            .mount(server)
            .await;
    }

    #[test]
    fn reads_cents_and_skips_rows_without_stock() {
        let quotes = parse(FIXTURE.as_bytes(), &rates()).unwrap();
        assert_eq!(quotes.len(), 6);
        assert_eq!(
            find(&quotes, "AK-47 | Redline (Field-Tested)"),
            MarketQuote::ask("AK-47 | Redline (Field-Tested)", 3400, Some(12))
        );
        assert_eq!(
            find(&quotes, "MAG-7 | Storm (Battle-Scarred)").ask_cents,
            Some(1)
        );
    }

    #[tokio::test]
    async fn logs_in_once_and_again_when_the_token_is_no_longer_accepted() {
        let (http, rates, server) = (Http::default(), rates(), MockServer::start().await);
        let market = ManncoStore::default();
        let context = context(&http, &rates, Some(KEY));

        mount_login(&server, "erster", 1).await;
        mount_prices(&server, "erster", 200, 2).await;
        for _ in 0..2 {
            assert_eq!(market.load(&server.uri(), &context).await.unwrap().len(), 6);
        }
        server.verify().await;

        server.reset().await;
        mount_prices(&server, "erster", 403, 1).await;
        mount_login(&server, "zweiter", 1).await;
        mount_prices(&server, "zweiter", 200, 1).await;
        assert_eq!(market.load(&server.uri(), &context).await.unwrap().len(), 6);
        server.verify().await;
    }

    #[tokio::test]
    async fn a_new_key_does_not_use_the_old_token_and_a_missing_key_sends_nothing() {
        let (http, rates, server) = (Http::default(), rates(), MockServer::start().await);
        let market = ManncoStore::default();
        *market.session.lock().await = Some(Session {
            key: "alt".into(),
            token: "alt".into(),
        });
        let error = market
            .load(&server.uri(), &context(&http, &rates, None))
            .await
            .unwrap_err();
        assert!(matches!(error, MarketError::MissingKey));
        assert!(server.received_requests().await.unwrap().is_empty());

        mount_login(&server, "neu", 1).await;
        mount_prices(&server, "neu", 200, 1).await;
        market
            .load(&server.uri(), &context(&http, &rates, Some(KEY)))
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn rejected_keys_and_strange_answers_stay_secret() {
        check_rejections(async |api: &str, context: &FetchContext<'_>| {
            ManncoStore::default().load(api, context).await
        })
        .await;
    }
}
