use std::collections::{HashMap, HashSet};

use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::{market_hash_name, split_phase};
use skinwatch_core::now_ms;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    Cents, Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind, UnixMs,
};
use tokio::sync::Mutex;

use super::{Row, ask, valid, with_plain_names};
use crate::shared::csgotrader::{FILES, MAX_AGE, load_changed};
use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info, unknown_fees,
};

const PRICES_URL: &str = "https://csfloat.com/api/v1/listings/price-list";

const BIDS_PAUSE: i64 = 3 * 60 * 60 * 1000;

#[derive(Default)]
pub struct CsFloat {
    bids: Mutex<Bids>,
}

#[derive(Default)]
struct Bids {
    asked_at: UnixMs,
    priced_at: UnixMs,
    etag: Option<String>,
    by_name: HashMap<String, Cents>,
}

impl Bids {
    async fn refresh(&mut self, url: &str, context: &FetchContext<'_>, now: UnixMs) {
        if now - self.asked_at < BIDS_PAUSE {
            return;
        }
        self.asked_at = now;
        let known = self.etag.as_deref();
        let Ok((fetched, etag)) = load_changed(context.http, context.rates, url, known).await
        else {
            return;
        };
        self.etag = etag;
        self.priced_at = fetched.priced_at.unwrap_or_default();
        self.by_name = fetched
            .quotes
            .into_iter()
            .filter(|quote| split_phase(&quote.name).1.is_none())
            .filter_map(|quote| Some((quote.name, quote.bid_cents?)))
            .collect();
    }

    fn add_to(&self, quotes: &mut Vec<MarketQuote>, now: UnixMs) {
        if u128::try_from(now - self.priced_at).is_ok_and(|age| age > MAX_AGE.as_millis()) {
            return;
        }
        for quote in quotes.iter_mut() {
            let bid = self.by_name.get(&quote.name).copied();
            quote.bid_cents = bid.filter(|bid| quote.ask_cents.is_none_or(|ask| *bid <= ask));
        }
        let offered: HashSet<_> = quotes.iter().map(|quote| quote.name.clone()).collect();
        let only_bids = self.by_name.iter();
        quotes.extend(
            only_bids
                .filter(|(name, _)| !offered.contains(*name))
                .map(|(name, bid)| MarketQuote {
                    name: name.clone(),
                    ask_cents: None,
                    ask_count: None,
                    bid_cents: Some(*bid),
                    bid_count: None,
                }),
        );
    }
}

#[derive(Deserialize)]
struct Item {
    market_hash_name: String,
    quantity: u32,
    min_price: f64,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let quotes = valid(parse_json::<Vec<Row<Item>>>(body)?)
        .filter_map(|item| {
            ask(
                rates,
                &item.market_hash_name,
                item.min_price / 100.0,
                "USD",
                item.quantity,
            )
        })
        .collect();
    with_plain_names(quotes)
}

#[async_trait]
impl Market for CsFloat {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            note: Some(
                "Mit Schlüssel siehst du auch jedes einzelne Angebot mit Float und Stickern."
                    .into(),
            ),
            key_url: Some("https://csfloat.com/profile".into()),
            ..market_info(
                "csfloat",
                "CSFloat",
                "https://csfloat.com",
                MarketKind::PeerToPeer,
                MarketAccess::OptionalKey,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 200,
            payout_bps: 350,
            payout_min_cents: 470,
            deposit_bps: 280,
            balance_reusable: true,
            confidence: Confidence::Official,
            source_url: Some("https://csfloat.com/faq#withdrawals/fees".into()),
            note: Some(
                "Auszahlung 2,5 % plus bis 1 % Umrechnung in Euro. Erlös erst nach etwa 8 Tagen frei. Einzahlung per Karte 2,8 % laut CSFloat-Blog von 2023."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "https://csfloat.com/search?market_hash_name={}",
            encode(&market_hash_name(name))
        )
    }

    fn merges_phases(&self) -> bool {
        true
    }

    fn day_old_bids(&self) -> bool {
        true
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let response = context.http.get(PRICES_URL, &[]).await?;
        let mut quotes = parse(&response.body, context.rates)?;
        let mut bids = self.bids.lock().await;
        let url = format!("{FILES}/csfloat.json");
        bids.refresh(&url, context, now_ms()).await;
        bids.add_to(&mut quotes, now_ms());
        Ok(quotes.into())
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::Http;
    use wiremock::matchers::any;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::super::testing::{REDLINE, ask_of, check_live, no_rates, rates};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/csfloat.json");

    #[test]
    fn reads_dollar_cents_and_skips_unusable_rows() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(ask_of(&quotes, REDLINE), Some((2300, 3389)));
        assert_eq!(
            ask_of(&quotes, "StatTrak™ AK-47 | Redline (Field-Tested)"),
            Some((5045, 589))
        );
        assert_eq!(
            ask_of(&quotes, "P250 | Sand Dune (Battle-Scarred)"),
            Some((3, 223))
        );
        assert_eq!(
            ask_of(&quotes, "★ Karambit | Doppler (Factory New)"),
            Some((102_085, 697))
        );
        assert_eq!(quotes.len(), 10);
        assert!(matches!(
            parse(FIXTURE, &no_rates()),
            Err(MarketError::MissingRate("USD"))
        ));
        assert!(matches!(parse(b"[]", &rates()), Err(MarketError::Empty)));
    }

    const BIDS: &str = include_str!("../../fixtures/csfloat_bids.json");
    const ONLY_BID: &str = "AUG | Plague (Well-Worn)";

    async fn bids_from(server: &MockServer, bids: &mut Bids, now: UnixMs) {
        let context = FetchContext {
            http: &Http::default(),
            rates: &rates(),
            key: None,
            wanted: &[],
        };
        bids.refresh(&server.uri(), &context, now).await;
    }

    async fn serve(server: &MockServer, answer: ResponseTemplate, requests: u64) {
        server.reset().await;
        Mock::given(any())
            .respond_with(answer)
            .expect(requests)
            .mount(server)
            .await;
    }

    fn file() -> ResponseTemplate {
        ResponseTemplate::new(200)
            .set_body_string(BIDS)
            .insert_header("ETag", "\"one\"")
            .insert_header("Last-Modified", "Fri, 01 Jan 2100 00:00:00 GMT")
    }

    fn bid_of(quotes: &[MarketQuote], name: &str) -> Option<Cents> {
        quotes
            .iter()
            .find(|quote| quote.name == name)
            .and_then(|quote| quote.bid_cents)
    }

    #[tokio::test]
    async fn bids_join_the_offers_unless_they_are_higher_or_older_than_a_day() {
        let server = MockServer::start().await;
        serve(&server, file(), 1).await;
        let mut bids = Bids::default();
        bids_from(&server, &mut bids, now_ms()).await;

        let offers = parse(FIXTURE, &rates()).unwrap();
        let mut quotes = offers.clone();
        bids.add_to(&mut quotes, bids.priced_at);
        assert_eq!(ask_of(&quotes, REDLINE), Some((2300, 3389)));
        assert_eq!(bid_of(&quotes, REDLINE), Some(2207));
        assert_eq!(bid_of(&quotes, ONLY_BID), Some(32));
        assert!(
            quotes
                .iter()
                .all(|quote| split_phase(&quote.name).1.is_none())
        );

        let mut cheaper = vec![MarketQuote::ask(REDLINE, 2206, Some(1))];
        bids.add_to(&mut cheaper, bids.priced_at);
        assert_eq!(bid_of(&cheaper, REDLINE), None);

        let mut late = offers.clone();
        let day = 24 * 60 * 60 * 1000;
        bids.add_to(&mut late, bids.priced_at + day + 1);
        assert_eq!(late, offers);
    }

    #[tokio::test]
    async fn the_file_is_asked_rarely_and_a_failure_keeps_the_known_bids() {
        let server = MockServer::start().await;
        let mut bids = Bids::default();
        let start = now_ms();
        serve(&server, file(), 1).await;
        bids_from(&server, &mut bids, start).await;
        bids_from(&server, &mut bids, start + BIDS_PAUSE - 1).await;
        server.verify().await;
        let known = bids.by_name.clone();
        assert!(known.contains_key(REDLINE));

        for (round, status) in [(1, 304), (2, 503)] {
            serve(&server, ResponseTemplate::new(status), 1).await;
            bids_from(&server, &mut bids, start + round * BIDS_PAUSE).await;
            let asked = server.received_requests().await.unwrap();
            assert_eq!(asked[0].headers["if-none-match"], "\"one\"");
            assert_eq!(bids.by_name, known);
            server.verify().await;
        }
    }

    #[tokio::test]
    async fn without_the_file_the_offers_stay() {
        let server = MockServer::start().await;
        serve(&server, ResponseTemplate::new(404), 1).await;
        let mut bids = Bids::default();
        bids_from(&server, &mut bids, now_ms()).await;
        let offers = parse(FIXTURE, &rates()).unwrap();
        let mut quotes = offers.clone();
        bids.add_to(&mut quotes, now_ms());
        assert_eq!(quotes, offers);
    }

    #[test]
    fn links_search_without_the_phase() {
        assert_eq!(
            CsFloat::default().item_url("★ Karambit | Doppler Phase 2 (Factory New)"),
            "https://csfloat.com/search?market_hash_name=%E2%98%85%20Karambit%20%7C%20Doppler%20%28Factory%20New%29"
        );
    }

    #[tokio::test]
    #[ignore = "echtes Netz"]
    async fn live_csfloat() {
        let quotes = check_live(&CsFloat::default()).await;
        let bids = quotes.iter().filter(|quote| quote.bid_cents.is_some());
        println!("csfloat: {} Gebote", bids.count());
        let redline = quotes.iter().find(|quote| quote.name == REDLINE).unwrap();
        println!("{redline:?}");
        assert!(redline.bid_cents.is_some());
    }
}
