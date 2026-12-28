pub mod keyed;
pub mod links;
pub mod native;
pub mod priority;
pub mod shared;
pub mod west;

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use skinwatch_core::http::{Http, HttpError, Response};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    Cents, Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind, UnixMs,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarketQuote {
    pub name: String,
    pub ask_cents: Option<Cents>,
    pub ask_count: Option<u32>,
    pub bid_cents: Option<Cents>,
    pub bid_count: Option<u32>,
}

impl MarketQuote {
    pub fn ask(name: impl Into<String>, cents: Cents, count: Option<u32>) -> Self {
        Self {
            name: name.into(),
            ask_cents: Some(cents),
            ask_count: count,
            bid_cents: None,
            bid_count: None,
        }
    }
}

#[derive(Debug, Default)]
pub struct Fetched {
    pub quotes: Vec<MarketQuote>,
    pub priced_at: Option<UnixMs>,
    pub failed: Vec<String>,
    pub not_asked: Vec<String>,
    pub failure: Option<MarketError>,
}

impl From<Vec<MarketQuote>> for Fetched {
    fn from(quotes: Vec<MarketQuote>) -> Self {
        Self {
            quotes,
            ..Self::default()
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum MarketError {
    #[error(transparent)]
    Http(#[from] HttpError),
    #[error("Schlüssel fehlt")]
    MissingKey,
    #[error("Wechselkurs für {0} fehlt")]
    MissingRate(&'static str),
    #[error("Daten sind älter als {0} Stunden")]
    Outdated(i64),
    #[error("Keine Preise in der Antwort")]
    Empty,
    #[error("Diese Seite bietet keine Preisabfrage an")]
    LinkOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Coverage {
    Everything,
    WantedOnly { max_items: usize },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    Automatic,
    UserOnly,
}

pub struct FetchContext<'a> {
    pub http: &'a Http,
    pub rates: &'a Rates,
    pub key: Option<&'a str>,
    pub wanted: &'a [String],
}

#[async_trait]
pub trait Market: Send + Sync {
    fn info(&self) -> MarketInfo;
    fn fees(&self) -> FeeProfile;
    fn item_url(&self, name: &str) -> String;

    fn coverage(&self) -> Coverage {
        Coverage::Everything
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(300)
    }

    fn source_delay(&self) -> Duration {
        Duration::ZERO
    }

    fn merges_phases(&self) -> bool {
        false
    }

    fn day_old_bids(&self) -> bool {
        false
    }

    fn trigger(&self) -> Trigger {
        Trigger::Automatic
    }

    fn key_id(&self) -> String {
        self.info().id
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError>;
}

pub type SharedMarket = Arc<dyn Market>;

pub fn all_markets() -> Vec<SharedMarket> {
    let markets: Vec<_> = [
        priority::all(),
        native::all(),
        west::all(),
        shared::all(),
        keyed::all(),
        links::all(),
    ]
    .into_iter()
    .flatten()
    .collect();
    debug_assert_eq!(
        markets
            .iter()
            .map(|market| market.info().id)
            .collect::<HashSet<_>>()
            .len(),
        markets.len(),
        "Marktplatz-IDs müssen eindeutig sein"
    );
    markets
}

pub fn market_info(
    id: &str,
    name: &str,
    homepage: &str,
    kind: MarketKind,
    access: MarketAccess,
) -> MarketInfo {
    MarketInfo {
        id: id.into(),
        name: name.into(),
        homepage: homepage.into(),
        kind,
        access,
        can_sell: true,
        can_buy: true,
        usable_in_germany: Some(true),
        trade_value: false,
        key_url: None,
        note: None,
    }
}

pub fn unknown_fees() -> FeeProfile {
    FeeProfile {
        sell_bps: 0,
        sell_tiers: Vec::new(),
        payout_bps: 0,
        payout_fixed_cents: 0,
        payout_min_cents: 0,
        deposit_bps: 0,
        deposit_fixed_cents: 0,
        purchase_min_cents: 0,
        instant_sell_bps: None,
        balance_reusable: false,
        payout_possible: true,
        confidence: Confidence::Unknown,
        source_url: None,
        note: None,
    }
}

pub fn encode(name: &str) -> String {
    url::form_urlencoded::byte_serialize(name.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
}

pub fn merge_cheapest(quotes: impl IntoIterator<Item = MarketQuote>) -> Vec<MarketQuote> {
    let mut merged = HashMap::<String, MarketQuote>::new();
    for quote in quotes {
        let Some(known) = merged.get_mut(&quote.name) else {
            merged.insert(quote.name.clone(), quote);
            continue;
        };
        (known.ask_cents, known.ask_count) = best(
            (known.ask_cents, known.ask_count),
            (quote.ask_cents, quote.ask_count),
            Cents::min,
        );
        (known.bid_cents, known.bid_count) = best(
            (known.bid_cents, known.bid_count),
            (quote.bid_cents, quote.bid_count),
            Cents::max,
        );
    }
    merged.into_values().collect()
}

type Level = (Option<Cents>, Option<u32>);

fn best(left: Level, right: Level, better: fn(Cents, Cents) -> Cents) -> Level {
    match (left, right) {
        ((Some(a), units), (Some(b), more)) if a == b => (
            Some(a),
            match (units, more) {
                (Some(units), Some(more)) => Some(units.saturating_add(more)),
                _ => units.or(more),
            },
        ),
        ((Some(a), _), (Some(b), _)) if better(a, b) == b => right,
        ((None, _), _) => right,
        _ => left,
    }
}

pub fn concerns_one_item(error: &MarketError) -> bool {
    matches!(
        error,
        MarketError::Http(HttpError::Status(_) | HttpError::Decode(_) | HttpError::TooLarge)
    )
}

pub(crate) async fn one_by_one(
    context: &FetchContext<'_>,
    max_requests: usize,
    pause: Duration,
    urls: impl Fn(&str) -> Vec<String>,
    read: impl Fn(&str, Result<Response, HttpError>) -> Result<Vec<MarketQuote>, MarketError>,
) -> Result<Fetched, MarketError> {
    let requests = |name: &str| urls(name).into_iter().map(|url| (url, None)).collect();
    ask_each(context, max_requests, pause, requests, read).await
}

pub(crate) type Request = (String, Option<serde_json::Value>);

pub(crate) async fn ask_each(
    context: &FetchContext<'_>,
    max_requests: usize,
    pause: Duration,
    requests: impl Fn(&str) -> Vec<Request>,
    read: impl Fn(&str, Result<Response, HttpError>) -> Result<Vec<MarketQuote>, MarketError>,
) -> Result<Fetched, MarketError> {
    let wanted = context.wanted;
    let mut fetched = Fetched::default();
    let mut answered = HashMap::<Request, bool>::new();
    let mut last_error = MarketError::Empty;
    let mut finished = wanted.len();
    'names: for (index, name) in wanted.iter().enumerate() {
        let requests = requests(name);
        let new = requests
            .iter()
            .filter(|request| !answered.contains_key(*request));
        if !answered.is_empty() && answered.len() + new.count() > max_requests {
            finished = index;
            break;
        }
        let mut complete = true;
        for request in requests {
            if let Some(answered) = answered.get(&request) {
                complete &= answered;
                continue;
            }
            if !answered.is_empty() {
                tokio::time::sleep(pause).await;
            }
            let answer = match &request {
                (url, Some(body)) => context.http.post_json(url, &[], body).await,
                (url, None) => context.http.get(url, &[]).await,
            };
            let answer = read(name, answer);
            answered.insert(request, answer.is_ok());
            match answer {
                Ok(quotes) => fetched.quotes.extend(quotes),
                Err(error) if concerns_one_item(&error) => {
                    complete = false;
                    last_error = error;
                }
                Err(error) => {
                    fetched.failure = Some(error);
                    finished = index;
                    break 'names;
                }
            }
        }
        if !complete {
            fetched.failed.push(name.clone());
        }
    }
    fetched.not_asked = wanted[finished..].to_vec();
    if fetched.failed.len() + fetched.not_asked.len() == wanted.len() {
        return Err(fetched.failure.unwrap_or(last_error));
    }
    let unanswered = [&fetched.failed[..], &fetched.not_asked].concat();
    fetched.quotes = merge_cheapest(fetched.quotes);
    fetched
        .quotes
        .retain(|quote| !unanswered.contains(&quote.name));
    Ok(fetched)
}

#[cfg(test)]
mod tests {
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    #[test]
    fn the_registry_is_consistent() {
        let markets = all_markets();
        let ids: HashSet<_> = markets.iter().map(|market| market.info().id).collect();
        assert_eq!(ids.len(), markets.len());
        for market in &markets {
            let info = market.info();
            assert!(info.homepage.starts_with("https://"), "{}", info.id);
            assert!(
                info.id
                    .chars()
                    .all(|char| char.is_ascii_lowercase() || char.is_ascii_digit()),
                "{}",
                info.id
            );
            let fees = market.fees();
            assert!(
                fees.sell_bps < 5_000 && fees.payout_bps < 5_000 && fees.deposit_bps < 5_000,
                "{}",
                info.id
            );
            assert!(
                fees.sell_tiers.is_sorted_by_key(|tier| tier.from_cents),
                "{}",
                info.id
            );
            for name in [
                "AK-47 | Redline (Field-Tested)",
                "★ StatTrak™ Karambit | Doppler Phase 2 (Factory New)",
                "a\"b<c>&d#e",
            ] {
                let link = url::Url::parse(&market.item_url(name))
                    .unwrap_or_else(|error| panic!("{}: {error}", info.id));
                assert_eq!(link.scheme(), "https", "{}", info.id);
            }
            assert!(
                info.access != MarketAccess::RequiresKey || info.key_url.is_some(),
                "{}",
                info.id
            );
        }
    }

    #[test]
    fn fees_match_the_pages_checked_in_december_2026() {
        let markets = all_markets();
        for (id, sell, payout, payout_min, deposit, purchase_min, confidence) in [
            ("skinport", 800, 0, 1_000, 0, 500, Confidence::Official),
            ("csfloat", 200, 350, 470, 280, 0, Confidence::Official),
            ("skinbaron", 1500, 0, 500, 0, 0, Confidence::Official),
            ("whitemarket", 500, 300, 940, 300, 940, Confidence::Official),
            ("buffmarket", 250, 100, 4_700, 0, 0, Confidence::ThirdParty),
            ("dmarket", 200, 0, 470, 0, 0, Confidence::ThirdParty),
            ("marketcsgo", 500, 500, 0, 0, 0, Confidence::ThirdParty),
        ] {
            let fees = markets
                .iter()
                .find(|market| market.info().id == id)
                .unwrap()
                .fees();
            assert_eq!(
                (
                    fees.sell_bps,
                    fees.payout_bps,
                    fees.payout_min_cents,
                    fees.deposit_bps,
                    fees.purchase_min_cents,
                    fees.confidence
                ),
                (sell, payout, payout_min, deposit, purchase_min, confidence),
                "{id}"
            );
        }
    }

    #[test]
    fn an_unknown_payout_minimum_is_never_official_and_the_note_names_it() {
        for market in all_markets() {
            let (info, fees) = (market.info(), market.fees());
            let note = fees.note.unwrap_or_default();
            assert!(
                note.chars().count() <= 160,
                "{}: {}",
                info.id,
                note.chars().count()
            );
            assert!(
                info.note.unwrap_or_default().chars().count() <= 100,
                "{}",
                info.id
            );
            assert!(
                fees.confidence != Confidence::Official || fees.source_url.is_some(),
                "{}",
                info.id
            );
            if info.can_sell
                && fees.payout_possible
                && fees.payout_min_cents == 0
                && fees.sell_bps > 0
            {
                assert_ne!(fees.confidence, Confidence::Official, "{}", info.id);
                assert!(note.contains("Mindest"), "{}", info.id);
            }
        }
    }

    #[test]
    fn duplicates_keep_the_best_prices_and_count_only_the_units_at_that_price() {
        let quote = |ask, bid, count| MarketQuote {
            name: "A".into(),
            ask_cents: ask,
            ask_count: count,
            bid_cents: bid,
            bid_count: bid.map(|_| 5),
        };
        let merged = merge_cheapest([
            quote(Some(500), None, Some(2)),
            quote(Some(400), Some(300), Some(1)),
            quote(None, Some(350), None),
            quote(Some(400), None, Some(3)),
            quote(Some(450), Some(200), Some(9)),
        ]);
        assert_eq!(merged, vec![quote(Some(400), Some(350), Some(4))]);
    }

    async fn ask_routes(
        server: &MockServer,
        wanted: &[&str],
        max_requests: usize,
    ) -> Result<Fetched, MarketError> {
        let rates = Rates {
            date: String::new(),
            per_eur: Default::default(),
        };
        let wanted: Vec<_> = wanted.iter().map(|name| name.to_string()).collect();
        let context = FetchContext {
            http: &Http::default(),
            rates: &rates,
            key: None,
            wanted: &wanted,
        };
        let urls = |name: &str| {
            let parts = name.split('+');
            parts
                .map(|part| format!("{}/{part}", server.uri()))
                .collect()
        };
        let read = |name: &str, answer: Result<Response, HttpError>| {
            answer?;
            Ok(vec![
                MarketQuote::ask(name, 100, Some(1)),
                MarketQuote::ask("limit", 1, Some(1)),
            ])
        };
        one_by_one(&context, max_requests, Duration::ZERO, urls, read).await
    }

    async fn routes(answers: &[(&str, u16, u64)]) -> MockServer {
        let server = MockServer::start().await;
        for (route, status, hits) in answers {
            Mock::given(path(*route))
                .respond_with(ResponseTemplate::new(*status).insert_header("Retry-After", "77"))
                .expect(*hits)
                .mount(&server)
                .await;
        }
        server
    }

    #[tokio::test]
    async fn a_limit_in_the_middle_keeps_the_answers_and_names_the_rest() {
        let server = routes(&[
            ("/broken", 500, 1),
            ("/a", 200, 1),
            ("/limit", 429, 1),
            ("/b", 200, 0),
        ])
        .await;
        let fetched = ask_routes(&server, &["broken", "a", "limit", "b"], 9)
            .await
            .unwrap();
        assert_eq!(fetched.quotes, [MarketQuote::ask("a", 100, Some(1))]);
        assert_eq!(fetched.failed, ["broken"]);
        assert_eq!(fetched.not_asked, ["limit", "b"]);
        assert!(matches!(
            fetched.failure,
            Some(MarketError::Http(HttpError::RateLimited { retry_after: Some(wait) }))
                if wait == Duration::from_secs(77)
        ));
        server.verify().await;
    }

    #[tokio::test]
    async fn a_round_without_any_answer_is_an_error() {
        let server = routes(&[("/limit", 429, 1), ("/broken", 500, 1)]).await;
        assert!(matches!(
            ask_routes(&server, &["broken", "limit"], 9).await,
            Err(MarketError::Http(HttpError::RateLimited { .. }))
        ));
    }

    #[tokio::test]
    async fn too_many_requests_are_cut_between_whole_names_and_no_address_is_asked_twice() {
        let server = routes(&[
            ("/a", 200, 1),
            ("/b", 200, 1),
            ("/c", 200, 1),
            ("/d", 200, 0),
        ])
        .await;
        let fetched = ask_routes(&server, &["a+b", "b", "c+a", "d+a", "a"], 3)
            .await
            .unwrap();
        assert_eq!(fetched.not_asked, ["d+a", "a"]);
        assert!(fetched.failed.is_empty() && fetched.failure.is_none());
        server.verify().await;
    }

    #[tokio::test]
    async fn a_skin_with_one_broken_part_has_no_new_price() {
        let server = routes(&[("/a", 200, 1), ("/broken", 500, 1)]).await;
        let fetched = ask_routes(&server, &["a+broken", "a"], 9).await.unwrap();
        assert_eq!(fetched.failed, ["a+broken"]);
        assert!(fetched.quotes.iter().all(|quote| quote.name != "a+broken"));
        assert!(fetched.not_asked.is_empty());
    }
}
