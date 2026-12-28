use std::collections::HashMap;
use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::market_hash_name;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, market_info, merge_cheapest,
    unknown_fees,
};

const PRICES: &str = "https://cdn.cs.trade:2096/api/prices_CSGO";
const HOMEPAGE: &str = "https://cs.trade/";

pub struct CsTrade;

#[async_trait]
impl Market for CsTrade {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            usable_in_germany: None,
            note: Some("Nur Kauf aus dem Bot-Lager zum Geldpreis. Verkauf bringt nur Guthaben, keine Auszahlung.".into()),
            ..market_info("cstrade", "CS.Trade", HOMEPAGE, MarketKind::TradeBot, MarketAccess::Public)
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            payout_possible: false,
            note: Some("Mögliche Zahlungsgebühren beim Kauf sind nicht bekannt.".into()),
            ..unknown_fees()
        }
    }

    fn item_url(&self, _name: &str) -> String {
        HOMEPAGE.into()
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(15 * 60)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let response = context.http.get(PRICES, &[]).await?;
        parse(&response.body, context.rates).map(Fetched::from)
    }
}

pub struct CsTradeSwap;

#[async_trait]
impl Market for CsTradeSwap {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            usable_in_germany: None,
            trade_value: true,
            note: Some("Tauschwerte, keine Geldpreise. Keine Auszahlung.".into()),
            ..market_info(
                "cstradeswap",
                "CS.Trade Tausch",
                HOMEPAGE,
                MarketKind::TradeBot,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 800,
            balance_reusable: true,
            payout_possible: false,
            confidence: Confidence::ThirdParty,
            source_url: Some("https://csdb.gg/trading-site/cs-trade/".into()),
            note: Some(
                "Deine Skins zählen 8 % weniger, mit Trader PRO 5 %. Skins ohne Handelssperre kosten bis 3 % mehr."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, _name: &str) -> String {
        HOMEPAGE.into()
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(60 * 60)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let response = context.http.get(PRICES, &[]).await?;
        parse_swap(&response.body, context.rates).map(Fetched::from)
    }
}

#[derive(Deserialize)]
struct Row {
    price: Option<f64>,
    can_take: Option<u32>,
    available_lowest_price: Option<f64>,
    available_lowest_store_price: Option<f64>,
    available_stock: u32,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    quotes(body, rates, |name, row| {
        let cents = rates.to_eur_cents(row.available_lowest_store_price?, "USD")?;
        (row.available_stock > 0).then(|| MarketQuote::ask(name, cents, Some(row.available_stock)))
    })
}

fn parse_swap(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    quotes(body, rates, |name, row| {
        let cents = |usd: Option<f64>| rates.to_eur_cents(usd?, "USD");
        let ask_cents = cents(row.available_lowest_price).filter(|_| row.available_stock > 0);
        let bid_count = row.can_take.filter(|count| *count > 0);
        let bid_cents = cents(row.price).filter(|_| bid_count.is_some());
        (ask_cents.is_some() || bid_cents.is_some()).then(|| MarketQuote {
            name,
            ask_cents,
            ask_count: ask_cents.map(|_| row.available_stock),
            bid_cents,
            bid_count: bid_cents.and(bid_count),
        })
    })
}

fn quotes(
    body: &[u8],
    rates: &Rates,
    read: impl Fn(String, Row) -> Option<MarketQuote>,
) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let rows: HashMap<String, Value> = parse_json(body)?;
    let quotes = merge_cheapest(rows.into_iter().flat_map(|(name, row)| {
        let quote = Row::deserialize(row).ok().and_then(|row| read(name, row));
        let plain = quote.as_ref().and_then(|quote| {
            let name = market_hash_name(&quote.name);
            (name != quote.name && quote.ask_cents.is_some()).then(|| MarketQuote {
                name,
                bid_cents: None,
                bid_count: None,
                ..quote.clone()
            })
        });
        [quote, plain].into_iter().flatten()
    }));
    if quotes.is_empty() {
        Err(MarketError::Empty)
    } else {
        Ok(quotes)
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::{Http, HttpError};

    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/cstrade.json");

    fn rates() -> Rates {
        Rates {
            date: "2026-12-24".into(),
            per_eur: [("USD".into(), 1.0695)].into(),
        }
    }

    fn ask(quotes: &[MarketQuote], name: &str) -> Option<(i64, u32)> {
        quotes
            .iter()
            .find(|quote| quote.name == name)
            .and_then(|quote| Some((quote.ask_cents?, quote.ask_count?)))
    }

    #[test]
    fn takes_the_money_price_of_the_cheapest_copy_in_stock() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(ask(&quotes, "Fracture Case"), Some((35, 71)));
        assert_eq!(
            ask(&quotes, "StatTrak™ AK-47 | Vulcan (Factory New)"),
            Some((115_115, 2))
        );
        assert!(quotes.iter().all(|quote| quote.bid_cents.is_none()));
    }

    #[test]
    fn phases_also_count_for_the_plain_name() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(
            ask(&quotes, "★ Karambit | Doppler Phase 1 (Factory New)"),
            Some((127_308, 1))
        );
        assert_eq!(
            ask(&quotes, "★ Karambit | Doppler (Factory New)"),
            Some((127_308, 1))
        );
        assert_eq!(
            ask(
                &quotes,
                "★ StatTrak™ Karambit | Gamma Doppler (Factory New)"
            ),
            Some((649_128, 1))
        );
        let two = r#"{"★ Bayonet | Doppler Ruby (Factory New)":{"available_lowest_store_price":300,"available_stock":1},
            "★ Bayonet | Doppler Phase 1 (Factory New)":{"available_lowest_store_price":100,"available_stock":2}}"#;
        assert_eq!(
            ask(
                &parse(two.as_bytes(), &rates()).unwrap(),
                "★ Bayonet | Doppler (Factory New)"
            ),
            Some((9350, 2))
        );
    }

    #[test]
    fn a_swap_knows_what_the_site_takes_and_asks() {
        let rows = r#"{"AK-47 | Redline (Field-Tested)":{"price":37.72,"store_price":26.95,"can_take":15,"available_lowest_price":null,"available_lowest_store_price":null,"available_stock":0},
            "Fracture Case":{"price":0.5,"store_price":0.36,"can_take":0,"available_lowest_price":0.51,"available_lowest_store_price":0.37,"available_stock":71},
            "★ Bayonet | Doppler Ruby (Factory New)":{"price":300,"can_take":1,"available_lowest_price":310,"available_lowest_store_price":290,"available_stock":1},
            "Name Tag":{"price":9,"can_take":0,"available_lowest_price":null,"available_lowest_store_price":null,"available_stock":0}}"#;
        let quotes = parse_swap(rows.as_bytes(), &rates()).unwrap();
        let taken = |name: &str| {
            let quote = quotes.iter().find(|quote| quote.name == name)?;
            quote.bid_cents.zip(quote.bid_count)
        };
        assert_eq!(quotes.len(), 4);
        assert_eq!(taken("AK-47 | Redline (Field-Tested)"), Some((3_527, 15)));
        assert_eq!(ask(&quotes, "AK-47 | Redline (Field-Tested)"), None);
        assert_eq!(taken("Fracture Case"), None);
        assert_eq!(ask(&quotes, "Fracture Case"), Some((48, 71)));
        assert_eq!(
            taken("★ Bayonet | Doppler Ruby (Factory New)"),
            Some((28_050, 1))
        );
        assert_eq!(taken("★ Bayonet | Doppler (Factory New)"), None);
        assert_eq!(
            ask(&quotes, "★ Bayonet | Doppler (Factory New)"),
            Some((28_986, 1))
        );
        let info = CsTradeSwap.info();
        assert!(info.trade_value && !info.can_sell && !CsTradeSwap.fees().payout_possible);
    }

    #[test]
    fn sold_out_unpriced_and_broken_rows_are_skipped() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        for name in [
            "AK-47 | Redline (Field-Tested)",
            "★ Karambit | Doppler Ruby (Factory New)",
            "Name Tag",
            "Broken Row",
        ] {
            assert_eq!(ask(&quotes, name), None, "{name}");
        }
        assert!(matches!(parse(b"{}", &rates()), Err(MarketError::Empty)));
        assert!(matches!(
            parse(b"[]", &rates()),
            Err(MarketError::Http(HttpError::Decode(_)))
        ));
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_cstrade() {
        let http = Http::default();
        let rates = Rates::fetch(&http, skinwatch_core::rates::RATES_URL)
            .await
            .unwrap();
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &[],
        };
        let quotes = CsTrade.fetch(&context).await.unwrap().quotes;
        let redline = ask(&quotes, "AK-47 | Redline (Field-Tested)");
        let case = ask(&quotes, "Fracture Case");
        println!(
            "cstrade: {} Preise, Redline {redline:?}, Fracture Case {case:?}",
            quotes.len()
        );
        assert!(quotes.len() > 1000);
        assert!(redline.is_none_or(|(cents, _)| (500..20_000).contains(&cents)));
        assert!(case.is_none_or(|(cents, _)| (10..200).contains(&cents)));
    }
}
