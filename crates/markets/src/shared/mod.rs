pub(crate) mod csgotrader;
mod cstrade;
mod swapgg;

use std::sync::Arc;

use crate::SharedMarket;

pub fn all() -> Vec<SharedMarket> {
    let mut markets: Vec<SharedMarket> = vec![
        Arc::new(cstrade::CsTrade),
        Arc::new(cstrade::CsTradeSwap),
        Arc::new(swapgg::SwapGg),
    ];
    markets.extend(csgotrader::MARKETS.map(|market| Arc::new(market) as SharedMarket));
    markets
}
