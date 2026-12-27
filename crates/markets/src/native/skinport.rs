use std::collections::HashMap;

use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::{PHASES, split_phase, with_phase};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind, SalesWindow, SellTier,
};

use super::{Row, ask, slug, valid, with_plain_names};
use crate::{FetchContext, Fetched, Market, MarketError, MarketQuote, market_info, unknown_fees};

const ITEMS_URL: &str = "https://api.skinport.com/v1/items?app_id=730&currency=EUR";
const SALES_URL: &str = "https://api.skinport.com/v1/sales/history?app_id=730&currency=EUR";

pub struct Skinport;

#[derive(Deserialize)]
struct Item {
    market_hash_name: String,
    version: Option<String>,
    currency: String,
    min_price: Option<f64>,
    quantity: u32,
}

#[derive(Deserialize)]
struct Sales {
    market_hash_name: String,
    version: Option<String>,
    currency: String,
    last_24_hours: Window,
    last_7_days: Window,
    last_30_days: Window,
    last_90_days: Window,
}

#[derive(Deserialize)]
struct Window {
    min: Option<f64>,
    max: Option<f64>,
    median: Option<f64>,
    volume: u32,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    let quotes = valid(parse_json::<Vec<Row<Item>>>(body)?)
        .filter_map(|item| {
            let name = with_phase(&item.market_hash_name, item.version.as_deref());
            ask(rates, &name, item.min_price?, &item.currency, item.quantity)
        })
        .collect();
    with_plain_names(quotes)
}

fn parse_sales(
    body: &[u8],
    rates: &Rates,
) -> Result<HashMap<String, Vec<SalesWindow>>, MarketError> {
    let sales: HashMap<_, _> = valid(parse_json::<Vec<Row<Sales>>>(body)?)
        .filter(|sales| {
            sales
                .version
                .as_deref()
                .is_none_or(|version| PHASES.contains(&version))
        })
        .map(|sales| {
            let name = with_phase(&sales.market_hash_name, sales.version.as_deref());
            (name, windows(sales, rates))
        })
        .filter(|(_, windows)| !windows.is_empty())
        .collect();
    if sales.is_empty() {
        Err(MarketError::Empty)
    } else {
        Ok(sales)
    }
}

fn windows(sales: Sales, rates: &Rates) -> Vec<SalesWindow> {
    let cents = |price: Option<f64>| rates.to_eur_cents(price?, &sales.currency);
    [
        (1, sales.last_24_hours),
        (7, sales.last_7_days),
        (30, sales.last_30_days),
        (90, sales.last_90_days),
    ]
    .into_iter()
    .filter(|(_, window)| window.volume > 0)
    .map(|(days, window)| SalesWindow {
        days,
        median_cents: cents(window.median),
        min_cents: cents(window.min),
        max_cents: cents(window.max),
        volume: window.volume,
    })
    .collect()
}

pub async fn fetch_sales(
    context: &FetchContext<'_>,
) -> Result<HashMap<String, Vec<SalesWindow>>, MarketError> {
    parse_sales(&context.http.get(SALES_URL, &[]).await?.body, context.rates)
}

#[async_trait]
impl Market for Skinport {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            note: Some("Mindestbestellwert 5 €".into()),
            ..market_info(
                "skinport",
                "Skinport",
                "https://skinport.com",
                MarketKind::PeerToPeer,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 800,
            sell_tiers: vec![SellTier { from_cents: 100_000, bps: 600 }],
            payout_min_cents: 1_000,
            purchase_min_cents: 500,
            confidence: Confidence::Official,
            source_url: Some("https://skinport.com/blog/reduced-fee-high-tier-items".into()),
            note: Some(
                "Kauf ab 5 €. Erlös geht nur aufs Bankkonto (ab 10 €), nicht als Guthaben. Ab 1.000 € Verkaufspreis 6 % statt 8 %. Große Auszahlungen nur mit Ausweis."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        let (plain, phase) = split_phase(name);
        let version = phase
            .map(|phase| format!("+{}", slug(phase)))
            .unwrap_or_default();
        format!("https://skinport.com/item/{}{version}", slug(&plain))
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let response = context.http.get(ITEMS_URL, &[]).await?;
        parse(&response.body, context.rates).map(Fetched::from)
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::Http;
    use skinwatch_core::rates::RATES_URL;

    use super::super::testing::{REDLINE, ask_of, check_live, no_rates};
    use super::*;

    const ITEMS: &[u8] = include_bytes!("../../fixtures/skinport.json");
    const SALES: &[u8] = include_bytes!("../../fixtures/skinport_sales.json");

    #[test]
    fn reads_prices_phases_and_stock() {
        let quotes = parse(ITEMS, &no_rates()).unwrap();
        assert_eq!(ask_of(&quotes, REDLINE), Some((2332, 403)));
        assert_eq!(
            ask_of(&quotes, "StatTrak™ AK-47 | Redline (Field-Tested)"),
            Some((5339, 77))
        );
        assert_eq!(
            ask_of(&quotes, "P250 | Sand Dune (Battle-Scarred)"),
            Some((2, 193))
        );
        assert_eq!(
            ask_of(&quotes, "★ Karambit | Doppler Phase 2 (Factory New)"),
            Some((151_128, 14))
        );
        assert_eq!(
            ask_of(&quotes, "★ Karambit | Doppler (Factory New)"),
            Some((102_500, 9))
        );
        assert_eq!(
            ask_of(&quotes, "★ Karambit | Doppler Black Pearl (Factory New)"),
            None
        );
        assert_eq!(quotes.len(), 15);
    }

    #[test]
    fn broken_documents_are_errors() {
        assert!(matches!(parse(b"[]", &no_rates()), Err(MarketError::Empty)));
        assert!(matches!(
            parse(br#"{"errors":[]}"#, &no_rates()),
            Err(MarketError::Http(_))
        ));
        assert!(matches!(
            parse_sales(b"[]", &no_rates()),
            Err(MarketError::Empty)
        ));
    }

    #[test]
    fn sales_belong_to_the_exact_item_and_phase() {
        let sales = parse_sales(SALES, &no_rates()).unwrap();
        let window = |days, median, min, max, volume| SalesWindow {
            days,
            median_cents: Some(median),
            min_cents: Some(min),
            max_cents: Some(max),
            volume,
        };
        let days = |name: &str| {
            sales[name]
                .iter()
                .map(|window| window.days)
                .collect::<Vec<_>>()
        };

        assert_eq!(days(REDLINE), [1, 7, 30, 90]);
        assert_eq!(sales[REDLINE][0], window(1, 2465, 1900, 6754, 10));
        assert_eq!(sales[REDLINE][2], window(30, 2131, 1607, 31_629, 283));

        assert_eq!(days("★ Karambit | Doppler Ruby (Factory New)"), [30, 90]);
        let phase = &sales["★ Karambit | Doppler Phase 4 (Factory New)"];
        assert!(phase.contains(&window(30, 94_879, 78_169, 117_002, 37)));
        assert!(!sales.contains_key("★ Karambit | Doppler (Factory New)"));

        assert!(
            sales["AK-47 | Case Hardened (Factory New)"]
                .contains(&window(30, 34_999, 23_955, 43_900, 17))
        );
        assert!(sales.keys().all(|name| !name.contains("Tier")));
        assert!(!sales.contains_key("Sticker Slab | Snax (Foil) | Cologne 2015"));
    }

    #[test]
    fn links_equal_the_item_pages_of_the_source() {
        let items: Vec<serde_json::Value> = serde_json::from_slice(ITEMS).unwrap();
        let mut checked = 0;
        for item in items {
            let (Some(name), Some(page)) = (
                item["market_hash_name"].as_str(),
                item["item_page"].as_str(),
            ) else {
                continue;
            };
            assert_eq!(
                Skinport.item_url(&with_phase(name, item["version"].as_str())),
                page
            );
            checked += 1;
        }
        assert_eq!(checked, 18);
        assert_eq!(
            Skinport.item_url("Negev | Mjölnir (Factory New)"),
            "https://skinport.com/item/negev-mj-lnir-factory-new"
        );
    }

    #[tokio::test]
    #[ignore = "echtes Netz"]
    async fn live_skinport() {
        let quotes = check_live(&Skinport).await;
        assert!(ask_of(&quotes, "★ Karambit | Doppler Phase 1 (Factory New)").is_some());
    }

    #[tokio::test]
    #[ignore = "echtes Netz"]
    async fn live_skinport_sales() {
        let http = Http::default();
        let rates = Rates::fetch(&http, RATES_URL).await.unwrap();
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &[],
        };
        let sales = fetch_sales(&context).await.unwrap();
        println!("{} Gegenstände, Redline {:?}", sales.len(), sales[REDLINE]);
        let month = sales[REDLINE]
            .iter()
            .find(|window| window.days == 30)
            .unwrap();
        assert!((500..=20_000).contains(&month.median_cents.unwrap()));
        assert!(sales.contains_key("★ Karambit | Doppler Phase 1 (Factory New)"));
    }
}
