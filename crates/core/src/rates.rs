use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::http::{Http, HttpError};
use crate::types::Cents;

pub const RATES_URL: &str = "https://api.frankfurter.dev/v1/latest?base=EUR";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Rates {
    pub date: String,
    #[serde(rename = "rates")]
    pub per_eur: BTreeMap<String, f64>,
}

impl Rates {
    pub async fn fetch(http: &Http, url: &str) -> Result<Self, HttpError> {
        let rates: Self = http.get_json(url, &[]).await?;
        for currency in ["USD", "CNY"] {
            if rates.rate(currency).is_none() {
                return Err(HttpError::Decode(format!("Kurs für {currency} fehlt")));
            }
        }
        Ok(rates)
    }

    pub fn rate(&self, currency: &str) -> Option<f64> {
        if currency == "EUR" {
            return Some(1.0);
        }
        self.per_eur
            .get(currency)
            .copied()
            .filter(|rate| rate.is_finite() && *rate > 0.0)
    }

    pub fn to_eur_cents(&self, amount: f64, currency: &str) -> Option<Cents> {
        if !amount.is_finite() || amount <= 0.0 {
            return None;
        }
        let cents = amount / self.rate(currency)? * 100.0;
        (cents < 1e12).then(|| (cents.round() as Cents).max(1))
    }
}

#[cfg(test)]
mod tests {
    use wiremock::matchers::any;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    fn rates() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: [
                ("USD".into(), 1.0695),
                ("CNY".into(), 7.5),
                ("XXX".into(), 0.0),
            ]
            .into(),
        }
    }

    #[test]
    fn converts_and_rejects_nonsense() {
        assert_eq!(rates().to_eur_cents(24.60, "USD"), Some(2300));
        assert_eq!(rates().to_eur_cents(10.0, "EUR"), Some(1000));
        assert_eq!(rates().to_eur_cents(0.003, "USD"), Some(1));
        for (amount, currency) in [
            (0.0, "EUR"),
            (-1.0, "EUR"),
            (f64::NAN, "EUR"),
            (1.0, "GBP"),
            (1.0, "XXX"),
            (1e300, "EUR"),
        ] {
            assert_eq!(rates().to_eur_cents(amount, currency), None);
        }
    }

    #[tokio::test]
    async fn an_answer_without_dollars_is_an_error() {
        let server = MockServer::start().await;
        Mock::given(any())
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_string(r#"{"date":"2026-12-24","rates":{"CNY":7.5}}"#),
            )
            .mount(&server)
            .await;
        assert!(Rates::fetch(&Http::default(), &server.uri()).await.is_err());
    }
}
