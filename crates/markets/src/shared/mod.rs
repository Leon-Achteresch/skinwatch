pub(crate) mod csgotrader;
mod cstrade;

use std::sync::Arc;

use crate::SharedMarket;

pub fn all() -> Vec<SharedMarket> {
    let mut markets: Vec<SharedMarket> = vec![Arc::new(cstrade::CsTrade)];
    markets.extend(csgotrader::MARKETS.map(|market| Arc::new(market) as SharedMarket));
    markets
}
