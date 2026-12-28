mod fees;
mod offers;
mod plan;
mod solver;
#[cfg(test)]
mod testing;

pub use offers::{best_offer, trustworthy_offers};
use skinwatch_core::types::{
    CatalogItem, Cents, Comparison, FeeProfile, MarketLink, Plan, PlanOptions, Quote, SalesWindow,
    Side, UnixMs,
};

#[derive(Debug, Clone)]
pub struct MarketTerms {
    pub id: String,
    pub name: String,
    pub fees: FeeProfile,
    pub can_sell: bool,
    pub can_buy: bool,
    pub trade_value: bool,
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
