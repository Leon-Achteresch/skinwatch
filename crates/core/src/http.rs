use std::time::Duration;

use futures::StreamExt;
pub use reqwest::Method;
use reqwest::{StatusCode, header};
use serde::de::DeserializeOwned;

const USER_AGENT: &str = concat!("Skinwatch/", env!("CARGO_PKG_VERSION"));

#[derive(Debug, thiserror::Error)]
pub enum HttpError {
    #[error("Zeitüberschreitung")]
    Timeout,
    #[error("Zu viele Anfragen")]
    RateLimited { retry_after: Option<Duration> },
    #[error("Zugriff verweigert ({0})")]
    Denied(u16),
    #[error("Server antwortet mit {0}")]
    Status(u16),
    #[error("Antwort ist zu groß")]
    TooLarge,
    #[error("Unerwartete Antwort: {0}")]
    Decode(String),
    #[error("Keine Verbindung: {0}")]
    Network(String),
}

impl From<reqwest::Error> for HttpError {
    fn from(error: reqwest::Error) -> Self {
        let error = error.without_url();
        if error.is_timeout() {
            Self::Timeout
        } else if error.is_decode() {
            Self::Decode(error.to_string())
        } else {
            Self::Network(error.to_string())
        }
    }
}

#[derive(Debug, Clone)]
pub struct Response {
    pub body: Vec<u8>,
    pub last_modified: Option<chrono::DateTime<chrono::Utc>>,
    pub etag: Option<String>,
}

#[derive(Debug, Clone)]
pub struct Http {
    client: reqwest::Client,
    max_bytes: usize,
}

impl Default for Http {
    fn default() -> Self {
        Self::new(Duration::from_secs(60), 64 * 1024 * 1024)
    }
}

impl Http {
    pub fn new(timeout: Duration, max_bytes: usize) -> Self {
        let client = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(10).min(timeout))
            .timeout(timeout)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("TLS-Unterstützung ist fest eingebaut");
        Self { client, max_bytes }
    }

    pub async fn get(&self, url: &str, headers: &[(&str, &str)]) -> Result<Response, HttpError> {
        let mut request = self.client.get(url);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        self.send(request).await
    }

    pub async fn post_form(
        &self,
        url: &str,
        form: &[(String, String)],
    ) -> Result<Response, HttpError> {
        let body = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(form)
            .finish();
        let request = self
            .client
            .post(url)
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(body);
        self.send(request).await
    }

    pub async fn post_json(
        &self,
        url: &str,
        headers: &[(&str, &str)],
        body: &serde_json::Value,
    ) -> Result<Response, HttpError> {
        let mut request = self.client.post(url).json(body);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        self.send(request).await
    }

    pub async fn post_bytes(
        &self,
        url: &str,
        headers: &[(&str, &str)],
        body: Vec<u8>,
    ) -> Result<Response, HttpError> {
        let mut request = self.client.post(url).body(body);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        self.send(request).await
    }

    pub async fn exchange_json(
        &self,
        method: Method,
        url: &str,
        headers: &[(&str, &str)],
        body: &serde_json::Value,
    ) -> Result<(u16, Vec<u8>), HttpError> {
        let mut request = self.client.request(method, url).json(body);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let response = request.send().await?;
        Ok((response.status().as_u16(), self.body(response).await?))
    }

    pub async fn get_json<T: DeserializeOwned>(
        &self,
        url: &str,
        headers: &[(&str, &str)],
    ) -> Result<T, HttpError> {
        parse_json(&self.get(url, headers).await?.body)
    }

    async fn send(&self, request: reqwest::RequestBuilder) -> Result<Response, HttpError> {
        let response = request.send().await?;
        let status = response.status();
        if status == StatusCode::TOO_MANY_REQUESTS {
            let retry_after = response
                .headers()
                .get(header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok()?.parse().ok())
                .map(Duration::from_secs);
            return Err(HttpError::RateLimited { retry_after });
        }
        if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
            return Err(HttpError::Denied(status.as_u16()));
        }
        if !status.is_success() {
            return Err(HttpError::Status(status.as_u16()));
        }
        let last_modified = response
            .headers()
            .get(header::LAST_MODIFIED)
            .and_then(|value| chrono::DateTime::parse_from_rfc2822(value.to_str().ok()?).ok())
            .map(|value| value.to_utc());
        let etag = response
            .headers()
            .get(header::ETAG)
            .and_then(|value| Some(value.to_str().ok()?.to_owned()));
        Ok(Response {
            body: self.body(response).await?,
            last_modified,
            etag,
        })
    }

    async fn body(&self, response: reqwest::Response) -> Result<Vec<u8>, HttpError> {
        let mut body = Vec::new();
        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk?;
            if body.len() + chunk.len() > self.max_bytes {
                return Err(HttpError::TooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        Ok(body)
    }
}

pub fn parse_json<T: DeserializeOwned>(body: &[u8]) -> Result<T, HttpError> {
    serde_json::from_slice(body).map_err(|error| HttpError::Decode(error.to_string()))
}

#[cfg(test)]
mod tests {
    use wiremock::matchers::{body_json, body_string, header, method};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    async fn server(response: ResponseTemplate) -> MockServer {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(response)
            .mount(&server)
            .await;
        server
    }

    #[tokio::test]
    async fn maps_status_codes_to_errors() {
        let http = Http::default();
        let limited = server(ResponseTemplate::new(429).insert_header("Retry-After", "42")).await;
        let denied = server(ResponseTemplate::new(403)).await;
        let broken = server(ResponseTemplate::new(502)).await;
        let moved =
            server(ResponseTemplate::new(301).insert_header("Location", "https://example.com"))
                .await;

        assert!(matches!(
            http.get(&limited.uri(), &[]).await,
            Err(HttpError::RateLimited { retry_after: Some(wait) }) if wait == Duration::from_secs(42)
        ));
        assert!(matches!(
            http.get(&denied.uri(), &[]).await,
            Err(HttpError::Denied(403))
        ));
        assert!(matches!(
            http.get(&broken.uri(), &[]).await,
            Err(HttpError::Status(502))
        ));
        assert!(matches!(
            http.get(&moved.uri(), &[]).await,
            Err(HttpError::Status(301))
        ));
    }

    #[tokio::test]
    async fn rejects_oversized_slow_and_invalid_answers() {
        let small = Http::new(Duration::from_millis(300), 8);
        let large = server(ResponseTemplate::new(200).set_body_string("123456789")).await;
        let slow = server(ResponseTemplate::new(200).set_delay(Duration::from_secs(5))).await;
        let html = server(ResponseTemplate::new(200).set_body_string("<html>")).await;

        assert!(matches!(
            small.get(&large.uri(), &[]).await,
            Err(HttpError::TooLarge)
        ));
        assert!(matches!(
            small.get(&slow.uri(), &[]).await,
            Err(HttpError::Timeout)
        ));
        assert!(matches!(
            small.get_json::<u32>(&html.uri(), &[]).await,
            Err(HttpError::Decode(_))
        ));
    }

    #[tokio::test]
    async fn reads_last_modified_and_posts_forms() {
        let http = Http::default();
        let server = server(
            ResponseTemplate::new(200)
                .insert_header("Last-Modified", "Sun, 27 Dec 2026 20:29:00 GMT"),
        )
        .await;
        Mock::given(method("POST"))
            .and(body_string("a=1+%26+2"))
            .respond_with(ResponseTemplate::new(200).set_body_string("ok"))
            .mount(&server)
            .await;

        let response = http.get(&server.uri(), &[]).await.unwrap();
        assert_eq!(
            response.last_modified.unwrap().to_rfc3339(),
            "2026-12-27T20:29:00+00:00"
        );
        let posted = http
            .post_form(&server.uri(), &[("a".into(), "1 & 2".into())])
            .await
            .unwrap();
        assert_eq!(posted.body, b"ok");
    }

    #[tokio::test]
    async fn posts_json_with_headers() {
        let server = MockServer::start().await;
        let body = serde_json::json!({"titles": ["★ Karambit"], "limit": "2"});
        Mock::given(method("POST"))
            .and(header("content-type", "application/json"))
            .and(header("x-api-key", "k"))
            .and(body_json(&body))
            .respond_with(ResponseTemplate::new(200).set_body_string("ok"))
            .mount(&server)
            .await;

        let http = Http::default();
        assert_eq!(
            http.post_json(&server.uri(), &[("X-Api-Key", "k")], &body)
                .await
                .unwrap()
                .body,
            b"ok"
        );
        assert!(matches!(
            http.post_json(&server.uri(), &[], &body).await,
            Err(HttpError::Status(404))
        ));
    }
}
