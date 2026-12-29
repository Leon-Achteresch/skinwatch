mod alternatives;
mod bargains;
pub mod cases;
pub mod contracts;
pub mod depot;
mod fade;
mod fees;
mod offers;
mod plan;
mod signal;
mod solver;
pub mod specimen;
mod swaps;
#[cfg(test)]
mod testing;

pub use alternatives::alternatives;
pub use bargains::{bargain, sells_often};
pub use fade::{Fade, fade};
pub use fees::{Settlement, sale_credit, settle};
pub use offers::{
    best_offer, bid_tip, fees_confirmed, instant_sale, patient_sale, trustworthy_offers,
};
pub use signal::{market_trend_bps, sale_signal};
use skinwatch_core::types::{
    CatalogItem, Cents, Comparison, FeeProfile, MarketLink, Plan, PlanOptions, Quote, SalesWindow,
    Side, UnixMs,
};
pub use swaps::{Tradable, cheapest_swap};

#[derive(Debug, Clone)]
pub struct MarketTerms {
    pub id: String,
    pub name: String,
    pub fees: FeeProfile,
    pub can_sell: bool,
    pub can_buy: bool,
    pub trade_value: bool,
    pub day_old_bids: bool,
    pub registered: bool,
}

#[derive(Debug, Clone)]
pub struct PricedQuote {
    pub quote: Quote,
    pub url: String,
    pub any_phase: bool,
}

#[derive(Debug, Clone)]
pub struct ItemPrices {
    pub item: CatalogItem,
    pub quotes: Vec<PricedQuote>,
    pub skinport_sales: Vec<SalesWindow>,
}

#[derive(Debug, Clone)]
pub struct PlanEntry {
    pub id: i64,
    pub side: Side,
    pub quantity: u32,
    pub target_cents: Option<Cents>,
    pub prices: ItemPrices,
}

pub fn compare(
    prices: &ItemPrices,
    links: Vec<MarketLink>,
    markets: &[MarketTerms],
    quantity: u32,
    now: UnixMs,
) -> Comparison {
    offers::compare(prices, links, markets, quantity, now)
}

pub fn plan(
    entries: &[PlanEntry],
    options: &PlanOptions,
    markets: &[MarketTerms],
    now: UnixMs,
) -> Plan {
    plan::plan(entries, options, markets, now)
}

pub fn one_site_plan(
    entries: &[PlanEntry],
    options: &PlanOptions,
    markets: &[MarketTerms],
    market_id: &str,
    now: UnixMs,
) -> Plan {
    plan::plan_on(entries, options, markets, Some(market_id), now)
}
