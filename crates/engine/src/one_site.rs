use skinwatch_core::types::{Cents, PlanOptions, Side, SiteDeal, SiteWish, UnixMs};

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
        let (entries, times) = self.plan_entries(entries, now);
        let deals = self.terms.iter().map(|terms| {
            let plan =
                skinwatch_planner::one_site_plan(&entries, &options, &self.terms, &terms.id, now);
            SiteDeal {
                market_id: terms.id.clone(),
                market_name: terms.name.clone(),
                registered: terms.registered,
                payout_possible: terms.fees.payout_possible,
                balance_reusable: terms.fees.balance_reusable,
                plan: times.shown_in(plan),
            }
        });
        let mut deals: Vec<_> = deals.filter(|deal| !deal.plan.steps.is_empty()).collect();
        deals.sort_by_key(|deal| {
            let missing = |side| {
                let unplaced = deal.plan.unplaced.iter();
                unplaced.filter(|entry| entry.side == side).count()
            };
            let account = if deal.registered { NEW_ACCOUNT } else { 0 };
            (
                missing(Side::Buy),
                missing(Side::Sell),
                deal.plan.stuck_cents > 0,
                -(deal.plan.net_cents + account),
            )
        });
        deals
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
