use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::parse_json;
use skinwatch_core::names::split_phase;
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    Confidence, FeeProfile, MarketAccess, MarketInfo, MarketKind, SellTier,
};

use super::{asks, one_by_one, phase, rows};
use crate::{
    Coverage, FetchContext, Market, MarketError, MarketQuote, encode, market_info, merge_cheapest,
    unknown_fees,
};

const API: &str = "https://skinbaron.de/api/v2";
const MAX_ITEMS: usize = 25;
const MAX_REQUESTS: usize = 40;
const PAUSE: Duration = Duration::from_millis(800);
const WEARS: [&str; 5] = [
    "Factory New",
    "Minimal Wear",
    "Field-Tested",
    "Well-Worn",
    "Battle-Scarred",
];

pub struct SkinBaron;

#[derive(Deserialize)]
struct Menu {
    nodes: Vec<Value>,
}

#[derive(Deserialize)]
struct Node {
    n: Label,
    #[serde(rename = "vId")]
    variant: Option<u64>,
    #[serde(default, rename = "c")]
    children: Vec<Value>,
}

#[derive(Deserialize)]
struct Label {
    en: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Answer {
    aggregated_meta_offers: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Row {
    #[serde(rename_all = "camelCase")]
    Single { single_offer: Offer },
    #[serde(rename_all = "camelCase")]
    Stack {
        variant: Variant,
        lowest_price: f64,
        number_of_offers: u32,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Variant {
    localized_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Offer {
    localized_name: String,
    localized_exterior_name: Option<String>,
    stat_trak_string: Option<String>,
    souvenir_string: Option<String>,
    doppler_class_name: Option<String>,
    item_price: f64,
    #[serde(default)]
    is_sold_and_paid: bool,
}

impl Offer {
    fn name(&self) -> String {
        let (star, rest) = match self.localized_name.strip_prefix("★ ") {
            Some(rest) => ("★ ", rest),
            None => ("", self.localized_name.as_str()),
        };
        let special = match (&self.stat_trak_string, &self.souvenir_string) {
            (Some(_), _) => "StatTrak™ ",
            (None, Some(_)) => "Souvenir ",
            (None, None) => "",
        };
        match self.localized_exterior_name.as_deref() {
            Some(wear) if rest.contains(" | ") && WEARS.contains(&wear) => {
                format!("{star}{special}{rest} ({wear})")
            }
            _ => format!("{star}{special}{rest}"),
        }
    }
}

fn parse(body: &[u8], rates: &Rates) -> Result<Vec<MarketQuote>, MarketError> {
    let answer: Answer = parse_json(body)?;
    let quotes = rows::<Row>(answer.aggregated_meta_offers).filter_map(|row| match row {
        Row::Single {
            single_offer: offer,
        } if !offer.is_sold_and_paid => {
            let phase = offer
                .doppler_class_name
                .as_deref()
                .and_then(|class| phase(class.rsplit('-').next()?));
            Some(asks(
                &offer.name(),
                phase,
                rates.to_eur_cents(offer.item_price, "EUR")?,
                Some(1),
            ))
        }
        Row::Stack {
            variant,
            lowest_price,
            number_of_offers,
        } if number_of_offers > 0 => {
            let cents = rates.to_eur_cents(lowest_price, "EUR")?;
            Some(asks(
                &variant.localized_name,
                None,
                cents,
                Some(number_of_offers),
            ))
        }
        _ => None,
    });
    Ok(merge_cheapest(quotes.flatten()))
}

fn parse_menu(body: &[u8]) -> Result<Vec<(String, u64)>, MarketError> {
    let mut variants = Vec::new();
    collect("", parse_json::<Menu>(body)?.nodes, &mut variants);
    if variants.is_empty() {
        Err(MarketError::Empty)
    } else {
        Ok(variants)
    }
}

fn collect(parent: &str, nodes: Vec<Value>, variants: &mut Vec<(String, u64)>) {
    for Node {
        n: Label { en: name },
        variant,
        children,
    } in rows(nodes)
    {
        if let Some(id) = variant {
            let complete = name.contains(" | ") || name.starts_with('★') || name == parent;
            let full = match parent {
                _ if complete => name.trim_start_matches("★ ").to_owned(),
                "Zeus" => format!("Zeus x27 | {name}"),
                _ => format!("{parent} | {name}"),
            };
            variants.push((full, id));
        }
        collect(&name, children, variants);
    }
}

fn base_name(name: &str) -> (String, Option<usize>) {
    let wear = WEARS
        .iter()
        .position(|wear| name.ends_with(&format!(" ({wear})")));
    let base = wear.map_or(name, |index| &name[..name.len() - WEARS[index].len() - 3]);
    let base = base
        .trim_start_matches("★ ")
        .trim_start_matches("StatTrak™ ")
        .trim_start_matches("Souvenir ");
    (base.to_owned(), wear)
}

fn searches(variants: &[(String, u64)], name: &str) -> Vec<String> {
    let (base, wear) = base_name(name);
    let mut filter = wear.map(|index| format!("&wf={index}")).unwrap_or_default();
    if name.contains("StatTrak™") {
        filter.push_str("&statTrak=true");
    } else if name.starts_with("Souvenir ") {
        filter.push_str("&souvenir=true");
    }
    let known: Vec<_> = variants
        .iter()
        .filter(|(variant, _)| *variant == base || split_phase(variant).0 == base)
        .map(|(_, id)| format!("variantId={id}{filter}"))
        .collect();
    if known.is_empty() {
        vec![format!("str={}{filter}", encode(&base))]
    } else {
        known
    }
}

async fn fetch_from(
    api: &str,
    context: &FetchContext<'_>,
    pause: Duration,
) -> Result<Vec<MarketQuote>, MarketError> {
    let variants = parse_menu(
        &context
            .http
            .get(&format!("{api}/Menu/Load?appId=730"), &[])
            .await?
            .body,
    )?;
    let queries = context
        .wanted
        .iter()
        .take(MAX_ITEMS)
        .flat_map(|name| searches(&variants, name))
        .take(MAX_REQUESTS);
    let urls = queries
        .map(|query| format!("{api}/Browsing/FilterOffers?appId=730&language=en&sort=CF&otherCurrency=EUR&page=1&{query}"))
        .collect();
    one_by_one(context, urls, pause, |body| parse(body, context.rates)).await
}

#[async_trait]
impl Market for SkinBaron {
    fn info(&self) -> MarketInfo {
        MarketInfo {
            note: Some("Undokumentierte Abfrage der Webseite. Preise nur für deine Skins.".into()),
            ..market_info(
                "skinbaron",
                "SkinBaron",
                "https://skinbaron.de",
                MarketKind::PeerToPeer,
                MarketAccess::Public,
            )
        }
    }

    fn fees(&self) -> FeeProfile {
        FeeProfile {
            sell_bps: 1500,
            sell_tiers: vec![SellTier { from_cents: 99_900, bps: 200 }],
            payout_min_cents: 500,
            balance_reusable: true,
            confidence: Confidence::Official,
            source_url: Some("https://skinbaron.de/en/help".into()),
            note: Some(
                "8 % statt 15 % mit Code ILOVESKINS bis 31.12.2026. Keine Käufergebühr seit 24.12.2026 laut Blog, die Preisliste zeigt noch die alte. SEPA ist gratis."
                    .into(),
            ),
            ..unknown_fees()
        }
    }

    fn item_url(&self, name: &str) -> String {
        let (base, _) = base_name(&split_phase(name).0);
        format!("https://skinbaron.de/en/csgo?str={}&sort=PA", encode(&base))
    }

    fn coverage(&self) -> Coverage {
        Coverage::WantedOnly {
            max_items: MAX_ITEMS,
        }
    }

    fn min_interval(&self) -> Duration {
        Duration::from_secs(900)
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Result<Vec<MarketQuote>, MarketError> {
        fetch_from(API, context, PAUSE).await
    }
}

#[cfg(test)]
mod tests {
    use skinwatch_core::http::Http;
    use wiremock::matchers::{path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::super::testing::{REDLINE, find, live, rates};
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../fixtures/skinbaron.json");
    const MENU: &[u8] = include_bytes!("../../fixtures/skinbaronmenu.json");

    #[test]
    fn builds_steam_names_from_the_parts() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(
            *find(&quotes, REDLINE),
            MarketQuote::ask(REDLINE, 3999, Some(1))
        );
        assert_eq!(
            find(&quotes, "StatTrak™ AK-47 | Redline (Minimal Wear)").ask_cents,
            Some(23_465)
        );
        for name in [
            "★ Karambit | Doppler Phase 2 (Factory New)",
            "★ Karambit | Doppler (Factory New)",
        ] {
            assert_eq!(
                *find(&quotes, name),
                MarketQuote::ask(name, 143_561, Some(2))
            );
        }
        assert_eq!(
            find(
                &quotes,
                "★ StatTrak™ Karambit | Doppler Phase 2 (Factory New)"
            )
            .ask_cents,
            Some(136_587)
        );
    }

    #[test]
    fn sold_and_broken_rows_are_skipped() {
        let quotes = parse(FIXTURE, &rates()).unwrap();
        assert_eq!(
            find(&quotes, "AK-47 | Redline (Well-Worn)").ask_cents,
            Some(1791)
        );
        assert_eq!(quotes.len(), 12);
        assert!(matches!(parse(b"{}", &rates()), Err(MarketError::Http(_))));
    }

    #[test]
    fn stacked_items_use_the_lowest_price() {
        let body = br#"{"aggregatedMetaOffers":[
            {"variant":{"localizedName":"Fracture Case"},"lowestPrice":0.31,"numberOfOffers":900},
            {"variant":{"localizedName":"Clutch Case"},"lowestPrice":0.31,"numberOfOffers":0}
        ]}"#;
        assert_eq!(
            parse(body, &rates()).unwrap(),
            vec![MarketQuote::ask("Fracture Case", 31, Some(900))]
        );
    }

    #[test]
    fn the_menu_gives_the_number_of_every_skin() {
        let variants = parse_menu(MENU).unwrap();
        for (name, id) in [
            ("AK-47 | Redline", 38868),
            ("Karambit | Doppler Phase 2", 39408),
            ("Karambit", 40668),
            ("Classic Knife", 77895),
            ("Zeus x27 | Olympus", 106_850),
            ("1st Lieutenant Farlow | SWAT", 91_552),
            ("Charm | Big Brain", 109_879),
        ] {
            assert!(variants.contains(&(name.into(), id)), "{name}");
        }
        assert!(matches!(
            parse_menu(br#"{"nodes":[]}"#),
            Err(MarketError::Empty)
        ));
    }

    #[test]
    fn searches_by_number_and_falls_back_to_the_name() {
        let variants = parse_menu(MENU).unwrap();
        for (name, expected) in [
            (
                "★ Karambit | Doppler Phase 2 (Factory New)",
                vec!["variantId=39408&wf=0"],
            ),
            (
                "★ StatTrak™ Karambit | Doppler (Factory New)",
                vec![
                    "variantId=39407&wf=0&statTrak=true",
                    "variantId=39408&wf=0&statTrak=true",
                ],
            ),
            (
                "Souvenir AK-47 | Redline (Field-Tested)",
                vec!["variantId=38868&wf=2&souvenir=true"],
            ),
            ("★ Karambit", vec!["variantId=40668"]),
            ("Fracture Case", vec!["str=Fracture%20Case"]),
        ] {
            assert_eq!(searches(&variants, name), expected, "{name}");
        }
    }

    #[test]
    fn links_search_without_wear_and_phase() {
        let link = SkinBaron.item_url("★ StatTrak™ Karambit | Doppler Phase 2 (Factory New)");
        assert_eq!(
            link,
            "https://skinbaron.de/en/csgo?str=Karambit%20%7C%20Doppler&sort=PA"
        );
    }

    #[tokio::test]
    async fn returns_only_what_was_asked_for() {
        let server = MockServer::start().await;
        Mock::given(path("/Menu/Load"))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(MENU))
            .mount(&server)
            .await;
        Mock::given(path("/Browsing/FilterOffers"))
            .and(query_param("variantId", "39408"))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(FIXTURE))
            .expect(1)
            .mount(&server)
            .await;
        let name = "★ Karambit | Doppler Phase 2 (Factory New)";
        let (http, rates, wanted) = (Http::default(), rates(), [name.to_owned()]);
        let context = FetchContext {
            http: &http,
            rates: &rates,
            key: None,
            wanted: &wanted,
        };
        let quotes = fetch_from(&server.uri(), &context, Duration::ZERO)
            .await
            .unwrap();
        assert_eq!(quotes, vec![MarketQuote::ask(name, 143_561, Some(2))]);
    }

    #[tokio::test]
    #[ignore = "fragt SkinBaron ab"]
    async fn live_skinbaron() {
        live(
            SkinBaron,
            &[
                REDLINE,
                "Fracture Case",
                "StatTrak™ AK-47 | Redline (Field-Tested)",
                "★ Karambit",
            ],
        )
        .await;
    }
}
