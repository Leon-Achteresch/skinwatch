use skinwatch_core::types::{
    AlertEvent, AlertKind, Plan, PlanOptions, Side, UnixMs, WidgetRow, WidgetSnapshot,
};
use tokio::time::{Duration, sleep};

use crate::account_data::StoredAlert;
use crate::db;
use crate::schedule::MINUTE;
use crate::state::{best_offer, moved_back, reaches};
use crate::{Engine, EngineError, EngineEvent};

const WIDGET_BUNDLE: Duration = Duration::from_secs(2);
const WIDGET_AGE: i64 = 30 * MINUTE;
const WIDGET_ROWS: usize = 5;
const PLAN_AGE: i64 = 5 * MINUTE;
const PLANS_KEPT: usize = 8;

#[derive(Default)]
pub struct PlanCache {
    revision: u64,
    plans: Vec<(PlanOptions, Plan)>,
}

impl Engine {
    pub(crate) async fn publish(&self) {
        let dirty = std::mem::take(&mut self.state().dirty);
        if dirty.prices || dirty.state || dirty.entries {
            self.offered.send_replace(());
        }
        if dirty.entries {
            self.pass_wishes();
        }
        if dirty.prices {
            self.check_alerts().await;
        }
        if dirty.prices || dirty.entries {
            self.widget.notify_one();
        }
        if dirty.entries {
            self.emit(EngineEvent::EntriesUpdated);
        }
        if dirty.inventory {
            self.depot_wanted.notify_one();
            self.emit(EngineEvent::InventoryUpdated);
        }
        if dirty.prices {
            self.emit(EngineEvent::PricesUpdated);
        }
        if dirty.state {
            let state = self.state().app_state(self.now());
            self.emit(EngineEvent::StateChanged(state));
        }
    }

    async fn check_alerts(&self) {
        let _write = self.write.lock().await;
        let now = self.now();
        let (view, entries, notify) = {
            let state = self.state();
            (
                state.view(),
                state.entries.clone(),
                state.settings.wants(AlertKind::Goal),
            )
        };
        let mut fired = Vec::new();
        let mut armed = Vec::new();
        for entry in entries.iter().filter(|entry| entry.alert_enabled) {
            let Some(target_cents) = entry.target_cents else {
                continue;
            };
            let comparison = view.compare(&entry.name, entry.quantity, now);
            let Some(best) = best_offer(entry.side, &comparison, entry.quantity) else {
                continue;
            };
            let changes = |total_cents| {
                if entry.armed {
                    reaches(entry.side, total_cents, target_cents)
                } else {
                    moved_back(entry.side, total_cents, target_cents)
                }
            };
            if !changes(best.total_cents) {
                continue;
            }
            let known = view.compare_through_outages(&entry.name, entry.quantity, now);
            let known = best_offer(entry.side, &known, entry.quantity);
            if known.is_some_and(|known| !changes(known.total_cents)) {
                continue;
            }
            if entry.armed {
                fired.push(AlertEvent {
                    id: 0,
                    entry_id: entry.id,
                    side: entry.side,
                    item: view.item(&entry.name),
                    market_name: best.market_name.clone(),
                    total_cents: best.total_cents,
                    target_cents,
                    url: best.url.clone(),
                    at: now,
                    seen: false,
                });
            } else {
                armed.push(entry.id);
            }
        }
        if fired.is_empty() && armed.is_empty() {
            return;
        }
        let rearmed = armed.clone();
        let stored = self.db.call(move |connection| {
            let transaction = connection.transaction()?;
            for id in rearmed {
                db::set_armed(&transaction, id, true)?;
            }
            for alert in &mut fired {
                db::set_armed(&transaction, alert.entry_id, false)?;
                let stored = StoredAlert {
                    id: 0,
                    entry_id: alert.entry_id,
                    market_name: alert.market_name.clone(),
                    total_cents: alert.total_cents,
                    target_cents: alert.target_cents,
                    url: alert.url.clone(),
                    at: alert.at,
                    seen: false,
                };
                alert.id = db::insert_alert(&transaction, &stored)?;
            }
            let unseen = db::unseen(&transaction)?;
            transaction.commit()?;
            Ok((fired, unseen))
        });
        let Ok((fired, unseen)) = stored.await else {
            return;
        };
        {
            let mut state = self.state();
            for entry in &mut state.entries {
                entry.armed = (entry.armed || armed.contains(&entry.id))
                    && !fired.iter().any(|alert| alert.entry_id == entry.id);
            }
            state.unseen_alerts = unseen;
            state.dirty.state = true;
        }
        self.prices().save_all().await;
        if notify {
            fired
                .into_iter()
                .for_each(|alert| self.emit(EngineEvent::Alert(alert)));
        }
    }

    pub(crate) async fn plan(&self, options: PlanOptions) -> Result<Plan, EngineError> {
        let mut cache = self.plans.lock().await;
        let now = self.now();
        let (view, entries) = {
            let state = self.state();
            if cache.revision != state.revision {
                *cache = PlanCache {
                    revision: state.revision,
                    plans: Vec::new(),
                };
            }
            cache
                .plans
                .retain(|(_, plan)| (0..PLAN_AGE).contains(&(now - plan.computed_at)));
            if let Some((_, plan)) = cache.plans.iter().find(|(known, _)| *known == options) {
                return Ok(plan.clone());
            }
            (state.view(), state.entries.clone())
        };
        let (options, plan) = self
            .compute(move || {
                let plan = view.plan(&entries, &options, now);
                (options, plan)
            })
            .await?;
        if cache.plans.len() >= PLANS_KEPT {
            cache.plans.remove(0);
        }
        cache.plans.push((options, plan.clone()));
        Ok(plan)
    }

    pub(crate) async fn widget_loop(&self) {
        let mut last: Option<WidgetSnapshot> = None;
        loop {
            let turn = self.background().await;
            let next = self.widget_snapshot().await;
            drop(turn);
            if let Ok(next) = next {
                let unchanged = last.as_ref().is_some_and(|last| {
                    (last.net_cents, &last.sell, &last.buy)
                        == (next.net_cents, &next.sell, &next.buy)
                        && next.updated_at - last.updated_at < WIDGET_AGE
                });
                if !unchanged {
                    self.emit(EngineEvent::Widget(next.clone()));
                    last = Some(next);
                }
            }
            self.widget.notified().await;
            sleep(WIDGET_BUNDLE).await;
        }
    }

    pub(crate) async fn widget_snapshot(&self) -> Result<WidgetSnapshot, EngineError> {
        let options = self.state().settings.plan_options.clone();
        let plan = self.plan(options).await?;
        let now = self.now();
        let (view, entries, updated_at) = {
            let state = self.state();
            (
                state.view(),
                state.entries.clone(),
                state.app_state(now).last_refresh_at,
            )
        };
        self.compute(move || {
            let rows = |side: Side, now: UnixMs| {
                let mut rows: Vec<_> = entries
                    .iter()
                    .filter(|entry| entry.side == side)
                    .filter_map(|entry| {
                        let comparison = view.compare(&entry.name, entry.quantity, now);
                        let best = best_offer(side, &comparison, entry.quantity)?;
                        Some(WidgetRow {
                            name: entry.name.clone(),
                            image_url: comparison.item.image_url.clone(),
                            market_id: best.market_id.clone(),
                            market: best.market_name.clone(),
                            total_cents: best.total_cents,
                            target_reached: entry
                                .target_cents
                                .is_some_and(|target| reaches(side, best.total_cents, target)),
                        })
                    })
                    .collect();
                rows.sort_by_key(|row| !row.target_reached);
                rows.truncate(WIDGET_ROWS);
                rows
            };
            WidgetSnapshot {
                version: 1,
                updated_at: updated_at.unwrap_or(now),
                net_cents: (!plan.steps.is_empty()).then_some(plan.net_cents),
                sell: rows(Side::Sell, now),
                buy: rows(Side::Buy, now),
            }
        })
        .await
    }
}
