use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::market_hash_name;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::{Row, valid, with_plain_names};
use crate::{
    FetchContext, Fetched, Market, MarketError, MarketQuote, encode, market_info, unknown_fees,
};

const PRICES_URL: &str = "https://loot.farm/fullprice.json";

pub struct LootFarm;

#[derive(Deserialize)]
struct Item {
    name: String,
    price: f64,
    have: u32,
    max: u32,
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let quotes = valid(parse_json::<Vec<Row<Item>>>(body)?)
        .filter_map(|item| {
            let cents = rates.to_eur_cents(item.price / 100.0, "USD")?;
            let wanted = item.max.saturating_sub(item.have);
            (item.have > 0 || wanted > 0).then(|| MarketQuote {
                name: item.name,
                ask_cents: (item.have > 0).then_some(cents),
                ask_count: (item.have > 0).then_some(item.have),
                bid_cents: (wanted > 0).then_some(cents),
                bid_count: (wanted > 0).then_some(wanted),
            })
        })
        .collect();
    with_plain_names(quotes)
}

#[async_trait]
impl Market for LootFarm {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            usable_in_germany: None,
            trade_value: true,
            note: Some("Preise sind Tauschwerte, keine Geldpreise. Keine Auszahlung.".into()),
            ..market_info(
                "lootfarm",
                "LOOT.Farm",
                "https://loot.farm/",
                MarketKind::TradeBot,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 500,
            balance_reusable: true,
            payout_possible: false,
            confidence: Confidence::Official,
            source_url: Some("https://loot.farm/en/pricelist.html".into()),
            note: Some(
                "Deine Skins zählen je nach Abo 3 bis 5 % weniger. Skins ohne Handelssperre kosten 3 % mehr."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "https://loot.farm/#skin=730_{}",
            encode(&market_hash_name(name))
        )
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(15 * 60)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let response = context.http.get(PRICES_URL, &[]).await?;
        parse(&response.body, context.rates).map(Fetched::from)
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::Http;
    use skinwatch_core::rates::RATES_URL;

    use super::super::testing::{REDLINE, ask_of, no_rates, rates};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/lootfarm.json");
    const ASIIMOV: &str = "AWP | Asiimov (Field-Tested)";

    #[test]
    fn reads_dollar_cents_of_skins_in_stock_and_the_plain_name_of_a_phase() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        for (name, cents, count) in [
            (REDLINE, 3510, 1),
            ("Fracture Case", 48, 37),
            (
                "★ Bowie Knife | Gamma Doppler Phase 4 (Factory New)",
                17_025,
                1,
            ),
            ("★ Bowie Knife | Gamma Doppler (Factory New)", 17_025, 1),
        ] {
            assert_eq!(ask_of(&quotes, name), Some((cents, count)), "{name}");
        }
        assert_eq!(ask_of(&quotes, ASIIMOV), None);
        assert!(matches!(
            parse(FIXTURE, &no_rates()),
            Err(MarketError::MissingRate("USD"))
        ));
        assert!(matches!(parse(b"[]", &rates()), Err(MarketError::Empty)));
    }

    #[test]
    fn knows_how_many_more_copies_it_takes() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        let taken = |name: &str| {
            let quote = quotes.iter().find(|quote| quote.name == name).unwrap();
            quote.bid_cents.zip(quote.bid_count)
        };
        assert_eq!(taken(REDLINE), Some((3_510, 4)));
        assert_eq!(taken(ASIIMOV), Some((14_015, 10)));
        assert_eq!(taken("★ Bowie Knife | Gamma Doppler (Factory New)"), None);
        let full = br#"[{"name":"Name Tag","price":100,"have":5,"max":5},{"name":"Case","price":100,"have":0,"max":0}]"#;
        let quotes = parse(full, &rates()).unwrap();
        assert_eq!((quotes.len(), quotes[0].bid_cents), (1, None));
    }

    #[test]
    fn it_is_marked_as_a_trade_value_without_cash() {
        let info = LootFarm.info();
        assert!(info.trade_value && !info.can_sell && !LootFarm.fees().payout_possible);
    }

    #[tokio::test]
    #[ignore = "echtes Netz"]
    async fn live_lootfarm() {
        let http = Http::default();
        let rates = Rates::fetch(&http, RATES_URL).await.unwrap();
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &[],
        };
        let quotes = LootFarm.fetch(&context).await.unwrap().quotes;
        println!(
            "lootfarm: {} Preise, Redline {:?}, Fracture Case {:?}",
            quotes.len(),
            ask_of(&quotes, REDLINE),
            ask_of(&quotes, "Fracture Case")
        );
        assert!(quotes.len() > 300);
    }
}
