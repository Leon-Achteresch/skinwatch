use std::time::Duration;

use async_trait::async_trait;
use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};

use crate::shared::csgotrader::{FILES, MAX_AGE, load};
use crate::{FetchContext, Fetched, Market, MarketError, market_info, unknown_fees};

const HOMEPAGE: &str = "https://cs.money/";

pub struct CsMoneyTrade;

#[async_trait]
impl Market for CsMoneyTrade {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: false,
            trade_value: true,
            note: Some("Tauschwert, kein Geldpreis. Über CSGO Trader, bis 24 h alt.".into()),
            ..market_info(
                "csmoneytrade",
                "CS.Money Tausch",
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
                "Wie viel CS.Money deine Skins beim Tausch anrechnet, ist nicht bekannt.".into(),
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

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        load(
            context.http,
            context.rates,
            &format!("{FILES}/csmoney.json"),
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{REDLINE, find, live, rates};
    use super::*;
    use crate::MarketQuote;
    use crate::shared::csgotrader::parse;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/csmoneytrade.json");

    #[test]
    fn reads_trade_values_with_phases_and_without_bids() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        for (name, cents) in [
            (REDLINE, 2093),
            ("Fracture Case", 29),
            ("★ Karambit | Doppler (Factory New)", 104_816),
            ("★ Karambit | Doppler Phase 3 (Factory New)", 104_816),
            ("★ Karambit | Doppler Ruby (Factory New)", 659_750),
            ("Glock-18 | Gamma Doppler Emerald (Factory New)", 41_254),
        ] {
            assert_eq!(*find(&quotes, name), MarketQuote::ask(name, cents, None));
        }
        for name in [
            "Desert Eagle | Emerald Jörmungandr (Well-Worn)",
            "★ StatTrak™ Karambit | Doppler Sapphire (Factory New)",
            "Broken Row",
            "Negative Row",
        ] {
            assert!(quotes.iter().all(|quote| quote.name != name), "{name}");
        }
    }

    #[test]
    fn it_is_marked_as_a_trade_value_without_cash() {
        let info = CsMoneyTrade.info();
        assert!(info.trade_value && !info.can_sell && !CsMoneyTrade.fees().payout_possible);
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_csmoneytrade() {
        live(
            CsMoneyTrade,
            &[REDLINE, "★ Karambit | Doppler (Factory New)"],
        )
        .await;
    }
}
