mod csfloat;
mod lisskins;
mod lootfarm;
mod marketcsgo;
pub mod skinport;
mod waxpeer;

use std::collections::HashSet;
use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer};
use serde_json::Value;
use skinwatch_core::names::split_phase;
use skinwatch_core::rates::Rates;

use crate::{MarketError, MarketQuote, SharedMarket, merge_cheapest};

pub fn all() -> Vec<SharedMarket> {
    vec![
        Arc::new(skinport::Skinport),
        Arc::new(csfloat::CsFloat::default()),
        Arc::new(waxpeer::Waxpeer),
        Arc::new(marketcsgo::MarketCsgo),
        Arc::new(lisskins::LisSkins),
        Arc::new(lootfarm::LootFarm),
    ]
}

struct Row<T>(Option<T>);

impl<'de, T: DeserializeOwned> Deserialize<'de> for Row<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Ok(Self(T::deserialize(Value::deserialize(deserializer)?).ok()))
    }
}

fn valid<T>(rows: Vec<Row<T>>) -> impl Iterator<Item = T> {
    rows.into_iter().filter_map(|row| row.0)
}

fn ask(rates: &Rates, name: &str, price: f64, currency: &str, count: u32) -> Option<MarketQuote> {
    let cents = rates.to_eur_cents(price, currency).filter(|_| count > 0)?;
    Some(MarketQuote::ask(name, cents, Some(count)))
}

fn with_plain_names(mut quotes: Vec<MarketQuote>) -> Result<Vec<MarketQuote>, MarketError> {
    let known: HashSet<_> = quotes.iter().map(|quote| quote.name.as_str()).collect();
    let plain = merge_cheapest(quotes.iter().filter_map(|quote| {
        let (name, phase) = split_phase(&quote.name);
        let is_new = phase.is_some() && !known.contains(name.as_str());
        (is_new && quote.ask_cents.is_some()).then(|| MarketQuote {
            name,
            bid_cents: None,
            bid_count: None,
            ..quote.clone()
        })
    }));
    quotes.extend(plain);
    if quotes.is_empty() {
        Err(MarketError::Empty)
    } else {
        Ok(quotes)
    }
}

fn slug(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    let words: Vec<_> = lower
        .split(|char: char| !char.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    words.join("-")
}

#[cfg(test)]
mod testing {
    use skinwatch_core::http::Http;
    use skinwatch_core::rates::{RATES_URL, Rates};

    use crate::{FetchContext, Market, MarketQuote};

    pub const REDLINE: &str = "AK-47 | Redline (Field-Tested)";

    pub fn rates() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: [("USD".into(), 1.0695)].into(),
        }
    }

    pub fn no_rates() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: Default::default(),
        }
    }

    pub fn ask_of(quotes: &[MarketQuote], name: &str) -> Option<(i64, u32)> {
        let mut found = quotes.iter().filter(|quote| quote.name == name);
        let quote = found.next()?;
        assert!(found.next().is_none(), "{name} kommt doppelt vor");
        quote.ask_cents.zip(quote.ask_count)
    }

    pub async fn check_live(market: &dyn Market) -> Vec<MarketQuote> {
        let http = Http::default();
        let rates = Rates::fetch(&http, RATES_URL).await.unwrap();
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &[],
        };
        let quotes = market.fetch(&context).await.unwrap().quotes;
        let redline = ask_of(&quotes, REDLINE).unwrap();
        println!(
            "{}: {} Preise, Redline {redline:?}",
            market.info().id,
            quotes.len()
        );
        assert!((500..=20_000).contains(&redline.0));
        quotes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_name_from_the_source_wins_over_the_sum_of_its_phases() {
        let quote = |name: &str, cents, count| MarketQuote::ask(name, cents, Some(count));
        let phased = [
            quote("★ Karambit | Doppler Ruby (Factory New)", 700, 1),
            quote("★ Karambit | Doppler Phase 1 (Factory New)", 300, 2),
        ];
        let plain = "★ Karambit | Doppler (Factory New)";

        let added = with_plain_names(phased.to_vec()).unwrap();
        assert_eq!(testing::ask_of(&added, plain), Some((300, 2)));
        assert_eq!(added.len(), 3);

        let given = with_plain_names([&phased[..], &[quote(plain, 290, 9)]].concat()).unwrap();
        assert_eq!(testing::ask_of(&given, plain), Some((290, 9)));
        assert_eq!(given.len(), 3);
        assert!(matches!(
            with_plain_names(Vec::new()),
            Err(MarketError::Empty)
        ));
    }

    #[test]
    fn notes_fit_into_the_interface() {
        for market in all() {
            let (info, fees) = (market.info(), market.fees());
            assert!(
                info.note.is_none_or(|note| note.chars().count() <= 100),
                "{}",
                info.id
            );
            assert!(
                fees.note.is_none_or(|note| note.chars().count() <= 160),
                "{}",
                info.id
            );
            assert!(fees.source_url.is_some(), "{}", info.id);
        }
    }
}
