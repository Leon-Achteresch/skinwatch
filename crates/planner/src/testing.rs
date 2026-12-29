use skinwatch_core::types::{
    CatalogItem, Cents, Confidence, FeeProfile, Quote, SalesWindow, UnixMs,
};

use crate::{ItemPrices, MarketTerms, PricedQuote};

pub const NOW: UnixMs = 1_800_000_000_000;
pub const HOUR: i64 = 60 * 60 * 1_000;

pub fn free_market() -> FeeProfile {
    FeeProfile {
        sell_bps: 0,
        sell_tiers: Vec::new(),
        payout_bps: 0,
        payout_fixed_cents: 0,
        payout_min_cents: 0,
        deposit_bps: 0,
        deposit_fixed_cents: 0,
        purchase_min_cents: 0,
        instant_sell_bps: None,
        balance_reusable: true,
        payout_possible: true,
        confidence: Confidence::Official,
        source_url: None,
        note: None,
    }
}

pub fn market(id: &str, fees: FeeProfile) -> MarketTerms {
    MarketTerms {
        id: id.into(),
        name: id.to_uppercase(),
        fees,
        can_sell: true,
        can_buy: true,
        trade_value: false,
        day_old_bids: false,
        registered: false,
    }
}

pub fn quote(
    market_id: &str,
    ask: impl Into<Option<Cents>>,
    bid: Option<(Cents, u32)>,
) -> PricedQuote {
    PricedQuote {
        quote: Quote {
            market_id: market_id.into(),
            ask_cents: ask.into(),
            ask_count: Some(10),
            bid_cents: bid.map(|(cents, _)| cents),
            bid_count: bid.map(|(_, count)| count),
            fetched_at: NOW,
        },
        url: format!("https://{market_id}.example/item"),
        any_phase: false,
    }
}

pub fn prices(name: &str, quotes: Vec<PricedQuote>) -> ItemPrices {
    ItemPrices {
        item: CatalogItem {
            name: name.into(),
            image_url: None,
            category: None,
            rarity_color: None,
        },
        quotes,
        skinport_sales: Vec::new(),
    }
}

pub fn sales(days: u32, median_cents: Cents, volume: u32) -> SalesWindow {
    SalesWindow {
        days,
        median_cents: Some(median_cents),
        min_cents: None,
        max_cents: None,
        volume,
    }
}
