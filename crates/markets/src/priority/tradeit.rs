use std::collections::HashMap;
use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::market_hash_name;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};

use crate::{
    Coverage, FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info,
    merge_cheapest, one_by_one, unknown_fees,
};

const STOCK: &str = "https://tradeit.gg/api/v2/inventory/data?gameId=730&offset=0&limit=100";
const MAX_ITEMS: usize = 40;
const PAUSE: Duration = Duration::from_secs(1);
const WEARS: [&str; 5] = [
    " (Factory New)",
    " (Minimal Wear)",
    " (Field-Tested)",
    " (Well-Worn)",
    " (Battle-Scarred)",
];

pub struct Tradeit;

#[async_trait]
impl Market for Tradeit {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            note: Some(
                "Nur Kauf zum Geldpreis. Den Verkaufspreis zeigt die Seite erst nach der Anmeldung."
                    .into(),
            ),
            ..market_info(
                "tradeit",
                "Tradeit.gg",
                "https://tradeit.gg/csgo/store",
                MarketKind::TradeBot,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            payout_bps: 200,
            payout_min_cents: 940,
            balance_reusable: true,
            source_url: Some(
                "https://support.tradeit.gg/en/articles/8264346-how-can-i-withdraw-my-balance"
                    .into(),
            ),
            note: Some(
                "Kleine Zahlungsgebühr beim Kauf, Höhe erst vor dem Bezahlen sichtbar. Abgerechnet wird in US-Dollar."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        let name = market_hash_name(name);
        slug(&name).map_or_else(
            || format!("https://tradeit.gg/csgo/store?search={}", encode(&name)),
            |slug| format!("https://tradeit.gg/csgo/item/{slug}"),
        )
    }

    fn coverage(&self) -> Coverage {
        Coverage::WantedOnly {
            max_items: MAX_ITEMS,
        }
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(15 * 60)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let url = |name: &str| {
            let name = encode(&market_hash_name(name));
            vec![format!("{STOCK}&searchValue={name}")]
        };
        one_by_one(context, MAX_ITEMS, PAUSE, url, |name, answer| {
            parse(&market_hash_name(name), &answer?.body, context.rates)
        })
        .await
    }
}

fn slug(name: &str) -> Option<String> {
    let base = WEARS.iter().find_map(|wear| name.strip_suffix(wear))?;
    let base = base
        .trim_start_matches("★ ")
        .trim_start_matches("StatTrak™ ")
        .trim_start_matches("Souvenir ")
        .to_lowercase();
    let is_plain = |char: char| char.is_ascii_alphanumeric() || " -|".contains(char);
    base.chars().all(is_plain).then(|| {
        let words: Vec<_> = base
            .split([' ', '|'])
            .filter(|word| !word.is_empty())
            .collect();
        words.join("-")
    })
}

#[derive(Deserialize)]
struct Answer {
    items: Vec<Value>,
    counts: HashMap<String, Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    name: String,
    group_id: u64,
    store_price: f64,
}

fn parse(searched: &str, body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let answer: Answer = parse_json(body)?;
    let quotes = answer
        .items
        .into_iter()
        .filter_map(|row| Row::deserialize(row).ok())
        .filter(|row| market_hash_name(&row.name) == searched)
        .filter_map(|row| {
            let stock = answer.counts.get(&row.group_id.to_string())?.as_u64()?;
            let stock = u32::try_from(stock).ok().filter(|stock| *stock > 0)?;
            let cents = rates.to_eur_cents(row.store_price / 100.0, "USD")?;
            Some(MarketQuote::ask(row.name, cents, Some(stock)))
        })
        .flat_map(|quote| {
            let plain = (quote.name != searched).then(|| MarketQuote {
                name: searched.into(),
                ..quote.clone()
            });
            [Some(quote), plain].into_iter().flatten()
        });
    Ok(merge_cheapest(quotes))
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::HttpError;

    use super::super::testing::{REDLINE, find, live, rates};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/tradeit.json");

    #[test]
    fn takes_the_money_price_and_never_the_trade_value() {
        let quotes = parse(REDLINE, FIXTURE, &rates()).unwrap();
        assert_eq!(quotes, [MarketQuote::ask(REDLINE, 2072, Some(34))]);
        let quotes = parse("Fracture Case", FIXTURE, &rates()).unwrap();
        assert_eq!(quotes, [MarketQuote::ask("Fracture Case", 29, Some(41))]);
    }

    #[test]
    fn every_phase_has_a_price_and_the_plain_name_takes_the_cheapest() {
        let doppler = "★ Karambit | Doppler (Factory New)";
        let quotes = parse(doppler, FIXTURE, &rates()).unwrap();
        assert_eq!(quotes.len(), 6);
        for (name, cents, count) in [
            ("★ Karambit | Doppler Ruby (Factory New)", 569_710, 1),
            ("★ Karambit | Doppler Phase 3 (Factory New)", 87_682, 8),
            (doppler, 87_682, 8),
        ] {
            assert_eq!(
                *find(&quotes, name),
                MarketQuote::ask(name, cents, Some(count))
            );
        }
    }

    #[test]
    fn sold_out_and_broken_rows_are_skipped_and_broken_documents_are_errors() {
        for name in [
            "★ Nomad Knife | Rust Coat (Battle-Scarred)",
            "Broken Row",
            "AK-47 | Redline",
        ] {
            assert_eq!(parse(name, FIXTURE, &rates()).unwrap(), [], "{name}");
        }
        assert!(matches!(
            parse(REDLINE, b"[]", &rates()),
            Err(MarketError::Http(HttpError::Decode(_)))
        ));
        let no_rates = Rates {
            date: String::new(),
            per_eur: Default::default(),
        };
        assert!(matches!(
            parse(REDLINE, FIXTURE, &no_rates),
            Err(MarketError::MissingRate("USD"))
        ));
    }

    #[test]
    fn links_open_the_item_page_or_the_search() {
        for (name, link) in [
            (
                "★ StatTrak™ M9 Bayonet | Doppler Ruby (Factory New)",
                "item/m9-bayonet-doppler",
            ),
            (
                "StatTrak™ AK-47 | Redline (Well-Worn)",
                "item/ak-47-redline",
            ),
            ("Fracture Case", "store?search=Fracture%20Case"),
            (
                "AWP | Queen's Gambit (Minimal Wear)",
                "store?search=AWP%20%7C%20Queen%27s%20Gambit%20%28Minimal%20Wear%29",
            ),
        ] {
            assert_eq!(
                Tradeit.item_url(name),
                format!("https://tradeit.gg/csgo/{link}")
            );
        }
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_tradeit() {
        let wanted = [
            REDLINE,
            "StatTrak™ AK-47 | Redline (Field-Tested)",
            "★ Karambit | Doppler Phase 2 (Factory New)",
        ];
        live(Tradeit, &wanted).await;
    }
}
