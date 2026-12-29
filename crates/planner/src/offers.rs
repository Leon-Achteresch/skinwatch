use std::cmp::Reverse;

use skinwatch_core::names::{is_plain_doppler, split_phase};
use skinwatch_core::types::{
    Cents, Comparison, Confidence, FeeProfile, MarketLink, Offer, PriceWarning, SalesWindow, Side,
    UnixMs,
};

use crate::fees::{MAX_PRICE, after_payout_fee, deposit, sale_credit};
use crate::{ItemPrices, MarketTerms, PricedQuote};

mod bids;

pub use bids::bid_tip;

const HISTORY_MARKET: &str = "skinport";
const STALE_AFTER_MS: i64 = 60 * 60 * 1_000;
const ENOUGH_SALES: u32 = 5;
const ENOUGH_REFERENCE_PRICES: usize = 3;
const FEW_OFFERS: u32 = 3;
const TOO_CHEAP_PERCENT: Cents = 60;
const TOO_EXPENSIVE_PERCENT: Cents = 150;
const SALES_FAR_BELOW_ASK_PERCENT: Cents = 80;
const SALES_FAR_ABOVE_ASK_PERCENT: Cents = 150;
const LOWEST_BACKING_BID_PERCENT: Cents = 60;
const HIGHEST_BACKING_BID_PERCENT: Cents = 110;
const MAX_QUANTITY: u32 = 100_000;

pub fn compare(
    prices: &ItemPrices,
    links: Vec<MarketLink>,
    markets: &[MarketTerms],
    quantity: u32,
    now: UnixMs,
) -> Comparison {
    let pricing = Pricing::new(prices, markets, quantity, now);
    let mut comparison = Comparison {
        item: prices.item.clone(),
        sell: ranked(pricing.sell(), Reverse),
        sell_now: ranked(pricing.sell_now(), Reverse),
        buy: ranked(pricing.buy(), |total| total),
        best_sell: None,
        best_buy: None,
        links,
    };
    comparison.best_sell = best_offer(Side::Sell, &comparison, quantity).cloned();
    comparison.best_buy = best_offer(Side::Buy, &comparison, quantity).cloned();
    comparison
}

fn ranked<K: Ord>(mut offers: Vec<Offer>, best_first: impl Fn(Cents) -> K) -> Vec<Offer> {
    offers.sort_by(|a, b| {
        let key = |offer: &Offer| (is_doubtful(offer), best_first(offer.total_cents));
        key(a)
            .cmp(&key(b))
            .then_with(|| (&a.market_id, &a.url).cmp(&(&b.market_id, &b.url)))
    });
    offers
}

fn is_doubtful(offer: &Offer) -> bool {
    offer.warnings.iter().any(|warning| {
        matches!(
            warning,
            PriceWarning::PriceOutlier
                | PriceWarning::Stale
                | PriceWarning::NoPayoutToGermany
                | PriceWarning::TradeValue
                | PriceWarning::BelowMinimum
        )
    })
}

pub fn is_usable(item_name: &str, offer: &Offer) -> bool {
    offer.warnings.iter().all(|warning| match warning {
        PriceWarning::PriceOutlier | PriceWarning::Stale | PriceWarning::TradeValue => false,
        PriceWarning::AnyPhase => offer.instant || split_phase(item_name).1.is_none(),
        _ => true,
    })
}

pub fn is_real_money(side: Side, offer: &Offer) -> bool {
    side == Side::Buy || !offer.warnings.contains(&PriceWarning::NoPayoutToGermany)
}

pub fn trustworthy_offers(side: Side, comparison: &Comparison, quantity: u32) -> Vec<&Offer> {
    let covers_all = |offer: &&Offer| known_units(offer.count, quantity) == quantity;
    let (listed, instant) = match side {
        Side::Sell => (&comparison.sell, &*comparison.sell_now),
        Side::Buy => (&comparison.buy, &[] as &[Offer]),
    };
    let mut offers: Vec<_> = listed
        .iter()
        .chain(instant.iter().filter(covers_all))
        .filter(|offer| is_usable(&comparison.item.name, offer) && is_real_money(side, offer))
        .collect();
    if offers.iter().any(|offer| reaches_minimum(offer)) {
        offers.retain(|offer| reaches_minimum(offer));
    }
    offers
}

fn reaches_minimum(offer: &Offer) -> bool {
    !offer.warnings.contains(&PriceWarning::BelowMinimum)
}

pub fn best_offer(side: Side, comparison: &Comparison, quantity: u32) -> Option<&Offer> {
    let offers = trustworthy_offers(side, comparison, quantity);
    match side {
        Side::Sell => offers
            .into_iter()
            .rev()
            .max_by_key(|offer| (!is_day_old(offer), offer.total_cents)),
        Side::Buy => offers.into_iter().find(|offer| reaches_minimum(offer)),
    }
}

fn is_day_old(offer: &Offer) -> bool {
    offer.warnings.contains(&PriceWarning::DayOldBid)
}

pub fn instant_sale(comparison: &Comparison, quantity: u32) -> Option<Cents> {
    let best = best_offer(Side::Sell, comparison, quantity)?.total_cents;
    let offers = trustworthy_offers(Side::Sell, comparison, quantity);
    let bids = offers.iter().filter(|offer| offer.instant);
    Some(bids.map(|offer| offer.total_cents).max()?.min(best))
}

pub fn patient_sale<'a>(
    comparison: &'a Comparison,
    markets: &[MarketTerms],
    quantity: u32,
) -> Option<(&'a Offer, Cents)> {
    let best = best_offer(Side::Sell, comparison, quantity)?.total_cents;
    trustworthy_offers(Side::Sell, comparison, quantity)
        .into_iter()
        .filter(|offer| !offer.instant)
        .filter_map(|offer| {
            let market = markets.iter().find(|market| market.id == offer.market_id)?;
            let price = listing_price(offer.ask_cents?, None);
            Some((offer, sale_total(price, false, quantity, &market.fees)))
        })
        .filter(|(_, total)| *total > best)
        .max_by_key(|(_, total)| *total)
}

pub fn fees_confirmed(fees: &FeeProfile) -> bool {
    matches!(fees.confidence, Confidence::Official | Confidence::User)
}

struct Reference {
    price: Option<Cents>,
    is_median: bool,
    asks: Vec<Cents>,
    best_bid: Option<Cents>,
}

impl Reference {
    fn new(asks: Vec<Cents>, best_bid: Option<Cents>, sold: Option<Cents>) -> Self {
        let mut known: Vec<Cents> = asks.iter().copied().chain(sold).collect();
        known.sort_unstable();
        let is_median = known.len() >= ENOUGH_REFERENCE_PRICES;
        let middle = known.len() / 2;
        let price = if !is_median {
            asks.iter().copied().min()
        } else if known.len() % 2 == 1 {
            Some(known[middle])
        } else {
            Some((known[middle - 1] + known[middle]) / 2)
        };
        Self {
            price,
            is_median,
            asks,
            best_bid,
        }
    }

    fn makes_too_cheap(&self, price: Cents) -> bool {
        self.is_median
            && self
                .price
                .is_some_and(|reference| price * 100 < reference * TOO_CHEAP_PERCENT)
    }

    fn makes_too_expensive(&self, price: Cents) -> bool {
        self.price
            .is_some_and(|reference| price * 100 > reference * TOO_EXPENSIVE_PERCENT)
    }

    fn is_backed(&self, ask: Cents) -> bool {
        let is_similar = |other: &&Cents| **other * 4 >= ask * 3 && **other * 3 <= ask * 4;
        self.asks.iter().filter(is_similar).count() > 1
            || self.best_bid.is_some_and(|bid| {
                bid * 100 >= ask * LOWEST_BACKING_BID_PERCENT
                    && bid * 100 <= ask * HIGHEST_BACKING_BID_PERCENT
            })
    }

    fn is_believable(&self, ask: Cents) -> bool {
        !self.makes_too_cheap(ask) || self.is_backed(ask)
    }

    fn lowest_ask(&self) -> Option<Cents> {
        let asks = self.asks.iter().copied();
        asks.filter(|ask| self.is_believable(*ask)).min()
    }

    fn makes_outlier(&self, ask: Cents) -> bool {
        !self.is_believable(ask) || self.makes_too_expensive(ask)
    }
}

pub struct Pricing<'a> {
    pub quantity: u32,
    quotes: Vec<(&'a MarketTerms, &'a PricedQuote)>,
    now: UnixMs,
    reference: Reference,
    recent_median: Option<Cents>,
    lowest_ask: Option<Cents>,
    rarely_sold: bool,
    is_plain_doppler: bool,
}

impl<'a> Pricing<'a> {
    pub fn new(
        prices: &'a ItemPrices,
        markets: &'a [MarketTerms],
        quantity: u32,
        now: UnixMs,
    ) -> Self {
        let sales = &prices.skinport_sales;
        let quotes: Vec<_> = prices
            .quotes
            .iter()
            .filter_map(|priced| {
                let id = &priced.quote.market_id;
                Some((markets.iter().find(|market| market.id == *id)?, priced))
            })
            .collect();
        let money: Vec<&PricedQuote> = quotes
            .iter()
            .filter(|(market, priced)| !market.trade_value && !priced.any_phase)
            .map(|(_, priced)| *priced)
            .collect();
        let has_fresh_ask = money
            .iter()
            .any(|priced| !is_stale(priced, now) && ask_of(priced).is_some());
        let current = money
            .iter()
            .filter(|priced| !has_fresh_ask || !is_stale(priced, now));
        let best_bid = current
            .clone()
            .filter_map(|priced| {
                bid_of(priced).filter(|bid| ask_of(priced).is_none_or(|ask| *bid <= ask))
            })
            .max();
        let asks = current.filter_map(|priced| ask_of(priced)).collect();
        let reference = Reference::new(asks, best_bid, median_of(sales, 7));
        let lowest_ask = reference.lowest_ask();
        let is_outdated = |median: Cents| {
            lowest_ask.is_some_and(|lowest| {
                median * 100 < lowest * SALES_FAR_BELOW_ASK_PERCENT
                    || median * 100 > lowest * SALES_FAR_ABOVE_ASK_PERCENT
            })
        };
        Self {
            quantity: quantity.min(MAX_QUANTITY),
            now,
            reference,
            recent_median: median_of(sales, 7)
                .or_else(|| median_of(sales, 30))
                .filter(|median| !is_outdated(*median)),
            lowest_ask,
            rarely_sold: window(sales, 30).is_some_and(|month| month.volume < ENOUGH_SALES),
            is_plain_doppler: is_plain_doppler(&prices.item.name),
            quotes,
        }
    }

    pub fn sell(&self) -> Vec<Offer> {
        self.offers(|market, priced| {
            let ask = ask_of(priced);
            let price = self.estimate(market, priced)?;
            let mut warnings = sale_warnings(price, false, self.quantity, &market.fees);
            if self.reference.makes_outlier(ask.unwrap_or(price)) {
                warnings.push(PriceWarning::PriceOutlier);
            }
            if self.recent_median.is_none() {
                warnings.push(PriceWarning::AskingPriceOnly);
            }
            if self.rarely_sold {
                warnings.push(PriceWarning::RarelySold);
            }
            market.can_sell.then(|| Draft {
                price,
                total: sale_total(price, false, self.quantity, &market.fees),
                count: priced.quote.ask_count.filter(|_| ask.is_some()),
                instant: false,
                warnings,
            })
        })
    }

    pub fn sell_now(&self) -> Vec<Offer> {
        self.offers(|market, priced| {
            let bid = bid_of(priced)?;
            let units = known_units(priced.quote.bid_count, self.quantity);
            let mut warnings = sale_warnings(bid, true, units, &market.fees);
            if self.is_doubtful_bid(priced, bid) {
                warnings.push(PriceWarning::PriceOutlier);
            }
            if market.day_old_bids {
                warnings.push(PriceWarning::DayOldBid);
            }
            market.can_sell.then(|| Draft {
                price: bid,
                total: sale_total(bid, true, units, &market.fees),
                count: priced.quote.bid_count,
                instant: true,
                warnings,
            })
        })
    }

    pub fn buy(&self) -> Vec<Offer> {
        self.offers(|market, priced| {
            let ask = ask_of(priced)?;
            let units = known_units(priced.quote.ask_count, self.quantity);
            let mut warnings = Vec::new();
            if self.reference.makes_outlier(ask) {
                warnings.push(PriceWarning::PriceOutlier);
            }
            if ask * Cents::from(units) < market.fees.purchase_min_cents {
                warnings.push(PriceWarning::BelowMinimum);
            }
            market.can_buy.then(|| Draft {
                price: ask,
                total: purchase_total(ask, units, &market.fees),
                count: priced.quote.ask_count,
                instant: false,
                warnings,
            })
        })
    }

    fn offers(&self, draft: impl Fn(&MarketTerms, &PricedQuote) -> Option<Draft>) -> Vec<Offer> {
        self.quotes
            .iter()
            .filter_map(|(market, priced)| Some(self.offer(market, priced, draft(market, priced)?)))
            .collect()
    }

    fn offer(&self, market: &MarketTerms, priced: &PricedQuote, draft: Draft) -> Offer {
        let mut warnings = draft.warnings;
        if market.trade_value {
            warnings.push(PriceWarning::TradeValue);
        }
        if !fees_confirmed(&market.fees) {
            warnings.push(PriceWarning::FeesUnconfirmed);
        }
        if draft.count.is_some_and(|count| count < FEW_OFFERS) {
            warnings.push(PriceWarning::LowSupply);
        }
        if is_stale(priced, self.now) {
            warnings.push(PriceWarning::Stale);
        }
        if self.is_plain_doppler || priced.any_phase {
            warnings.push(PriceWarning::AnyPhase);
        }
        Offer {
            market_id: market.id.clone(),
            market_name: market.name.clone(),
            price_cents: draft.price,
            ask_cents: ask_of(priced),
            total_cents: draft.total,
            fee_cents: (draft.total - draft.price).abs(),
            count: draft.count,
            instant: draft.instant,
            url: priced.url.clone(),
            fetched_at: priced.quote.fetched_at,
            warnings,
        }
    }

    fn is_doubtful_bid(&self, priced: &PricedQuote, bid: Cents) -> bool {
        let is_unproven = !self.reference.is_median || self.reference.makes_too_cheap(bid);
        let exceeds_own_ask = ask_of(priced).is_some_and(|ask| bid > ask);
        exceeds_own_ask
            || self.reference.makes_too_expensive(bid)
            || priced.any_phase && is_unproven
    }

    fn estimate(&self, market: &MarketTerms, priced: &PricedQuote) -> Option<Cents> {
        let estimate = match ask_of(priced) {
            Some(ask) => listing_price(ask, self.recent_median.or(self.lowest_ask)),
            None => self.recent_median.filter(|_| market.id == HISTORY_MARKET)?,
        };
        let sells_all_at_the_listing_fee = !market.day_old_bids
            && market.fees.instant_sell_bps.is_none()
            && known_units(priced.quote.bid_count, self.quantity) == self.quantity;
        let bid = bid_of(priced)
            .filter(|bid| sells_all_at_the_listing_fee && !self.is_doubtful_bid(priced, *bid));
        Some(estimate).max(bid)
    }
}

struct Draft {
    price: Cents,
    total: Cents,
    count: Option<u32>,
    instant: bool,
    warnings: Vec<PriceWarning>,
}

pub fn listing_price(ask: Cents, anchor: Option<Cents>) -> Cents {
    let undercut = (ask - 1).max(1);
    anchor.map_or(undercut, |anchor| undercut.min(anchor))
}

fn sale_warnings(price: Cents, instant: bool, units: u32, fees: &FeeProfile) -> Vec<PriceWarning> {
    if !fees.payout_possible {
        vec![PriceWarning::NoPayoutToGermany]
    } else if sale_credit(price, instant, fees) * Cents::from(units) < fees.payout_min_cents {
        vec![PriceWarning::BelowMinimum]
    } else {
        Vec::new()
    }
}

pub fn known_units(count: Option<u32>, quantity: u32) -> u32 {
    count.unwrap_or(1).min(quantity)
}

fn sale_total(price: Cents, instant: bool, units: u32, fees: &FeeProfile) -> Cents {
    let credit = sale_credit(price, instant, fees);
    let units = Cents::from(units.max(1));
    if fees.payout_possible {
        after_payout_fee(credit * units, fees) / units
    } else {
        credit
    }
}

fn purchase_total(price: Cents, units: u32, fees: &FeeProfile) -> Cents {
    let units = Cents::from(units.max(1));
    (deposit(price * units, fees) + units - 1) / units
}

fn usable_price(price: Option<Cents>, count: Option<u32>) -> Option<Cents> {
    price.filter(|cents| (1..=MAX_PRICE).contains(cents) && count != Some(0))
}

fn ask_of(priced: &PricedQuote) -> Option<Cents> {
    usable_price(priced.quote.ask_cents, priced.quote.ask_count)
}

fn bid_of(priced: &PricedQuote) -> Option<Cents> {
    usable_price(priced.quote.bid_cents, priced.quote.bid_count)
}

fn is_stale(priced: &PricedQuote, now: UnixMs) -> bool {
    now.saturating_sub(priced.quote.fetched_at) > STALE_AFTER_MS
}

pub fn window(sales: &[SalesWindow], days: u32) -> Option<&SalesWindow> {
    sales.iter().find(|window| window.days == days)
}

fn median_of(sales: &[SalesWindow], days: u32) -> Option<Cents> {
    let window = window(sales, days).filter(|window| window.volume >= ENOUGH_SALES)?;
    usable_price(window.median_cents, None)
}

#[cfg(test)]
mod tests;
