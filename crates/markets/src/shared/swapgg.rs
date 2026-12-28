use std::time::Duration;

use async_trait::async_trait;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};

use super::csgotrader::{FILES, MAX_AGE, load};
use crate::{FetchContext, Fetched, Market, MarketError, market_info, unknown_fees};

const HOMEPAGE: &str = "https://swap.gg/";

pub struct SwapGg;

#[async_trait]
impl Market for SwapGg {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            trade_value: true,
            note: Some(
                "Tauschwert, kein Geldpreis. Über CSGO Trader, bis 24 h alt, viele Skins fehlen."
                    .into(),
            ),
            ..market_info(
                "swapgg",
                "Swap.gg",
                HOMEPAGE,
                MarketKind::TradeBot,
                MarketAccess::Aggregated,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            balance_reusable: true,
            payout_possible: false,
            note: Some(
                "Geld per SEPA gibt es nur beim Sofortverkauf, dessen Preis ist nicht bekannt."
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

    fn source_delay(&self) -> Duration {
        MAX_AGE
    }

    fn merges_phases(&self) -> bool {
        true
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(context.http, context.rates, &format!("{FILES}/swapgg.json")).await
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::Http;
    use skinwatch_core::rates::{RATES_URL, Rates};

    use super::super::csgotrader::parse;
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/swapgg.json");

    #[test]
    fn reads_plain_numbers_and_skips_skins_without_a_price() {
        let rates = Rates {
            date: "2026-12-24".into(),
            per_eur: [("USD".into(), 1.25)].into(),
        };
        let quotes = parse(FIXTURE, &rates).unwrap();
        let ask = |name: &str| {
            let mut found = quotes.iter().filter(|quote| quote.name == name);
            found.next().and_then(|quote| quote.ask_cents)
        };
        assert_eq!(quotes.len(), 4);
        assert_eq!(ask("Fracture Case"), Some(38));
        assert_eq!(ask("AK-47 | Redline (Battle-Scarred)"), Some(2127));
        assert_eq!(ask("AK-47 | Redline (Field-Tested)"), None);
    }

    #[test]
    fn it_is_marked_as_a_trade_value_without_cash() {
        let info = SwapGg.info();
        assert!(info.trade_value && !info.can_sell && !SwapGg.fees().payout_possible);
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_swapgg() {
        let http = Http::default();
        let rates = Rates::fetch(&http, RATES_URL).await.unwrap();
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &[],
        };
        let quotes = SwapGg.fetch(&context).await.unwrap().quotes;
        println!("swapgg: {} Preise", quotes.len());
        for quote in quotes
            .iter()
            .filter(|quote| quote.name.starts_with("AK-47 | Redline"))
        {
            println!("{quote:?}");
        }
        let case = quotes.iter().find(|quote| quote.name == "Fracture Case");
        assert!(quotes.len() > 5_000);
        assert!((10..200).contains(&case.unwrap().ask_cents.unwrap()));
    }
}
