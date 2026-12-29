use std::collections::HashMap;
use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use skinwatch_core::http::{Http, HttpError, parse_json};
use skinwatch_core::names::market_hash_name;
use skinwatch_core::now_ms;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    Cents, Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind, SellTier,
};

use crate::{
    Coverage, FetchContext, Fetched, Market, MarketError, MarketQuote, Trigger, encode,
    market_info, one_by_one, unknown_fees,
};

const SITE: &str = "https://steamcommunity.com";
const MAX_ITEMS: usize = 25;
const PAUSE: Duration = Duration::from_secs(3);
const HOUR_MS: i64 = 60 * 60 * 1000;
const OLDEST_HOURS: i64 = 72;
pub const AVERAGES_URL: &str = "https://prices.csgotrader.app/latest/steam.json";

pub type Averages = HashMap<String, Average>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Average {
    pub cents: Cents,
    pub trend_bps: Option<i32>,
}

pub struct Steam;

#[async_trait]
impl Market for Steam {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            note: Some(
                "Erlös bleibt im Steam-Guthaben. Preise nur, wenn du aktualisierst oder einen Skin öffnest."
                    .into(),
            ),
            ..market_info(
                "steam",
                "Steam Community Market",
                "https://steamcommunity.com/market/search?appid=730",
                MarketKind::Steam,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        let tier = |from_cents, bps| SellTier { from_cents, bps };
        FeeProfile {
            sell_bps: 1305,
            sell_tiers: vec![tier(1, 3334), tier(8, 1305)],
            balance_reusable: true,
            payout_possible: false,
            confidence: Confidence::Official,
            source_url: Some(
                "https://help.steampowered.com/en/faqs/view/61F0-72B7-9A18-C70B".into(),
            ),
            note: Some(
                "Verkäufer erhält den Käuferpreis geteilt durch 1,15. Steam nimmt mindestens 2 Cent."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        format!(
            "{SITE}/market/listings/730/{}",
            encode(&market_hash_name(name))
        )
    }

    fn coverage(&self) -> Coverage {
        Coverage::WantedOnly {
            max_items: MAX_ITEMS,
        }
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(10 * 60)
    }

    fn trigger(&self) -> Trigger {
        Trigger::UserOnly
    }

    fn merges_phases(&self) -> bool {
        true
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
        let url = |name: &str| vec![order_book(&market_hash_name(name))];
        one_by_one(context, MAX_ITEMS, PAUSE, url, |name, answer| {
            parse(&market_hash_name(name), &answer?.body, context.rates)
        })
        .await
    }
}

fn order_book(name: &str) -> String {
    let item = serde_json::json!([730, name]).to_string();
    format!("{SITE}/market/orderbook?q=Load&qp={}", encode(&item))
}

#[derive(Deserialize)]
struct Answer {
    data: Reply,
}

#[derive(Deserialize)]
struct Reply {
    data: Option<Book>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Book {
    e_currency: u32,
    amt_min_sell_order: Option<f64>,
    c_sell_orders: Option<u32>,
    amt_max_buy_order: Option<f64>,
    c_buy_orders: Option<u32>,
}

fn parse(name: &str, body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    let Some(book) = parse_json::<Answer>(body)?.data.data else {
        return Ok(Vec::new());
    };
    let currency = match book.e_currency {
        1 => "USD",
        3 => "EUR",
        _ => return Ok(Vec::new()),
    };
    rates
        .rate(currency)
        .ok_or(MarketError::MissingRate(currency))?;
    let price = |amount: Option<f64>, count: Option<u32>| {
        amount
            .filter(|_| count != Some(0))
            .and_then(|amount| rates.to_eur_cents(amount / 100.0, currency))
    };
    let ask = price(book.amt_min_sell_order, book.c_sell_orders);
    let bid = price(book.amt_max_buy_order, book.c_buy_orders);
    let quote = ask.or(bid).map(|_| MarketQuote {
        name: name.into(),
        ask_cents: ask,
        ask_count: ask.and(book.c_sell_orders),
        bid_cents: bid,
        bid_count: bid.and(book.c_buy_orders),
    });
    Ok(quote.into_iter().collect())
}

#[derive(Deserialize)]
struct Averaged {
    last_24h: Option<f64>,
    last_7d: Option<f64>,
    last_30d: Option<f64>,
    last_90d: Option<f64>,
}

pub async fn fetch_averages(
    http: &Http,
    rates: &Rates,
    url: &str,
) -> Result<Averages, MarketError> {
    let response = http.get(url, &[]).await?;
    let modified = response
        .last_modified
        .ok_or_else(|| HttpError::Decode("Datum der Preisdatei fehlt".into()))?;
    if now_ms() - modified.timestamp_millis() > OLDEST_HOURS * HOUR_MS {
        return Err(MarketError::Outdated(OLDEST_HOURS));
    }
    parse_averages(&response.body, rates)
}

fn parse_averages(body: &[u8], rates: &Rates) -> Result<Averages, MarketError> {
    rates.rate("USD").ok_or(MarketError::MissingRate("USD"))?;
    let rows: HashMap<String, Option<Averaged>> = parse_json(body)?;
    let cents = |price: Option<f64>| rates.to_eur_cents(price?, "USD");
    let known = rows.into_iter().filter_map(|(name, row)| {
        let row = row?;
        let (day, week, month) = (cents(row.last_24h), cents(row.last_7d), cents(row.last_30d));
        let quarter = cents(row.last_90d);
        let mut recent: Vec<Cents> = [day, week, month].into_iter().flatten().collect();
        recent.sort_unstable();
        let middle = recent.get(recent.len().saturating_sub(1) / 2).copied();
        let trend = week
            .zip(quarter)
            .and_then(|(now, before)| i32::try_from((now - before) * 10_000 / before.max(1)).ok());
        let average = Average {
            cents: middle.or(quarter)?,
            trend_bps: trend,
        };
        Some((name, average))
    });
    let known: Averages = known.collect();
    if known.is_empty() {
        return Err(MarketError::Empty);
    }
    Ok(known)
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::super::testing::{REDLINE, live, rates};
    use super::*;

    const FIXTURE: &str = include_str!("../../fixtures/steam.json");
    const DOPPLER: &str = "★ Karambit | Doppler (Factory New)";

    fn answer(name: &str) -> Value {
        let answers: HashMap<String, Value> = serde_json::from_str(FIXTURE).unwrap();
        answers[name].clone()
    }

    fn read(name: &str, answer: &Value) -> Vec<MarketQuote> {
        parse(name, answer.to_string().as_bytes(), &rates()).unwrap()
    }

    fn quote(name: &str, ask: Cents, asks: u32, bid: Cents, bids: u32) -> MarketQuote {
        MarketQuote {
            bid_cents: Some(bid),
            bid_count: Some(bids),
            ..MarketQuote::ask(name, ask, Some(asks))
        }
    }

    #[test]
    fn an_average_is_the_middle_of_the_last_weeks() {
        let row = |prices: [Option<f64>; 4]| {
            let [day, week, month, quarter] = prices;
            serde_json::json!({ "last_24h": day, "last_7d": week, "last_30d": month, "last_90d": quarter })
        };
        let body = serde_json::json!({
            "Kiste": row([Some(9.0), Some(1.2), Some(1.1), Some(1.0)]),
            "Selten": row([None, Some(20.0), Some(10.0), None]),
            "Alt": row([None, None, None, Some(1_780.0)]),
            "Nie": row([None; 4]),
            "Kaputt": null,
        });
        let found = parse_averages(body.to_string().as_bytes(), &rates()).unwrap();
        let cents = |price| rates().to_eur_cents(price, "USD").unwrap();
        let average = |price, trend_bps| Average {
            cents: cents(price),
            trend_bps,
        };
        assert_eq!(found.len(), 3);
        let trend = (cents(1.2) - cents(1.0)) * 10_000 / cents(1.0);
        assert_eq!(found["Kiste"], average(1.2, trend.try_into().ok()));
        assert_eq!(found["Selten"], average(10.0, None));
        assert_eq!(found["Alt"], average(1_780.0, None));
        assert!(matches!(
            parse_averages(b"{}", &rates()),
            Err(MarketError::Empty)
        ));
    }

    #[test]
    fn reads_the_cheapest_offer_and_the_highest_order() {
        for expected in [
            quote(REDLINE, 2999, 1048, 2791, 46_145),
            quote(DOPPLER, 135_385, 12, 113_153, 6163),
            quote("Fracture Case", 46, 96_596, 43, 2_198_275),
        ] {
            assert_eq!(read(&expected.name, &answer(&expected.name)), [expected]);
        }
    }

    #[test]
    fn the_currency_comes_from_the_answer() {
        let mut dollars = answer(REDLINE);
        dollars["data"]["data"]["eCurrency"] = 1.into();
        assert_eq!(read(REDLINE, &dollars)[0].ask_cents, Some(2399));

        let no_rates = Rates {
            date: String::new(),
            per_eur: Default::default(),
        };
        assert!(matches!(
            parse(REDLINE, dollars.to_string().as_bytes(), &no_rates),
            Err(MarketError::MissingRate("USD"))
        ));

        dollars["data"]["data"]["eCurrency"] = 5.into();
        assert_eq!(read(REDLINE, &dollars), []);
    }

    #[test]
    fn missing_sides_are_no_price_and_broken_documents_are_errors() {
        let mut empty = answer(REDLINE);
        empty["data"]["data"]["cSellOrders"] = 0.into();
        let only_orders = &read(REDLINE, &empty)[0];
        assert_eq!(
            (only_orders.ask_cents, only_orders.bid_cents),
            (None, Some(2791))
        );

        empty["data"]["data"]["amtMaxBuyOrder"] = Value::Null;
        assert_eq!(read(REDLINE, &empty), []);

        let unknown = serde_json::json!({"data": {"success": false}});
        assert_eq!(read(REDLINE, &unknown), []);
        assert!(matches!(
            parse(REDLINE, b"<html>", &rates()),
            Err(MarketError::Http(HttpError::Decode(_)))
        ));
    }

    fn seller_gets(buyer_pays: Cents) -> Cents {
        let total = |net: Cents| net + (net / 20).max(1) + (net / 10).max(1);
        let highest = buyer_pays * 100 / 115 + 2;
        let fits = |net: &Cents| *net == 0 || total(*net) <= buyer_pays;
        (0..=highest).rev().find(fits).unwrap()
    }

    #[test]
    fn the_app_never_promises_more_than_steam_credits() {
        assert_eq!(seller_gets(2049), 1782);
        assert_eq!(seller_gets(3), 1);
        let fees = Steam.fees();
        for price in (3..30_000).chain((30_000..250_000).step_by(7)) {
            let tier = fees
                .sell_tiers
                .iter()
                .rfind(|tier| tier.from_cents <= price);
            let bps = Cents::from(tier.unwrap().bps);
            let promised = price - (price * bps + 9_999) / 10_000;
            let credited = seller_gets(price);
            assert!(promised <= credited, "{price}: {promised} > {credited}");
            assert!(credited - promised <= 3 + price / 10_000, "{price}");
        }
    }

    #[test]
    fn addresses_carry_the_plain_steam_name() {
        assert_eq!(
            order_book(REDLINE),
            "https://steamcommunity.com/market/orderbook?q=Load&qp=%5B730%2C%22AK-47%20%7C%20Redline%20%28Field-Tested%29%22%5D"
        );
        assert_eq!(
            Steam.item_url("★ Karambit | Doppler Ruby (Factory New)"),
            "https://steamcommunity.com/market/listings/730/%E2%98%85%20Karambit%20%7C%20Doppler%20%28Factory%20New%29"
        );
    }

    #[tokio::test]
    #[ignore = "Netzwerk"]
    async fn live_steam() {
        live(Steam, &[REDLINE, "★ Karambit | Doppler Ruby (Factory New)"]).await;
    }
}
