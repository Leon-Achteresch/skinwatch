use std::sync::Arc;

use async_trait::async_trait;
use skinwatch_core::names::market_hash_name;
use skinwatch_core::types::MarketKind::{PeerToPeer, Shop, TradeBot};
use skinwatch_core::types::{Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind};

use crate::{
    FetchContext, Market, MarketError, MarketQuote, SharedMarket, encode, market_info, unknown_fees,
};

#[derive(Clone, Copy)]
struct Link {
    id: &'static str,
    name: &'static str,
    homepage: &'static str,
    item: Option<fn(&str) -> String>,
    kind: MarketKind,
    can_sell: bool,
    can_buy: bool,
    germany: Option<bool>,
    note: &'static str,
    fees: fn() -> FeeProfile,
}

const SITE: Link = Link {
    id: "",
    name: "",
    homepage: "",
    item: None,
    kind: Shop,
    can_sell: true,
    can_buy: true,
    germany: None,
    note: "",
    fees: unknown_fees,
};

const LINKS: [Link; 20] = [
    Link {
        id: "uuskins",
        name: "UUSKINS",
        homepage: "https://www.uuskins.com/items",
        item: Some(|name| {
            format!(
                "https://www.uuskins.com/items/{}",
                hyphenated(&name.replace('★', "star").replace('™', ""))
            )
        }),
        kind: PeerToPeer,
        note: "Auszahlung laut Seite per Bank oder Krypto, für Deutschland nicht bestätigt.",
        ..SITE
    },
    Link {
        id: "haloskins",
        name: "HaloSkins",
        homepage: "https://www.haloskins.com/",
        kind: PeerToPeer,
        germany: Some(true),
        note: "Auszahlung nur in USDT und erst nach Ausweisprüfung per Video.",
        fees: haloskins_fees,
        ..SITE
    },
    Link {
        id: "trackly",
        name: "Trackly.gg",
        homepage: "https://trackly.gg/market",
        kind: PeerToPeer,
        note: "Auszahlung nach Deutschland nicht geprüft.",
        ..SITE
    },
    Link {
        id: "igxe",
        name: "IGXE",
        homepage: "https://www.igxe.cn/market/csgo",
        item: Some(|name| format!("https://www.igxe.cn/market/csgo?keyword={}", encode(name))),
        kind: PeerToPeer,
        germany: Some(false),
        note: "Chinesische Seite, aus Deutschland praktisch nicht nutzbar.",
        ..SITE
    },
    Link {
        id: "ecosteam",
        name: "ECOSteam",
        homepage: "https://www.ecosteam.cn/",
        kind: PeerToPeer,
        germany: Some(false),
        note: "Nur Chinesisch, Zahlung nur über Alipay oder WeChat.",
        ..SITE
    },
    Link {
        id: "lootfarm",
        name: "LOOT.Farm",
        homepage: "https://loot.farm/",
        item: Some(|name| format!("https://loot.farm/#skin=730_{}", encode(name))),
        kind: TradeBot,
        can_sell: false,
        note: "Preise sind Tauschwerte, keine Geldpreise. Keine Auszahlung.",
        fees: lootfarm_fees,
        ..SITE
    },
    Link {
        id: "skinsmonkey",
        name: "SkinsMonkey",
        homepage: "https://skinsmonkey.com/",
        item: Some(|name| format!("https://skinsmonkey.com/trade?q={}", encode(name))),
        kind: TradeBot,
        can_sell: false,
        note: "Nur Tausch gegen andere Skins, keine Auszahlung.",
        ..SITE
    },
    Link {
        id: "itradegg",
        name: "iTrade.gg",
        homepage: "https://itrade.gg/trade/csgo",
        kind: TradeBot,
        can_sell: false,
        note: "Handel war Ende Dezember 2026 wegen Wartung pausiert. Keine Auszahlung.",
        ..SITE
    },
    Link {
        id: "pirateswap",
        name: "PirateSwap",
        homepage: "https://pirateswap.com/store",
        kind: TradeBot,
        can_sell: false,
        note: "Bot-Lager. Ob Geld ausgezahlt wird, ist unklar.",
        ..SITE
    },
    Link {
        id: "swapgg",
        name: "Swap.gg",
        homepage: "https://swap.gg/",
        kind: TradeBot,
        germany: Some(true),
        note: "Geld per SEPA nur beim Sofortverkauf. Tauschguthaben ist nicht auszahlbar.",
        ..SITE
    },
    Link {
        id: "skinswap",
        name: "SkinSwap",
        homepage: "https://skinswap.com/",
        kind: TradeBot,
        note: "Bot-Ankauf 35 bis 40 % unter Marktwert, Auszahlung in Krypto.",
        ..SITE
    },
    Link {
        id: "skinvault",
        name: "Skinvault",
        homepage: "https://skinvault.gg/buy-csgo-skins",
        kind: TradeBot,
        note: "Banküberweisung wird genannt, für Deutschland nicht bestätigt.",
        ..SITE
    },
    Link {
        id: "skinplace",
        name: "SkinPlace",
        homepage: "https://skin.place/buy-cs2-skins",
        germany: Some(true),
        note: "Bot-Ankauf mit etwa 19 % Abschlag, Auszahlung per SEPA oder PayPal ab 5 USD.",
        ..SITE
    },
    Link {
        id: "balticskins",
        name: "BalticSkins",
        homepage: "https://balticskins.com/market",
        germany: Some(true),
        note: "Shop aus Litauen. Auszahlung per SEPA, PayPal oder Krypto.",
        ..SITE
    },
    Link {
        id: "skincashier",
        name: "SkinCashier",
        homepage: "https://skincashier.com/",
        can_buy: false,
        germany: Some(true),
        note: "Nur Ankauf. Auszahlung per PayPal (etwa 2 % Gebühr) oder Krypto.",
        ..SITE
    },
    Link {
        id: "skinsell",
        name: "SkinSell",
        homepage: "https://skinsell.gg/market",
        item: Some(|name| {
            format!(
                "https://skinsell.gg/market/{}",
                hyphenated(&name.to_lowercase().replace(['★', '™', '(', ')'], ""))
            )
        }),
        note: "Auszahlung nur in Krypto.",
        ..SITE
    },
    Link {
        id: "avanmarket",
        name: "Avan.market",
        homepage: "https://avan.market/en/market/cs",
        item: Some(|name| {
            format!(
                "https://avan.market/en/market/cs/{}",
                hyphenated(
                    &name
                        .to_lowercase()
                        .replace('™', "tm")
                        .replace(['(', ')'], "")
                )
            )
        }),
        note: "Schwerpunkt GUS-Länder, Auszahlung nach Deutschland unklar.",
        ..SITE
    },
    Link {
        id: "moonmarket",
        name: "Moon.Market",
        homepage: "https://moon.market/en/shop",
        item: Some(|name| format!("https://moon.market/en/shop/?item_name={}", encode(name))),
        note: "Schwerpunkt Russland, Auszahlung nach Deutschland unklar.",
        ..SITE
    },
    Link {
        id: "aimmarket",
        name: "Aim.Market",
        homepage: "https://aim.market/en/buy/csgo",
        note: "Schwerpunkt GUS-Länder, Auszahlung nach Deutschland unklar.",
        ..SITE
    },
    Link {
        id: "skinout",
        name: "SkinOut",
        homepage: "https://skinout.gg/en/market",
        note: "Schwerpunkt GUS-Länder, Auszahlung nach Deutschland unklar.",
        ..SITE
    },
];

fn hyphenated(name: &str) -> String {
    encode(
        &name
            .replace('|', " ")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join("-"),
    )
}

fn haloskins_fees() -> FeeProfile {
    FeeProfile {
        sell_bps: 300,
        confidence: Confidence::ThirdParty,
        source_url: Some("https://veriloot.gg/en/marketplaces/haloskins".into()),
        note: Some("Kosten und Mindestbetrag der USDT-Auszahlung sind nicht bekannt.".into()),
        ..unknown_fees()
    }
}

fn lootfarm_fees() -> FeeProfile {
    FeeProfile {
        sell_bps: 500,
        balance_reusable: true,
        payout_possible: false,
        confidence: Confidence::ThirdParty,
        source_url: Some("https://steamdb.com/en/markets/lootfarm".into()),
        note: Some("3 bis 4 % mit Abo.".into()),
        ..unknown_fees()
    }
}

#[async_trait]
impl Market for Link {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            can_sell: self.can_sell,
            can_buy: self.can_buy,
            usable_in_germany: self.germany,
            note: Some(self.note.into()),
            ..market_info(
                self.id,
                self.name,
                self.homepage,
                self.kind,
                MarketAccess::LinkOnly,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        let fees = (self.fees)();
        FeeProfile {
            payout_possible: fees.payout_possible && self.can_sell && self.germany != Some(false),
            ..fees
        }
    }

    fn item_url(&self, name: &str) -> String {
        self.item.map_or_else(
            || self.homepage.to_owned(),
            |item| item(&market_hash_name(name)),
        )
    }

    async fn fetch(&self, _context: &FetchContext<'_>) -> Result<Vec<MarketQuote>, MarketError> {
        Err(MarketError::LinkOnly)
    }
}

pub fn all() -> Vec<SharedMarket> {
    LINKS.map(|link| Arc::new(link) as SharedMarket).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(id: &str, name: &str) -> String {
        LINKS
            .iter()
            .find(|link| link.id == id)
            .unwrap()
            .item_url(name)
    }

    #[test]
    fn item_links_match_the_tested_addresses() {
        let redline = "AK-47 | Redline (Field-Tested)";
        let doppler = "★ StatTrak™ Karambit | Doppler Phase 2 (Factory New)";
        for (id, name, expected) in [
            (
                "igxe",
                redline,
                "https://www.igxe.cn/market/csgo?keyword=AK-47%20%7C%20Redline%20%28Field-Tested%29",
            ),
            (
                "uuskins",
                redline,
                "https://www.uuskins.com/items/AK-47-Redline-%28Field-Tested%29",
            ),
            (
                "avanmarket",
                doppler,
                "https://avan.market/en/market/cs/%E2%98%85-stattraktm-karambit-doppler-factory-new",
            ),
            (
                "skinsell",
                "StatTrak™ AK-47 | Redline (Field-Tested)",
                "https://skinsell.gg/market/stattrak-ak-47-redline-field-tested",
            ),
            ("haloskins", redline, "https://www.haloskins.com/"),
        ] {
            assert_eq!(link(id, name), expected);
        }
    }

    #[test]
    fn notes_fit_and_sites_without_cash_out_never_promise_one() {
        for link in LINKS {
            assert!(
                (1..=100).contains(&link.note.chars().count()),
                "{}",
                link.id
            );
            assert!(
                link.fees()
                    .note
                    .is_none_or(|note| note.chars().count() <= 160),
                "{}",
                link.id
            );
            assert!(link.can_sell || !link.fees().payout_possible, "{}", link.id);
        }
    }
}
