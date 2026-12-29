use skinwatch_core::names::is_plain_doppler;
use skinwatch_core::types::{
    Cents, MarketCashFlow, Offer, Plan, PlanOptions, PlanStep, PriceWarning, Side, SiteDeal,
    SiteWish, UnixMs, UnplacedEntry, UnplacedReason,
};
use skinwatch_planner::{MarketTerms, Settlement, fees_confirmed, settle};

use crate::commands::{unknown_item, valid_quantity};
use crate::state::{Entry, View};
use crate::{Engine, EngineError};

const MOST_WISHES: usize = 80;
const NEW_ACCOUNT: Cents = 500;

impl View {
    fn one_site_deals(&self, entries: &[Entry], instant_only: bool, now: UnixMs) -> Vec<SiteDeal> {
        let options = PlanOptions {
            max_markets: Some(1),
            instant_only,
            confirmed_fees_only: false,
            only_registered: false,
        };
        let swaps: Vec<_> = self
            .terms
            .iter()
            .filter(|terms| terms.trade_value)
            .filter_map(|terms| self.trade_deal(entries, terms, now))
            .collect();
        let (entries, times) = self.plan_entries(entries, now);
        let cash_sites = self.terms.iter().filter(|terms| !terms.trade_value);
        let deals = cash_sites.map(|terms| {
            let plan =
                skinwatch_planner::one_site_plan(&entries, &options, &self.terms, &terms.id, now);
            SiteDeal {
                market_id: terms.id.clone(),
                market_name: terms.name.clone(),
                registered: terms.registered,
                payout_possible: terms.fees.payout_possible,
                balance_reusable: terms.fees.balance_reusable,
                trades: false,
                plan: times.shown_in(plan),
            }
        });
        let mut deals: Vec<_> = deals.filter(|deal| !deal.plan.steps.is_empty()).collect();
        deals.extend(swaps);
        deals.sort_by_key(|deal| {
            let missing = |side| {
                let unplaced = deal.plan.unplaced.iter();
                unplaced.filter(|entry| entry.side == side).count()
            };
            let account = if deal.registered { NEW_ACCOUNT } else { 0 };
            (
                missing(Side::Buy),
                missing(Side::Sell),
                !deal.trades && deal.plan.stuck_cents > 0,
                -(deal.plan.net_cents + account),
                -deal.plan.stuck_cents,
            )
        });
        deals
    }
}

impl View {
    fn trade_deal(&self, entries: &[Entry], terms: &MarketTerms, now: UnixMs) -> Option<SiteDeal> {
        let (mut steps, mut unplaced) = (Vec::new(), Vec::new());
        let (mut proceeds, mut purchases, mut fees) = (0, 0, 0);
        let given = entries.iter().filter(|entry| entry.side == Side::Sell);
        let wanted = entries.iter().filter(|entry| entry.side == Side::Buy);
        for entry in given.chain(wanted) {
            let found = match entry.side {
                Side::Sell => self
                    .trade_credit(&entry.name, terms, now)
                    .map(|found| (found.value, found.credit, found.accepts, found.offer)),
                Side::Buy => self.trade_price(&entry.name, terms, now).map(|found| {
                    let most = found.offer.offered.unwrap_or(entry.quantity);
                    (found.price, found.need, most, found.offer)
                }),
            };
            let item = self.item(&entry.name);
            let most = found.as_ref().map_or(0, |(_, _, most, _)| *most);
            let quantity = most.min(entry.quantity);
            if quantity < entry.quantity {
                unplaced.push(UnplacedEntry {
                    entry_id: entry.id,
                    side: entry.side,
                    item: item.clone(),
                    reason: match quantity {
                        0 => UnplacedReason::NoOffer,
                        _ => UnplacedReason::NotEnoughSupply,
                    },
                });
            }
            let Some((price, each, _, offer)) = found.filter(|_| quantity > 0) else {
                continue;
            };
            let amount = each * Cents::from(quantity);
            let fee = (price - each).abs();
            fees += fee * Cents::from(quantity);
            match entry.side {
                Side::Sell => proceeds += amount,
                Side::Buy => purchases += amount,
            }
            let mut warnings = vec![PriceWarning::TradeValue];
            if !fees_confirmed(&terms.fees) {
                warnings.push(PriceWarning::FeesUnconfirmed);
            }
            if is_plain_doppler(&entry.name) {
                warnings.push(PriceWarning::AnyPhase);
            }
            steps.push(PlanStep {
                side: entry.side,
                entry_id: entry.id,
                item,
                quantity,
                amount_cents: amount,
                offer: Offer {
                    market_id: terms.id.clone(),
                    market_name: terms.name.clone(),
                    price_cents: price,
                    ask_cents: None,
                    total_cents: each,
                    fee_cents: fee,
                    count: Some(most),
                    instant: true,
                    url: offer.url,
                    fetched_at: offer.fetched_at,
                    warnings,
                },
            });
        }
        let has = |side| steps.iter().any(|step: &PlanStep| step.side == side);
        if !has(Side::Sell) || !has(Side::Buy) {
            return None;
        }
        let Settlement {
            payout,
            deposit,
            stuck,
        } = settle(proceeds, purchases, &terms.fees);
        let plan = Plan {
            steps,
            unplaced,
            cash_flows: vec![MarketCashFlow {
                market_id: terms.id.clone(),
                market_name: terms.name.clone(),
                proceeds_cents: proceeds,
                purchases_cents: purchases,
                deposit_cents: deposit,
                payout_cents: payout,
                fees_cents: fees,
            }],
            proceeds_cents: proceeds,
            purchases_cents: purchases,
            fees_cents: fees,
            net_cents: payout - deposit,
            upfront_cents: deposit,
            saved_vs_single_market_cents: None,
            proven_optimal: true,
            gap_cents: 0,
            stuck_cents: stuck,
            computed_at: now,
        };
        Some(SiteDeal {
            market_id: terms.id.clone(),
            market_name: terms.name.clone(),
            registered: terms.registered,
            payout_possible: terms.fees.payout_possible,
            balance_reusable: terms.fees.balance_reusable,
            trades: true,
            plan,
        })
    }
}

impl Engine {
    pub async fn one_site_deals(
        &self,
        buy: Vec<SiteWish>,
        sell: Vec<SiteWish>,
        instant_only: bool,
    ) -> Result<Vec<SiteDeal>, EngineError> {
        if buy.len() + sell.len() > MOST_WISHES {
            return Err(EngineError::invalid("Zu viele Skins auf einmal."));
        }
        let now = self.now();
        let sides = buy.into_iter().map(|wish| (Side::Buy, wish));
        let wishes: Vec<_> = sides
            .chain(sell.into_iter().map(|wish| (Side::Sell, wish)))
            .collect();
        let view = {
            let state = self.state();
            for (_, wish) in &wishes {
                valid_quantity(wish.quantity)?;
                if !state.knows(&wish.name) {
                    return Err(unknown_item());
                }
            }
            state.view()
        };
        let entries: Vec<_> = (1..)
            .zip(wishes)
            .map(|(id, (side, wish))| Entry {
                id,
                side,
                name: wish.name,
                quantity: wish.quantity,
                target_cents: None,
                alert_enabled: false,
                armed: false,
                in_plan: true,
                created_at: now,
            })
            .collect();
        self.compute(move || view.one_site_deals(&entries, instant_only, now))
            .await
    }
}
