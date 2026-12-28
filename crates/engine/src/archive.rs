use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use async_trait::async_trait;
use skinwatch_core::types::{PricePoint, UnixMs};
use tokio::time::timeout;

use crate::{Engine, EngineError, Prices, refresh};

pub const ARCHIVE_REFUSED: &str = "archive_refused";
const HISTORY_LIMIT: Duration = Duration::from_secs(3);

#[derive(Default)]
pub struct ArchivedPrices {
    pub market_id: String,
    pub updated_at: UnixMs,
    pub fetched_at: UnixMs,
    pub prices: Arc<Prices>,
    pub answered: HashMap<String, UnixMs>,
    pub source: Option<String>,
}

#[async_trait]
pub trait PriceArchive: Send + Sync {
    async fn store(&self, prices: &ArchivedPrices) -> Result<(), EngineError>;
    async fn latest(&self, market_id: &str) -> Result<Option<ArchivedPrices>, EngineError>;
    async fn history(&self, name: &str, since: UnixMs) -> Result<Vec<PricePoint>, EngineError>;
}

impl Engine {
    pub(crate) async fn archive_loop(&self) {
        let Some(archive) = &self.archive else {
            return;
        };
        self.restore_prices(archive.as_ref()).await;
        loop {
            self.archive_prices(archive.as_ref()).await;
            self.archive_wanted.notified().await;
        }
    }

    async fn restore_prices(&self, archive: &dyn PriceArchive) {
        let empty: Vec<_> = {
            let state = self.state();
            let markets = state.markets.iter().enumerate();
            markets
                .filter(|(_, market)| market.updated_at.is_none())
                .map(|(index, market)| (index, market.info.id.clone()))
                .collect()
        };
        for (index, id) in empty {
            let Some(latest) = self.report(archive.latest(&id).await) else {
                break;
            };
            let Some(latest) = latest else {
                continue;
            };
            {
                let mut state = self.state();
                if state.markets[index].updated_at.is_some() {
                    continue;
                }
                let prices = latest.prices.iter();
                let prices = prices.map(|(name, price)| (name.clone(), *price));
                refresh::fill_market(&mut state, index, latest.updated_at, prices);
                state.markets[index].source = latest.source;
                state.prices_changed();
            }
            self.publish().await;
        }
    }

    async fn archive_prices(&self, archive: &dyn PriceArchive) {
        let mut waiting: Vec<_> = {
            let state = self.state();
            let markets = state.markets.iter().enumerate();
            markets
                .filter(|(_, market)| market.fetched_at > market.archived_at)
                .filter_map(|(index, market)| {
                    let prices = ArchivedPrices {
                        market_id: market.info.id.clone(),
                        updated_at: market.updated_at?,
                        fetched_at: market.fetched_at,
                        prices: market.prices.clone(),
                        answered: market.answered.clone(),
                        source: market.source.clone(),
                    };
                    Some((index, prices))
                })
                .collect()
        };
        waiting.sort_by_key(|(_, prices)| prices.fetched_at);
        for (index, prices) in waiting {
            match archive.store(&prices).await {
                Err(error) if error.code == ARCHIVE_REFUSED => eprintln!(
                    "Preisdatenbank: Preise von {} nicht gespeichert. {}",
                    prices.market_id, error.message
                ),
                result => {
                    if self.report(result).is_none() {
                        return;
                    }
                }
            }
            self.state().markets[index].archived_at = prices.fetched_at;
        }
    }

    pub(crate) async fn archived_history(
        &self,
        name: &str,
        since: UnixMs,
    ) -> Option<Vec<PricePoint>> {
        let archive = self.archive.as_ref()?;
        if self.archive_lost.load(Ordering::Relaxed) {
            return None;
        }
        let answer = timeout(HISTORY_LIMIT, archive.history(name, since)).await;
        self.report(
            answer.unwrap_or_else(|_| {
                Err(EngineError::new("archive", "Die Antwort dauert zu lange."))
            }),
        )
    }

    fn report<T>(&self, result: Result<T, EngineError>) -> Option<T> {
        let lost = result.is_err();
        let was_lost = self.archive_lost.swap(lost, Ordering::Relaxed);
        match result {
            Ok(value) => {
                if was_lost {
                    eprintln!("Preisdatenbank: wieder erreichbar.");
                }
                Some(value)
            }
            Err(error) => {
                if !was_lost {
                    eprintln!(
                        "Preisdatenbank: nicht nutzbar, Skinwatch läuft ohne sie weiter. {}",
                        error.message
                    );
                }
                None
            }
        }
    }
}
