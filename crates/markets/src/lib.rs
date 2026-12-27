pub mod keyed;
pub mod links;
pub mod native;
pub mod priority;
pub mod shared;
pub mod west;

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use skinwatch_core::http::{Http, HttpError};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Cents, Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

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

    fn trigger(&self) -> Trigger {
        Trigger::Automatic
    }

    fn key_id(&self) -> String {
        self.info().id
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Vec<MarketQuote>, MarketError>;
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
    let mut merged = std::collections::HashMap::<String, MarketQuote>::new();
    for quote in quotes {
        let Some(known) = merged.get_mut(&quote.name) else {
            merged.insert(quote.name.clone(), quote);
            continue;
        };
        known.ask_count = add(known.ask_count, quote.ask_count);
        known.bid_count = add(known.bid_count, quote.bid_count);
        known.ask_cents = [known.ask_cents, quote.ask_cents]
            .into_iter()
            .flatten()
            .min();
        known.bid_cents = known.bid_cents.max(quote.bid_cents);
    }
    merged.into_values().collect()
}

fn add(left: Option<u32>, right: Option<u32>) -> Option<u32> {
    match (left, right) {
        (Some(left), Some(right)) => Some(left.saturating_add(right)),
        (left, right) => left.or(right),
    }
}

#[cfg(test)]
mod tests {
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
            ("whitemarket", 500, 300, 940, 300, 0, Confidence::Official),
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
    fn duplicates_keep_the_best_prices_and_add_up_the_stock() {
        let quote = |ask, bid, count| MarketQuote {
            name: "A".into(),
            ask_cents: ask,
            ask_count: count,
            bid_cents: bid,
            bid_count: None,
        };
        let merged = merge_cheapest([
            quote(Some(500), None, Some(2)),
            quote(Some(400), Some(300), Some(1)),
            quote(None, Some(350), None),
        ]);
        assert_eq!(merged, vec![quote(Some(400), Some(350), Some(3))]);
    }
}
