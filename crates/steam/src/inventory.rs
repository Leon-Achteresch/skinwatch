use std::collections::{HashMap, HashSet};
use std::time::Duration;

use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, TimeDelta, Utc, Weekday};
use serde_json::{Map, Value};
use skinwatch_core::http::{Http, HttpError};
use skinwatch_core::names::with_phase;
use skinwatch_core::types::{AppliedSticker, StickerSpot, UnixMs};
use skinwatch_core::unpacked_size;

use crate::SteamError;
use crate::catalog::Catalog;
use crate::certificate::Certificate;
use crate::profile::is_steam_id;

const COMMUNITY_URL: &str = "https://steamcommunity.com";
const IMAGE_URL: &str = "https://community.akamai.steamstatic.com/economy/image";
const PAGE_PAUSE: Duration = Duration::from_secs(20);
const MAX_PAGES: usize = 100;
const MAX_EXPORT_BYTES: usize = 32 * 1024 * 1024;
const MAX_EXPORT_UNPACKED: usize = 150_000_000;
const MAX_COUNT: u64 = 1_000_000;
const MAX_PAINT_SEED: u32 = 1_000;
const MAX_STICKERS: usize = 10;
const MAX_TITLE: usize = 200;
const MAX_NAME_TAG: usize = 200;
const MAX_ICON: usize = 500;
const MAX_ITEMS: usize = 5_000;
const INSPECT_URL: &str = "steam://run/730//+csgo_econ_action_preview%20";

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct OwnedItem {
    pub asset_id: String,
    pub name: String,
    pub image_url: Option<String>,
    pub quantity: u32,
    pub marketable: bool,
    pub tradable: bool,
    pub tradable_after: Option<UnixMs>,
    pub float_value: Option<f64>,
    pub paint_seed: Option<u32>,
    #[serde(default)]
    pub stickers: Vec<AppliedSticker>,
    #[serde(default)]
    pub charm: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name_tag: Option<String>,
    pub inspect_url: Option<String>,
}

impl OwnedItem {
    pub fn sticker_spots(&self) -> Vec<StickerSpot> {
        let hex = self.inspect_url.as_deref();
        let hex = hex.and_then(|url| url.strip_prefix(INSPECT_URL));
        let certificate = hex.and_then(Certificate::decode);
        let spots = certificate.map(|certificate| certificate.stickers);
        spots
            .filter(|spots| spots.len() == self.stickers.len())
            .unwrap_or_default()
    }
}

#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct OwnedItems {
    pub items: Vec<OwnedItem>,
    pub hidden_count: u32,
}

impl OwnedItems {
    pub fn keep_locked(&mut self, known: &OwnedItems, now: UnixMs) {
        let places: HashMap<_, _> = self
            .items
            .iter()
            .enumerate()
            .map(|(place, item)| (item.asset_id.clone(), place))
            .collect();
        let stack = |item: &OwnedItem| {
            let after = item.tradable_after.filter(|_| item.float_value.is_none())?;
            Some((item.name.clone(), after))
        };
        let stacks: HashSet<_> = self.items.iter().filter_map(stack).collect();
        let locked = known.items.iter();
        for item in locked.filter(|item| item.tradable_after.is_some_and(|at| at > now)) {
            if stack(item).is_some_and(|stack| stacks.contains(&stack)) {
                continue;
            }
            match places.get(&item.asset_id) {
                Some(place) => {
                    let new = &mut self.items[*place];
                    if !new.tradable && new.tradable_after.is_none() {
                        *new = item.clone();
                    }
                }
                None if self.items.len() < MAX_ITEMS => {
                    self.hidden_count = self.hidden_count.saturating_sub(item.quantity);
                    self.items.push(item.clone());
                }
                None => break,
            }
        }
    }
}

pub fn browser_url(steam_id: &str) -> String {
    page_url(COMMUNITY_URL, steam_id)
}

fn page_url(base: &str, steam_id: &str) -> String {
    format!("{base}/inventory/{steam_id}/730/2?l=english&count=2000")
}

pub async fn fetch(
    http: &Http,
    steam_id: &str,
    catalog: &Catalog,
) -> Result<OwnedItems, SteamError> {
    fetch_pages(http, COMMUNITY_URL, PAGE_PAUSE, steam_id, catalog).await
}

async fn fetch_pages(
    http: &Http,
    base: &str,
    pause: Duration,
    steam_id: &str,
    catalog: &Catalog,
) -> Result<OwnedItems, SteamError> {
    if !is_steam_id(steam_id) {
        return Err(SteamError::InvalidProfile);
    }
    let first_url = page_url(base, steam_id);
    let mut url = first_url.clone();
    let mut collector = Collector::new(catalog, Utc::now());
    let mut cursors = HashSet::new();
    for _ in 0..MAX_PAGES {
        let page: Map<String, Value> =
            http.get_json(&url, &[])
                .await
                .map_err(|error| match error {
                    HttpError::Denied(403) => SteamError::PrivateInventory,
                    other => other.into(),
                })?;
        collector
            .add(&page)
            .ok_or_else(|| unexpected("Steam liefert kein CS2-Inventar"))?;
        if number(page.get("more_items")) != Some(1) {
            return Ok(collector.finish());
        }
        let cursor = number(page.get("last_assetid"))
            .filter(|cursor| cursors.insert(*cursor))
            .ok_or_else(|| unexpected("Die nächste Inventarseite fehlt"))?;
        url = format!("{first_url}&start_assetid={cursor}");
        tokio::time::sleep(pause).await;
    }
    Err(unexpected("Das Inventar hat zu viele Seiten"))
}

fn unexpected(text: &str) -> SteamError {
    SteamError::Http(HttpError::Decode(text.into()))
}

pub fn parse_export(json: &str, catalog: &Catalog) -> Result<OwnedItems, SteamError> {
    parse_export_at(json, catalog, Utc::now()).ok_or(SteamError::InvalidInventory)
}

fn parse_export_at(json: &str, catalog: &Catalog, now: DateTime<Utc>) -> Option<OwnedItems> {
    let json = json.trim_start_matches('\u{feff}');
    let is_too_large =
        json.len() > MAX_EXPORT_BYTES || unpacked_size(json.as_bytes()) > MAX_EXPORT_UNPACKED;
    if is_too_large || json.trim().is_empty() {
        return None;
    }
    let mut collector = Collector::new(catalog, now);
    for document in serde_json::Deserializer::from_str(json).into_iter::<Map<String, Value>>() {
        collector.add(&document.ok()?)?;
    }
    Some(collector.finish())
}

struct Collector<'a> {
    catalog: &'a Catalog,
    now: DateTime<Utc>,
    items: Vec<OwnedItem>,
    asset_ids: HashSet<String>,
    stacks: HashMap<(String, bool, bool, Option<UnixMs>), usize>,
    total: u64,
}

impl<'a> Collector<'a> {
    fn new(catalog: &'a Catalog, now: DateTime<Utc>) -> Self {
        Self {
            catalog,
            now,
            items: Vec::new(),
            asset_ids: HashSet::new(),
            stacks: HashMap::new(),
            total: 0,
        }
    }

    fn add(&mut self, page: &Map<String, Value>) -> Option<()> {
        if number(page.get("success")) != Some(1) {
            return None;
        }
        let descriptions: HashMap<_, _> = rows(page.get("descriptions"))
            .iter()
            .filter_map(|row| Some(((text(row, "classid")?, text(row, "instanceid")?), row)))
            .collect();
        let properties: HashMap<_, _> = rows(page.get("asset_properties"))
            .iter()
            .filter_map(|row| Some((text(row, "assetid")?, rows(row.get("asset_properties")))))
            .collect();
        let assets = rows(page.get("assets"));
        let mut readable = assets.is_empty() || self.items.len() >= MAX_ITEMS;
        for asset in assets {
            if self.items.len() >= MAX_ITEMS {
                break;
            }
            let Some((item, stackable)) = self.read(asset, &descriptions, &properties) else {
                continue;
            };
            readable = true;
            if self.asset_ids.insert(item.asset_id.clone()) {
                self.push(item, stackable);
            }
        }
        let total = number(page.get("total_inventory_count")).filter(|total| *total <= MAX_COUNT);
        self.total = self.total.max(total.unwrap_or_default());
        readable.then_some(())
    }

    fn read(
        &self,
        asset: &Value,
        descriptions: &HashMap<(&str, &str), &Value>,
        properties: &HashMap<&str, &[Value]>,
    ) -> Option<(OwnedItem, bool)> {
        if number(asset.get("appid")) != Some(730)
            || !matches!(text(asset, "contextid")?, "2" | "16")
        {
            return None;
        }
        let asset_id = text(asset, "assetid")?;
        let quantity =
            number(asset.get("amount")).filter(|amount| (1..=MAX_COUNT).contains(amount))?;
        let description =
            descriptions.get(&(text(asset, "classid")?, text(asset, "instanceid")?))?;
        let plain_name = text(description, "market_hash_name")
            .filter(|name| (1..=MAX_TITLE).contains(&name.len()))?;
        let properties = properties.get(asset_id).copied().unwrap_or_default();
        let float_value = property(properties, 2, "float_value")
            .and_then(|float| float.parse::<f64>().ok())
            .filter(|float| (0.0..=1.0).contains(float));
        let paint_seed = property(properties, 1, "int_value")
            .and_then(|seed| seed.parse().ok())
            .filter(|seed| *seed <= MAX_PAINT_SEED);
        let certificate = genuine_certificate(asset_id, properties, float_value);
        let phase = certificate
            .as_ref()
            .and_then(|(_, certificate)| self.phase(certificate));
        let name = with_phase(plain_name, phase);
        let tradable = number(description.get("tradable")) == Some(1);
        let tradable_after = if tradable {
            None
        } else {
            rows(description.get("owner_descriptions"))
                .iter()
                .find_map(|line| unlock_time(text(line, "value")?, self.now))
        };
        let item = OwnedItem {
            asset_id: asset_id.to_owned(),
            image_url: text(description, "icon_url")
                .and_then(image_url)
                .or_else(|| self.catalog.get(&name)?.image_url),
            name,
            quantity: u32::try_from(quantity).ok()?,
            marketable: number(description.get("marketable")) == Some(1)
                || tradable_after.is_some(),
            tradable,
            tradable_after,
            float_value,
            paint_seed,
            stickers: stickers(description, certificate.as_ref()),
            charm: applied(description, "keychain_info").next(),
            name_tag: property(properties, 5, "string_value").and_then(name_tag),
            inspect_url: certificate
                .map(|(hex, _)| format!("{INSPECT_URL}{}", hex.to_ascii_uppercase())),
        };
        let stackable = number(description.get("commodity")) == Some(1) && float_value.is_none();
        Some((item, stackable))
    }

    fn phase(&self, certificate: &Certificate) -> Option<&'a str> {
        self.catalog.phase(
            certificate.defindex.try_into().ok()?,
            certificate.paint_index.try_into().ok()?,
        )
    }

    fn push(&mut self, item: OwnedItem, stackable: bool) {
        if stackable {
            let key = (
                item.name.clone(),
                item.marketable,
                item.tradable,
                item.tradable_after,
            );
            if let Some(index) = self.stacks.get(&key) {
                let quantity = &mut self.items[*index].quantity;
                *quantity = quantity.saturating_add(item.quantity);
                return;
            }
            self.stacks.insert(key, self.items.len());
        }
        self.items.push(item);
    }

    fn finish(self) -> OwnedItems {
        let hidden = self.total.saturating_sub(self.asset_ids.len() as u64);
        OwnedItems {
            items: self.items,
            hidden_count: u32::try_from(hidden).unwrap_or(u32::MAX),
        }
    }
}

fn applied<'v>(description: &'v Value, kind: &'v str) -> impl Iterator<Item = String> + 'v {
    rows(description.get("descriptions"))
        .iter()
        .filter(move |line| text(line, "name") == Some(kind))
        .filter_map(|line| text(line, "value"))
        .flat_map(|html| html.split("title=\"").skip(1))
        .filter_map(|rest| {
            let title = plain_text(rest.split_once('"')?.0);
            let (kind, name) = title.split_once(": ")?;
            let is_known = matches!(
                kind,
                "Sticker" | "Charm" | "Sticker Slab" | "Souvenir Charm"
            );
            (is_known && title.len() <= MAX_TITLE).then(|| format!("{kind} | {name}"))
        })
}

fn plain_text(html: &str) -> String {
    html.replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#039;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn stickers(description: &Value, certificate: Option<&(&str, Certificate)>) -> Vec<AppliedSticker> {
    let names: Vec<_> = applied(description, "sticker_info")
        .take(MAX_STICKERS)
        .collect();
    let spots = certificate.map_or(&[][..], |(_, certificate)| &certificate.stickers);
    let is_scraped = |index: usize| {
        if spots.len() == names.len() {
            spots[index].wear > 0.0
        } else {
            spots.iter().any(|spot| spot.wear > 0.0)
        }
    };
    let scraped: Vec<_> = (0..names.len()).map(is_scraped).collect();
    names
        .into_iter()
        .zip(scraped)
        .map(|(name, scraped)| AppliedSticker { name, scraped })
        .collect()
}

fn genuine_certificate<'v>(
    asset_id: &str,
    properties: &'v [Value],
    float_value: Option<f64>,
) -> Option<(&'v str, Certificate)> {
    let hex = property(properties, 6, "string_value")?;
    let certificate = Certificate::decode(hex)?;
    let seed = property(properties, 1, "int_value");
    let genuine = asset_id.parse() == Ok(certificate.item_id)
        && seed.is_none_or(|seed| seed.parse() == Ok(certificate.seed))
        && float_value.is_none_or(|float| certificate.wear() == Some(float as f32));
    genuine.then_some((hex, certificate))
}

fn rows(value: Option<&Value>) -> &[Value] {
    value
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

fn text<'v>(row: &'v Value, key: &str) -> Option<&'v str> {
    row.get(key)?.as_str()
}

fn number(value: Option<&Value>) -> Option<u64> {
    match value? {
        Value::Bool(flag) => Some(u64::from(*flag)),
        Value::String(text) => text.parse().ok(),
        other => other.as_u64(),
    }
}

fn property<'v>(properties: &'v [Value], id: u64, field: &str) -> Option<&'v str> {
    text(
        properties
            .iter()
            .find(|row| number(row.get("propertyid")) == Some(id))?,
        field,
    )
}

pub fn name_tag(text: &str) -> Option<String> {
    let text: String = text.chars().filter(|char| !char.is_control()).collect();
    let text = text.trim();
    (1..=MAX_NAME_TAG)
        .contains(&text.len())
        .then(|| text.to_owned())
}

pub fn image_url(icon: &str) -> Option<String> {
    let valid = (1..=MAX_ICON).contains(&icon.len())
        && icon
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    valid.then(|| format!("{IMAGE_URL}/{icon}/360fx360f"))
}

fn unlock_time(text: &str, now: DateTime<Utc>) -> Option<UnixMs> {
    let (_, date) = text
        .rsplit_once(" until ")
        .or_else(|| text.rsplit_once(" After "))?;
    let date = date.trim().trim_end_matches('.');
    let time = if let Some(rest) = date.strip_prefix("[date]") {
        DateTime::from_timestamp(rest.split_once("[/date]")?.0.parse().ok()?, 0)?
    } else if let Some(utc) = date.strip_suffix(" GMT") {
        NaiveDateTime::parse_from_str(utc, "%b %d, %Y (%H:%M:%S)")
            .ok()?
            .and_utc()
    } else {
        pacific_time(date, now)?
    };
    Some(time.timestamp_millis())
}

fn pacific_time(date: &str, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let parse = |text: &str, formats: [&str; 2]| {
        formats
            .iter()
            .find_map(|format| NaiveDateTime::parse_from_str(text, format).ok())
            .and_then(pacific_to_utc)
    };
    if let Some(time) = parse(date, ["%d %b, %Y @ %I:%M%P", "%b %d, %Y @ %I:%M%P"]) {
        return Some(time);
    }
    [now.year() + 1, now.year(), now.year() - 1]
        .into_iter()
        .find_map(|year| {
            parse(
                &format!("{year} {date}"),
                ["%Y %d %b @ %I:%M%P", "%Y %b %d @ %I:%M%P"],
            )
            .filter(|time| (-31..=10).contains(&(*time - now).num_days()))
        })
}

fn pacific_to_utc(local: NaiveDateTime) -> Option<DateTime<Utc>> {
    let sunday_at = |month, week, hour| {
        NaiveDate::from_weekday_of_month_opt(local.year(), month, Weekday::Sun, week)?
            .and_hms_opt(hour, 0, 0)
    };
    let hours = if local < sunday_at(3, 2, 2)? || local >= sunday_at(11, 1, 2)? {
        8
    } else if local >= sunday_at(3, 2, 3)? && local < sunday_at(11, 1, 1)? {
        7
    } else {
        return None;
    };
    Some(local.checked_add_signed(TimeDelta::hours(hours))?.and_utc())
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;
    use serde_json::json;
    use wiremock::matchers::{method, path, query_param, query_param_is_missing};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const CONTEXT_2: &str = include_str!("../fixtures/inventory_context2.json");
    const CONTEXT_16: &str = include_str!("../fixtures/inventory_context16_trade_protected.json");
    const EMPTY: &str = include_str!("../fixtures/inventory_empty.json");
    const STEAM_ID: &str = "76561197960287930";

    fn at(text: &str) -> DateTime<Utc> {
        text.parse().unwrap()
    }

    fn catalog() -> Catalog {
        Catalog::with_phases(&[(500, 419, "Phase 2")])
    }

    fn export(json: &str) -> Option<OwnedItems> {
        parse_export_at(json, &catalog(), at("2026-10-21T12:00:00Z"))
    }

    fn page(assets: &[(u64, &str)], extra: Value) -> Value {
        let mut page = json!({
            "success": 1,
            "total_inventory_count": assets.len(),
            "assets": assets.iter().map(|(id, class)| json!({
                "appid": 730, "contextid": "2", "assetid": id.to_string(), "classid": class, "instanceid": "0", "amount": "1"
            })).collect::<Vec<_>>(),
            "descriptions": [
                {"classid": "1", "instanceid": "0", "market_hash_name": "Fracture Case", "tradable": 1, "marketable": 1, "commodity": 1, "icon_url": "abc-_1"},
                {"classid": "2", "instanceid": "0", "market_hash_name": "2023 Service Medal", "tradable": 0, "marketable": 0, "commodity": 0, "icon_url": "../x"},
                {"classid": "3", "instanceid": "0", "market_hash_name": "★ Bayonet | Doppler (Factory New)", "tradable": 1, "marketable": 1, "commodity": 0},
            ],
        });
        page.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        page
    }

    fn certificate(item_id: u64, defindex: u64, paint_index: u64, wear: f32, seed: u64) -> String {
        let mut bytes = vec![0u8];
        for (field, value) in [
            (2, item_id),
            (3, defindex),
            (4, paint_index),
            (7, wear.to_bits().into()),
            (8, seed),
        ] {
            bytes.push(field << 3);
            let mut value: u64 = value;
            while value > 127 {
                bytes.push(value as u8 | 128);
                value >>= 7;
            }
            bytes.push(value as u8);
        }
        bytes.extend([0; 4]);
        hex::encode(bytes.iter().map(|byte| byte ^ 0x5a).collect::<Vec<_>>())
    }

    fn doppler(certificate: &str) -> OwnedItems {
        let properties = json!({"asset_properties": [{"assetid": "9", "asset_properties": [
            {"propertyid": 1, "int_value": "77"},
            {"propertyid": 2, "float_value": "0.0123399998992681503"},
            {"propertyid": 6, "string_value": certificate},
        ]}]});
        export(&page(&[(9, "3")], properties).to_string()).unwrap()
    }

    fn decorated(titles: &[&str], charm: Option<&str>, certificate: &str) -> OwnedItem {
        let html = |id: &str, titles: &[&str]| {
            let images = titles.iter().map(|title| {
                format!("<img width=64 height=48 src=\"https://cdn.steamstatic.com/a.png\" title=\"{title}\">")
            });
            let images: String = images.collect();
            format!(
                "<br><div id=\"{id}\"><center>{images}<br>{}</center></div>",
                titles.join(", ")
            )
        };
        let mut lines = vec![json!({"type": "html", "value": " ", "name": "blank"})];
        lines.push(json!({"value": html("sticker_info", titles), "name": "sticker_info"}));
        if let Some(charm) = charm {
            lines.push(json!({"value": html("keychain_info", &[charm]), "name": "keychain_info"}));
        }
        let mut page = page(
            &[(54_402_809_301, "1")],
            json!({"asset_properties": [
                {"assetid": "54402809301", "asset_properties": [
                    {"propertyid": 5, "string_value": " Der \"Boss\" ☠\n"},
                    {"propertyid": 6, "string_value": certificate},
                ]}
            ]}),
        );
        page["descriptions"][0] = json!({
            "classid": "1", "instanceid": "0", "market_hash_name": "AK-47 | Redline (Field-Tested)",
            "tradable": 1, "marketable": 1, "commodity": 0, "descriptions": lines,
        });
        export(&page.to_string()).unwrap().items.remove(0)
    }

    #[test]
    fn stickers_keep_their_names_and_scratches() {
        const SCRAPED: &str = "0010D5FBA3D5CA011807209A0228053004389CFDEFF10340BC02620A08001098081D00000000620A08011086151D28D63A3F620A080210A4101D00000000620A0803108D011D00000000728CF640";
        let titles = [
            "Sticker: G2 Esports (Holo) | MLG Columbus 2016",
            "Sticker: shox (Foil) | Boston 2018",
            "Sticker: Don&#39;t Worry, I&#39;m Pro",
            "Sticker: Epsilon eSports (Holo) | Cologne 2014",
        ];
        let item = decorated(&titles, Some("Charm: Lil&#39; Ava"), SCRAPED);
        let found: Vec<_> = item
            .stickers
            .iter()
            .map(|sticker| (sticker.name.as_str(), sticker.scraped))
            .collect();
        assert_eq!(
            found,
            [
                ("Sticker | G2 Esports (Holo) | MLG Columbus 2016", false),
                ("Sticker | shox (Foil) | Boston 2018", true),
                ("Sticker | Don't Worry, I'm Pro", false),
                ("Sticker | Epsilon eSports (Holo) | Cologne 2014", false),
            ]
        );
        assert_eq!(item.charm.as_deref(), Some("Charm | Lil' Ava"));
        assert_eq!(item.name_tag.as_deref(), Some("Der \"Boss\" ☠"));
        let slots: Vec<_> = item.sticker_spots().iter().map(|spot| spot.slot).collect();
        assert_eq!(slots, [0, 1, 2, 3]);
        let unsure = decorated(&titles[..2], None, SCRAPED);
        assert!(unsure.stickers.iter().all(|sticker| sticker.scraped));
        assert_eq!(unsure.charm, None);
        assert!(unsure.sticker_spots().is_empty());
        let clean = decorated(&titles, None, "");
        assert!(clean.stickers.iter().all(|sticker| !sticker.scraped));
        let unnamed = OwnedItem {
            name_tag: None,
            ..clean
        };
        let stored = serde_json::to_value(unnamed).unwrap();
        assert_eq!(stored.get("name_tag"), None);
        let foreign = decorated(&["Patch: X", "ohne", "Sticker: "], None, "");
        assert_eq!(foreign.stickers.len(), 1);
    }

    #[test]
    fn an_empty_or_endless_name_tag_is_none() {
        assert_eq!(name_tag(" \n\u{0} "), None);
        assert_eq!(name_tag(&"x".repeat(MAX_NAME_TAG + 1)), None);
    }

    #[test]
    fn reads_the_public_fixture() {
        let owned = export(CONTEXT_2).unwrap();
        assert_eq!(owned.hidden_count, 0);
        let names: Vec<_> = owned
            .items
            .iter()
            .map(|item| (item.name.as_str(), item.float_value))
            .collect();
        assert_eq!(
            names,
            [
                ("Dreams & Nightmares Case", None),
                (
                    "G3SG1 | Green Apple (Factory New)",
                    Some(0.066_143_810_749_053_96)
                )
            ]
        );
        assert!(
            owned
                .items
                .iter()
                .all(|item| item.tradable && item.marketable && item.tradable_after.is_none())
        );
    }

    #[test]
    fn reads_both_contexts_pasted_together() {
        let owned = export(&format!("\u{feff}{CONTEXT_2}\n{CONTEXT_16}{CONTEXT_2}")).unwrap();
        assert_eq!((owned.items.len(), owned.hidden_count), (3, 0));
        let locked = &owned.items[2];
        assert_eq!(
            (locked.name.as_str(), locked.tradable),
            ("AUG | Storm (Field-Tested)", false)
        );
        assert_eq!(
            locked.tradable_after,
            Some(at("2026-10-27T16:00:00Z").timestamp_millis())
        );
        assert!(locked.marketable);
    }

    #[test]
    fn locked_items_stay_until_steam_shows_them_to_everybody() {
        let both = export(&format!("{CONTEXT_2}\n{CONTEXT_16}")).unwrap();
        let ends = both.items[2].tradable_after.unwrap();
        let mut public = export(CONTEXT_2).unwrap();
        public.hidden_count = 3;

        let mut kept = public.clone();
        kept.keep_locked(&both, ends - 1);
        assert_eq!((&kept.items, kept.hidden_count), (&both.items, 2));
        kept.keep_locked(&both, ends - 1);
        assert_eq!((kept.items.len(), kept.hidden_count), (3, 2));

        let mut over = public.clone();
        over.keep_locked(&both, ends);
        assert_eq!(over, public);

        let mut undated = both.clone();
        undated.items[2].tradable_after = None;
        undated.items[2].marketable = false;
        undated.keep_locked(&both, ends - 1);
        assert_eq!(undated, both);

        let stack = |asset_id: &str, quantity| OwnedItem {
            asset_id: asset_id.into(),
            float_value: None,
            quantity,
            ..both.items[2].clone()
        };
        let known = OwnedItems {
            items: vec![stack("7", 3)],
            hidden_count: 0,
        };
        for first in ["7", "8"] {
            let mut grown = OwnedItems {
                items: vec![stack(first, 5)],
                hidden_count: 0,
            };
            let expected = grown.clone();
            grown.keep_locked(&known, ends - 1);
            assert_eq!(grown, expected);
        }

        let twins = OwnedItems {
            items: vec![stack("7", 1), stack("8", 1)],
            hidden_count: 0,
        };
        let mut none = OwnedItems::default();
        none.keep_locked(&twins, ends - 1);
        assert_eq!(none, twins);

        let mut free = both.clone();
        free.items[2].tradable = true;
        free.items[2].tradable_after = None;
        let expected = free.clone();
        free.keep_locked(&both, ends - 1);
        assert_eq!(free, expected);
    }

    #[test]
    fn counts_items_that_steam_hides() {
        let page = page(&[(1, "1"), (2, "2")], json!({"total_inventory_count": 8}));
        assert_eq!(export(&page.to_string()).unwrap().hidden_count, 6);
        assert_eq!(export(EMPTY).unwrap(), OwnedItems::default());
    }

    #[test]
    fn keeps_a_huge_inventory_short() {
        let many = |start: u64, count: u64| -> String {
            let assets: Vec<_> = (start..start + count).map(|id| (id, "2")).collect();
            page(&assets, json!({"total_inventory_count": 7_000})).to_string()
        };
        let pages = [many(0, 3_000), many(3_000, 3_000), many(6_000, 1_000)].concat();
        let owned = export(&pages).unwrap();
        assert_eq!((owned.items.len(), owned.hidden_count), (MAX_ITEMS, 2_000));
    }

    #[test]
    fn drops_names_and_pictures_that_are_too_long() {
        let mut page = page(&[(1, "1"), (2, "3")], json!({}));
        let long = "x".repeat(MAX_TITLE + 1);
        page["descriptions"][0]["market_hash_name"] = json!(long);
        page["descriptions"][2]["icon_url"] = json!("x".repeat(MAX_ICON + 1));
        let owned = export(&page.to_string()).unwrap();
        assert_eq!((owned.items.len(), owned.hidden_count), (1, 1));
        assert_eq!(owned.items[0].image_url, None);
        page["descriptions"][0]["market_hash_name"] = json!(long[1..]);
        page["descriptions"][2]["icon_url"] = json!("x".repeat(MAX_ICON));
        let owned = export(&page.to_string()).unwrap();
        assert_eq!((owned.items.len(), owned.hidden_count), (2, 0));
        assert!(owned.items[1].image_url.is_some());
    }

    #[test]
    fn stacks_commodities_and_keeps_medals_single() {
        let owned = export(&page(&[(1, "1"), (2, "2"), (3, "1"), (4, "2")], json!({})).to_string())
            .unwrap();
        let rows: Vec<_> = owned
            .items
            .iter()
            .map(|item| (item.name.as_str(), item.quantity, item.marketable))
            .collect();
        assert_eq!(
            rows,
            [
                ("Fracture Case", 2, true),
                ("2023 Service Medal", 1, false),
                ("2023 Service Medal", 1, false)
            ]
        );
        assert_eq!(owned.hidden_count, 0);
        assert_eq!(
            owned.items[0].image_url.as_deref(),
            Some("https://community.akamai.steamstatic.com/economy/image/abc-_1/360fx360f")
        );
        assert_eq!(owned.items[1].image_url, None);
    }

    #[test]
    fn names_the_doppler_phase_from_a_matching_certificate_only() {
        let genuine = doppler(&certificate(9, 500, 419, 0.01234, 77));
        assert_eq!(
            genuine.items[0].name,
            "★ Bayonet | Doppler Phase 2 (Factory New)"
        );
        for wrong in [
            certificate(8, 500, 419, 0.01234, 77),
            certificate(9, 500, 419, 0.01235, 77),
            certificate(9, 500, 419, 0.01234, 78),
            certificate(9, 500, 9999, 0.01234, 77),
            "CC".repeat(38),
        ] {
            assert_eq!(
                doppler(&wrong).items[0].name,
                "★ Bayonet | Doppler (Factory New)",
                "{wrong}"
            );
        }
    }

    #[test]
    fn links_to_the_game_only_with_a_genuine_certificate() {
        let hex = certificate(9, 500, 9_999, 0.01234, 77);
        let link = doppler(&hex).items.remove(0).inspect_url.unwrap();
        assert_eq!(
            link,
            format!(
                "steam://run/730//+csgo_econ_action_preview%20{}",
                hex.to_uppercase()
            )
        );
        for wrong in [
            certificate(8, 500, 419, 0.01234, 77),
            certificate(9, 500, 419, 0.01235, 77),
            certificate(9, 500, 419, 0.01234, 78),
            "CC".repeat(38),
            "zz".into(),
            String::new(),
        ] {
            assert_eq!(doppler(&wrong).items[0].inspect_url, None, "{wrong}");
        }
        let fixture = export(CONTEXT_2).unwrap();
        assert_eq!(fixture.items[0].inspect_url, None);
        assert!(fixture.items[1].inspect_url.is_some());
    }

    #[test]
    fn reads_only_possible_paint_seeds() {
        let seed = |value: Value| {
            let properties = json!({"asset_properties": [{"assetid": "9", "asset_properties": [
                {"propertyid": 1, "int_value": value},
            ]}]});
            let owned = export(&page(&[(9, "3")], properties).to_string()).unwrap();
            owned.items[0].paint_seed
        };
        assert_eq!(seed(json!("0")), Some(0));
        assert_eq!(seed(json!("1000")), Some(1_000));
        for wrong in ["1001", "-1", "4294967296", "7.5", "", "abc"] {
            assert_eq!(seed(json!(wrong)), None, "{wrong}");
        }
        assert_eq!(seed(Value::Null), None);
        assert_eq!(export(CONTEXT_2).unwrap().items[1].paint_seed, Some(355));
    }

    fn nested(count: usize) -> String {
        let layers = format!("{}0{},", "{\"\":".repeat(124), "}".repeat(124));
        format!("{{\"success\":1,\"a\":[{}0]}}", layers.repeat(count))
    }

    #[test]
    fn reads_an_export_as_large_as_an_upload_may_be() {
        assert!(export(&CONTEXT_2.repeat(6 * 1024 * 1024 / CONTEXT_2.len())).is_some());
        assert!(export(&nested(1_000)).is_some());
    }

    #[test]
    fn rejects_text_that_is_no_cs2_inventory() {
        let foreign = page(&[(1, "1")], json!({}))
            .to_string()
            .replace("\"appid\":730", "\"appid\":440");
        for text in [
            "",
            "  ",
            "null",
            "[]",
            "{}",
            "<html>",
            "{\"success\":0}",
            &CONTEXT_2[..CONTEXT_2.len() / 2],
            &format!("{CONTEXT_2} abc"),
            &foreign,
            &" ".repeat(MAX_EXPORT_BYTES + 1),
            &nested(10_000),
        ] {
            assert!(export(text).is_none(), "{}", &text[..text.len().min(80)]);
        }
        assert!(matches!(
            parse_export("null", &catalog()),
            Err(SteamError::InvalidInventory)
        ));
    }

    #[test]
    fn skips_single_broken_rows() {
        let mut page = page(&[(1, "1"), (2, "404"), (3, "2")], json!({}));
        page["assets"].as_array_mut().unwrap().push(json!("x"));
        page["assets"][2]["amount"] = json!("-1");
        let owned = export(&page.to_string()).unwrap();
        assert_eq!((owned.items.len(), owned.hidden_count), (1, 2));
    }

    #[test]
    fn reads_only_certain_unlock_dates() {
        let now = at("2026-12-29T12:00:00Z");
        let hold =
            "⇆ This item is trade-protected and cannot be consumed, modified, or transferred until";
        for (date, expected) in [
            ("Mar 28, 2026 (7:00:00) GMT", Some("2026-03-28T07:00:00Z")),
            ("30 Dec @ 9:00am", Some("2026-12-30T17:00:00Z")),
            ("Dec 30 @ 12:30pm", Some("2026-12-30T20:30:00Z")),
            ("2 Jan @ 12:00am", Some("2027-01-02T08:00:00Z")),
            ("2 Jan, 2027 @ 12:00am", Some("2027-01-02T08:00:00Z")),
            ("[date]1798956000[/date]", Some("2027-01-03T06:00:00Z")),
            ("20 Jan @ 9:00am", None),
            ("30 Feb @ 9:00am", None),
            ("30 Dez @ 9:00am", None),
            ("tomorrow", None),
            ("", None),
        ] {
            let expected = expected.map(|time| at(time).timestamp_millis());
            assert_eq!(
                unlock_time(&format!("{hold} {date}"), now),
                expected,
                "{date}"
            );
        }
        assert_eq!(unlock_time("30 Dec @ 9:00am", now), None);
    }

    #[test]
    fn follows_the_pacific_clock_changes() {
        for (local, expected) in [
            ("2026-03-08T01:59:00", Some("2026-03-08T09:59:00Z")),
            ("2026-03-08T02:30:00", None),
            ("2026-03-08T03:00:00", Some("2026-03-08T10:00:00Z")),
            ("2026-11-01T00:59:00", Some("2026-11-01T07:59:00Z")),
            ("2026-11-01T01:30:00", None),
            ("2026-11-01T02:00:00", Some("2026-11-01T10:00:00Z")),
        ] {
            assert_eq!(
                pacific_to_utc(local.parse().unwrap()),
                expected.map(at),
                "{local}"
            );
        }
    }

    async fn answer(response: ResponseTemplate) -> Result<OwnedItems, SteamError> {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(response)
            .expect(1)
            .mount(&server)
            .await;
        fetch_pages(
            &Http::default(),
            &server.uri(),
            Duration::ZERO,
            STEAM_ID,
            &catalog(),
        )
        .await
    }

    #[tokio::test]
    async fn loads_all_pages_with_a_pause_between_them() {
        let server = MockServer::start().await;
        let first = page(
            &[(1, "1"), (2, "2")],
            json!({"more_items": 1, "last_assetid": "2", "total_inventory_count": 5}),
        );
        let second = page(&[(3, "1")], json!({"total_inventory_count": 5}));
        let inventory = format!("/inventory/{STEAM_ID}/730/2");
        Mock::given(path(&inventory))
            .and(query_param("l", "english"))
            .and(query_param_is_missing("start_assetid"))
            .respond_with(ResponseTemplate::new(200).set_body_json(first))
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(path(&inventory))
            .and(query_param("start_assetid", "2"))
            .respond_with(ResponseTemplate::new(200).set_body_json(second))
            .expect(1)
            .mount(&server)
            .await;
        let started = std::time::Instant::now();
        let pause = Duration::from_millis(120);
        let owned = fetch_pages(&Http::default(), &server.uri(), pause, STEAM_ID, &catalog())
            .await
            .unwrap();
        assert!(started.elapsed() >= pause);
        assert_eq!(
            (
                owned.items.len(),
                owned.items[0].quantity,
                owned.hidden_count
            ),
            (2, 2, 2)
        );
    }

    #[tokio::test]
    async fn stops_when_the_next_page_is_missing_or_repeats() {
        let missing = page(&[(1, "1")], json!({"more_items": 1}));
        assert!(matches!(
            answer(ResponseTemplate::new(200).set_body_json(missing)).await,
            Err(SteamError::Http(HttpError::Decode(_)))
        ));
        let server = MockServer::start().await;
        let repeated = page(&[(1, "1")], json!({"more_items": 1, "last_assetid": "1"}));
        Mock::given(method("GET"))
            .respond_with(ResponseTemplate::new(200).set_body_json(repeated))
            .expect(2)
            .mount(&server)
            .await;
        let result = fetch_pages(
            &Http::default(),
            &server.uri(),
            Duration::ZERO,
            STEAM_ID,
            &catalog(),
        )
        .await;
        assert!(matches!(
            result,
            Err(SteamError::Http(HttpError::Decode(_)))
        ));
    }

    #[tokio::test]
    async fn tells_empty_private_limited_and_broken_answers_apart() {
        let body = |status, body: &str| ResponseTemplate::new(status).set_body_string(body);
        assert_eq!(
            answer(body(200, EMPTY)).await.unwrap(),
            OwnedItems::default()
        );
        assert!(matches!(
            answer(body(403, "")).await,
            Err(SteamError::PrivateInventory)
        ));
        assert!(matches!(
            answer(body(429, "null")).await,
            Err(SteamError::RateLimited)
        ));
        assert!(matches!(
            answer(body(500, "")).await,
            Err(SteamError::Http(HttpError::Status(500)))
        ));
        for broken in ["null", "[]", "{\"success\":1", "{\"success\":0}", ""] {
            assert!(
                matches!(
                    answer(body(200, broken)).await,
                    Err(SteamError::Http(HttpError::Decode(_)))
                ),
                "{broken}"
            );
        }
    }

    #[tokio::test]
    async fn refuses_ids_that_would_change_the_address() {
        let result = fetch(&Http::default(), "76561197960287930/../../x", &catalog()).await;
        assert!(matches!(result, Err(SteamError::InvalidProfile)));
        assert_eq!(
            browser_url(STEAM_ID),
            "https://steamcommunity.com/inventory/76561197960287930/730/2?l=english&count=2000"
        );
    }

    fn any_json() -> impl Strategy<Value = Value> {
        let keys = proptest::sample::select(vec![
            "success",
            "assets",
            "descriptions",
            "asset_properties",
            "owner_descriptions",
            "assetid",
            "classid",
            "instanceid",
            "appid",
            "contextid",
            "amount",
            "propertyid",
            "value",
            "market_hash_name",
        ]);
        let leaf = prop_oneof![
            Just(Value::Null),
            any::<bool>().prop_map(Value::from),
            any::<i64>().prop_map(Value::from),
            Just(json!(1)),
            Just(json!(730)),
            Just(json!("2")),
            ".{0,12}".prop_map(Value::from),
        ];
        leaf.prop_recursive(5, 80, 8, move |inner| {
            prop_oneof![
                proptest::collection::vec(inner.clone(), 0..5).prop_map(Value::from),
                proptest::collection::hash_map(keys.clone(), inner, 0..8).prop_map(|map| map
                    .into_iter()
                    .map(|(key, value)| (key.to_owned(), value))
                    .collect()),
            ]
        })
    }

    proptest! {
        #[test]
        fn random_documents_never_panic(value in any_json(), text in ".*", cut in 0..CONTEXT_16.len()) {
            export(&value.to_string());
            export(&text);
            export(&String::from_utf8_lossy(&CONTEXT_16.as_bytes()[..cut]));
        }

        #[test]
        fn random_dates_never_panic(text in ".*", day in 0..40u32, year in any::<i32>(), secs in any::<i64>()) {
            let now = at("2026-12-29T12:00:00Z");
            unlock_time(&format!("x until {text}"), now);
            unlock_time(&format!("x until {day} Dec, {year} @ 11:59pm"), now);
            unlock_time(&format!("x until Dec {day}, {year} (23:59:59) GMT"), now);
            unlock_time(&format!("x until [date]{secs}[/date]"), now);
        }
    }

    #[tokio::test]
    #[ignore = "asks Steam"]
    async fn live_inventory_request() {
        match fetch(&Http::default(), STEAM_ID, &Catalog::default()).await {
            Ok(owned) => println!(
                "{} Zeilen, {} verborgen",
                owned.items.len(),
                owned.hidden_count
            ),
            Err(error) => println!("{error:?}"),
        }
    }
}
