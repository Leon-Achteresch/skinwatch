use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use serde::Deserialize;
use serde_json::Value;
use skinwatch_core::http::HttpError;
use skinwatch_core::names::{split_phase, with_phase};
use skinwatch_core::rates::Rates;
use skinwatch_core::types::{
    AppliedSticker, FloatOrder, FloatPiece, FloatPieces, FloatQuery, StickerSpot, UnixMs,
};
use skinwatch_markets::encode;
use skinwatch_planner::specimen::Sale;
use skinwatch_steam::inventory::{image_url, name_tag};
use tokio::time::timeout;

use crate::schedule::{DAY, MINUTE};
use crate::state::View;
use crate::{Engine, EngineError};

pub const CSFLOAT_URL: &str = "https://csfloat.com/api/v1";
pub(crate) const MARKET: &str = "csfloat";
const PHOTOS: &str = "https://s.csfloat.com/m";
const STEAM_IMAGES: &str = "https://community.akamai.steamstatic.com/economy/image/";
const OFFERS_STAY: i64 = 5 * MINUTE;
const MOST_REMEMBERED: usize = 200;
const MOST_STICKERS: usize = 10;
const MAX_NAME: usize = 200;
const MAX_ID: usize = 20;
const MAX_PAINT_SEED: u32 = 1_000;
const PICTURE_LIMIT: Duration = Duration::from_secs(10);
const LARGEST_PICTURE: usize = 1024 * 1024;
const PICTURES_KEPT: usize = 200;
const PAUSE: Duration = Duration::from_secs(5 * 60);
const LONGEST_PAUSE: Duration = Duration::from_secs(60 * 60);
const OFFERS: &str = "listings?";
pub const PICTURES_AT_ONCE: usize = 8;

#[derive(Default)]
pub struct FloatMemory {
    answers: HashMap<String, (UnixMs, Rows)>,
    paused_until: HashMap<bool, UnixMs>,
}

type Rows = Arc<Vec<Row>>;

#[derive(Deserialize)]
#[serde(untagged)]
enum Answer {
    Page { data: Option<Vec<Value>> },
    List(Vec<Value>),
}

#[derive(Deserialize)]
pub(crate) struct Row {
    #[serde(default)]
    id: String,
    price: f64,
    #[serde(rename = "type")]
    kind: Option<String>,
    created_at: Option<String>,
    sold_at: Option<String>,
    reference: Option<Reference>,
    item: Item,
}

#[derive(Deserialize)]
struct Reference {
    base_price: Option<f64>,
    predicted_price: Option<f64>,
    float_factor: Option<f64>,
    #[serde(default)]
    keychain_price: f64,
    sticker_overpay: Option<Overpay>,
}

#[derive(Deserialize)]
struct Overpay {
    #[serde(default)]
    total_price: f64,
}

#[derive(Deserialize)]
struct Item {
    #[serde(default)]
    market_hash_name: String,
    phase: Option<String>,
    float_value: Option<f64>,
    paint_seed: Option<u32>,
    icon_url: Option<String>,
    cs2_screenshot_id: Option<String>,
    low_rank: Option<u32>,
    high_rank: Option<u32>,
    fade: Option<Fade>,
    blue_gem: Option<BlueGem>,
    #[serde(default)]
    stickers: Vec<Applied>,
    #[serde(default)]
    keychains: Vec<Applied>,
    custom_name: Option<String>,
}

#[derive(Deserialize)]
struct Fade {
    percentage: Option<f64>,
    rank: Option<u32>,
}

#[derive(Deserialize)]
struct BlueGem {
    playside_blue: Option<f64>,
    backside_blue: Option<f64>,
}

#[derive(Deserialize)]
struct Applied {
    #[serde(default)]
    name: String,
    icon_url: Option<String>,
    #[serde(default)]
    slot: u32,
    #[serde(default)]
    offset_x: f64,
    #[serde(default)]
    offset_y: f64,
    #[serde(default)]
    rotation: f64,
    #[serde(default)]
    wear: f64,
}

impl FloatMemory {
    pub fn get(
        &self,
        path: &str,
        stays: i64,
        since: UnixMs,
        now: UnixMs,
    ) -> Option<(UnixMs, Rows)> {
        let (at, rows) = self.answers.get(path)?;
        let is_known = (0..stays).contains(&(now - at)) && *at >= since;
        is_known.then(|| (*at, rows.clone()))
    }

    fn put(&mut self, path: String, rows: Rows, now: UnixMs) {
        let answers = &mut self.answers;
        answers.retain(|path, (at, _)| {
            let is_offer = path.starts_with(OFFERS);
            (0..if is_offer { OFFERS_STAY } else { DAY }).contains(&(now - *at))
        });
        let is_offer = path.starts_with(OFFERS);
        let alike = || {
            answers
                .iter()
                .filter(|(path, _)| path.starts_with(OFFERS) == is_offer)
        };
        if alike().count() >= MOST_REMEMBERED {
            let oldest = alike().min_by_key(|(_, (at, _))| *at);
            if let Some(path) = oldest.map(|(path, _)| path.clone()) {
                answers.remove(&path);
            }
        }
        answers.insert(path, (now, rows));
    }
}

impl Row {
    pub fn sale(&self) -> Option<Sale> {
        let reference = self.reference.as_ref()?;
        let stickers = reference.sticker_overpay.as_ref();
        Some(Sale {
            float_value: self.item.float_value?,
            float_factor: reference.float_factor?,
            price: self.price,
            base_price: reference.base_price?,
            stickers: stickers.map_or(0.0, |overpay| overpay.total_price),
            charm: reference.keychain_price,
        })
    }

    pub fn is_phase(&self, phase: Option<&str>) -> bool {
        phase.is_none() || self.item.phase.as_deref() == phase
    }
}

pub(crate) fn sales_path(name: &str) -> String {
    format!("history/{}/sales", encode(&split_phase(name).0))
}

fn offers_path(query: &FloatQuery, paint_index: Option<u32>, rates: &Rates) -> String {
    let order = match query.order {
        FloatOrder::LowestPrice => "lowest_price",
        FloatOrder::BestDeal => "best_deal",
        FloatOrder::LowestFloat => "lowest_float",
        FloatOrder::HighestFloat => "highest_float",
        FloatOrder::Newest => "most_recent",
    };
    let (name, phase) = split_phase(&query.name);
    let dollars = rates.rate("USD");
    let most = query.max_price_cents.zip(dollars);
    let most = most.map(|(cents, rate)| (cents as f64 * rate).ceil().to_string());
    let filters = [
        ("min_float", query.min_float.map(|float| float.to_string())),
        ("max_float", query.max_float.map(|float| float.to_string())),
        ("paint_seed", query.paint_seed.map(|seed| seed.to_string())),
        ("max_price", most),
        (
            "paint_index",
            phase.and(paint_index).map(|index| index.to_string()),
        ),
    ];
    let filters = filters
        .into_iter()
        .filter_map(|(name, value)| Some(format!("&{name}={}", value?)));
    format!(
        "{OFFERS}limit=50&type=buy_now&sort_by={order}&market_hash_name={}{}",
        encode(&name),
        filters.collect::<String>()
    )
}

fn is_valid(query: &FloatQuery) -> bool {
    let floats = [query.min_float, query.max_float];
    floats
        .iter()
        .flatten()
        .all(|float| (0.0..=1.0).contains(float))
        && query.min_float.unwrap_or(0.0) <= query.max_float.unwrap_or(1.0)
        && query.paint_seed.is_none_or(|seed| seed <= MAX_PAINT_SEED)
        && query.max_price_cents.is_none_or(|cents| cents > 0)
}

fn time(text: Option<&str>) -> Option<UnixMs> {
    let time = chrono::DateTime::parse_from_rfc3339(text?).ok()?;
    Some(time.timestamp_millis())
}

fn number(text: &str) -> Option<&str> {
    let is_number = (1..=MAX_ID).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit());
    is_number.then_some(text)
}

fn steam_image(icon: Option<&str>) -> Option<String> {
    let icon = icon?;
    let icon = icon.strip_prefix(STEAM_IMAGES).unwrap_or(icon);
    image_url(icon.split('/').next()?)
}

fn refused(error: &HttpError, with_key: bool) -> EngineError {
    match error {
        HttpError::Denied(_) if with_key => EngineError::new(
            "key_refused",
            "CSFloat lehnt den Schlüssel ab. Leg auf CSFloat einen neuen an und trag ihn ein.",
        ),
        HttpError::RateLimited { .. } => EngineError::new(
            "rate_limited",
            "CSFloat bremst gerade. Versuch es in ein paar Minuten noch einmal.",
        ),
        _ => EngineError::new(
            "offline",
            "CSFloat antwortet gerade nicht. Versuch es später noch einmal.",
        ),
    }
}

impl View {
    fn float_piece(&self, row: &Row, rates: &Rates) -> Option<FloatPiece> {
        let item = &row.item;
        let id = number(&row.id)?;
        let plain = &item.market_hash_name;
        let name = with_phase(plain, item.phase.as_deref());
        let euros = |dollar_cents: f64| rates.to_eur_cents(dollar_cents / 100.0, "USD");
        let known = |applied: &&Applied| (1..=MAX_NAME).contains(&applied.name.len());
        let applied: Vec<_> = item
            .stickers
            .iter()
            .filter(known)
            .take(MOST_STICKERS)
            .collect();
        let names: Vec<_> = applied
            .iter()
            .map(|sticker| AppliedSticker {
                name: sticker.name.clone(),
                scraped: sticker.wear > 0.0,
            })
            .collect();
        let spots: Vec<_> = applied
            .iter()
            .map(|sticker| StickerSpot {
                slot: sticker.slot,
                x: sticker.offset_x,
                y: sticker.offset_y,
                rotation: sticker.rotation,
                wear: sticker.wear,
            })
            .collect();
        let mut stickers = self.shown_stickers(&names, &spots);
        for (shown, sticker) in stickers.iter_mut().zip(&applied) {
            let own = || steam_image(sticker.icon_url.as_deref());
            shown.image_url = shown.image_url.take().or_else(own);
        }
        let charm = item.keychains.iter().find(known);
        let image = |name: &str, icon: Option<&str>| {
            self.item(name).image_url.or_else(|| steam_image(icon))
        };
        let photo = item.cs2_screenshot_id.as_deref().and_then(number);
        Some(FloatPiece {
            id: id.to_owned(),
            url: format!("https://csfloat.com/item/{id}"),
            price_cents: euros(row.price)?,
            usual_cents: row
                .reference
                .as_ref()
                .and_then(|reference| euros(reference.predicted_price?)),
            at: time(row.sold_at.as_deref().or(row.created_at.as_deref())),
            auction: row.kind.as_deref() == Some("auction"),
            float_value: item
                .float_value
                .filter(|float| (0.0..=1.0).contains(float))?,
            paint_seed: item.paint_seed,
            low_rank: item.low_rank,
            high_rank: item.high_rank,
            fade_percent: item.fade.as_ref().and_then(|fade| fade.percentage),
            fade_rank: item.fade.as_ref().and_then(|fade| fade.rank),
            blue_front_percent: item.blue_gem.as_ref().and_then(|blue| blue.playside_blue),
            blue_back_percent: item.blue_gem.as_ref().and_then(|blue| blue.backside_blue),
            image_url: image(&name, item.icon_url.as_deref()),
            photo_url: photo.map(|photo| format!("{PHOTOS}/{photo}/playside.png?v=2")),
            stickers,
            charm: charm.map(|charm| charm.name.clone()),
            charm_image_url: charm.and_then(|charm| image(&charm.name, charm.icon_url.as_deref())),
            name_tag: item.custom_name.as_deref().and_then(name_tag),
            name,
        })
    }
}

pub fn kind_of_picture(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => Some("image/webp"),
        _ => None,
    }
}

impl Engine {
    pub(crate) async fn ask_csfloat(
        &self,
        path: &str,
        key: Option<&str>,
    ) -> Result<(UnixMs, Rows), EngineError> {
        let with_key = key.is_some();
        let memory = self.prices().floats.lock().await;
        let paused_until = memory.paused_until.get(&with_key).copied();
        drop(memory);
        if paused_until.is_some_and(|until| self.now() < until) {
            return Err(refused(
                &HttpError::RateLimited { retry_after: None },
                with_key,
            ));
        }
        self.may_ask_csfloat()?;
        let url = format!("{}/{path}", self.csfloat_url);
        let key = key.map(|key| ("Authorization", key));
        let answer: Result<Answer, _> = self.http.get_json(&url, key.as_slice()).await;
        if let Err(HttpError::RateLimited { retry_after }) = &answer {
            let pause = retry_after.unwrap_or(PAUSE).min(LONGEST_PAUSE);
            let until = self.now() + pause.as_millis() as i64;
            let mut memory = self.prices().floats.lock().await;
            memory.paused_until.insert(with_key, until);
        }
        let answer = answer.map_err(|error| refused(&error, with_key))?;
        let (Answer::List(found) | Answer::Page { data: Some(found) }) = answer else {
            return Ok((self.now(), Rows::default()));
        };
        let any = !found.is_empty();
        let rows = found
            .into_iter()
            .filter_map(|row| serde_json::from_value(row).ok());
        let rows: Rows = Arc::new(rows.collect());
        if any && rows.is_empty() {
            return Err(refused(&HttpError::Decode(String::new()), false));
        }
        let now = self.now();
        let mut memory = self.prices().floats.lock().await;
        memory.put(path.to_owned(), rows.clone(), now);
        Ok((now, rows))
    }

    async fn pieces(
        &self,
        name: &str,
        (loaded_at, rows): (UnixMs, Rows),
    ) -> Result<FloatPieces, EngineError> {
        let rates = self.rates().await;
        if rates.rate("USD").is_none() {
            return Err(EngineError::new(
                "offline",
                "Der Dollar-Kurs fehlt gerade. Versuch es gleich noch einmal.",
            ));
        }
        let phase = split_phase(name).1;
        let view = self.state().view();
        self.compute(move || FloatPieces {
            pieces: rows
                .iter()
                .filter(|row| row.is_phase(phase))
                .filter_map(|row| view.float_piece(row, &rates))
                .collect(),
            loaded_at,
        })
        .await
    }

    pub async fn float_sales(&self, name: &str) -> Result<FloatPieces, EngineError> {
        self.check_known(name)?;
        let path = sales_path(name);
        let memory = self.prices().floats.lock().await;
        let known = memory.get(&path, DAY, 0, self.now());
        drop(memory);
        let rows = match known {
            Some(known) => known,
            None => self.ask_csfloat(&path, None).await?,
        };
        self.pieces(name, rows).await
    }

    pub async fn float_offers(&self, query: FloatQuery) -> Result<FloatPieces, EngineError> {
        self.check_known(&query.name)?;
        if !is_valid(&query) {
            return Err(EngineError::invalid("Diese Filter passen nicht."));
        }
        let key_id = self
            .prices()
            .market(MARKET, |market| market.key_id.clone())?;
        let Some(key) = self.prices().secret(key_id).await? else {
            return Err(EngineError::new(
                "needs_key",
                "Für einzelne Angebote braucht CSFloat einen kostenlosen Schlüssel.",
            ));
        };
        let details = self.state().catalog.details(&query.name);
        let paint_index = details.map(|details| details.paint_index);
        let path = offers_path(&query, paint_index, &*self.rates().await);
        let memory = self.prices().floats.lock().await;
        let known = memory.get(&path, OFFERS_STAY, 0, self.now());
        drop(memory);
        let rows = match known {
            Some(known) => known,
            None => self.ask_csfloat(&path, Some(&key)).await?,
        };
        self.pieces(&query.name, rows).await
    }

    pub async fn sticker_picture(&self, name: &str) -> Result<Vec<u8>, EngineError> {
        let unknown = || EngineError::new("not_found", "Dieses Bild gibt es nicht.");
        let item = self.state().catalog.get(name);
        let url = item
            .filter(|_| name.starts_with("Sticker | "))
            .and_then(|item| item.image_url)
            .ok_or_else(unknown)?;
        let main = self.prices();
        if let Some(picture) = main.pictures.lock().await.get(name) {
            return Ok(picture.clone());
        }
        self.may_ask_pictures()?;
        let loading = async {
            let _turn = main.picture_turns.acquire().await;
            self.http.get(&url, &[]).await
        };
        let loaded = timeout(PICTURE_LIMIT, loading).await;
        let picture = loaded.map_err(|_| unknown())?.map_err(|_| unknown())?.body;
        if picture.len() > LARGEST_PICTURE || kind_of_picture(&picture).is_none() {
            return Err(unknown());
        }
        let mut kept = main.pictures.lock().await;
        if kept.len() >= PICTURES_KEPT {
            kept.clear();
        }
        kept.insert(name.to_owned(), picture.clone());
        Ok(picture)
    }

    pub(crate) async fn forget_csfloat_pause(&self) {
        self.prices().floats.lock().await.paused_until.remove(&true);
    }

    pub(crate) fn check_known(&self, name: &str) -> Result<(), EngineError> {
        if self.state().knows(name) {
            return Ok(());
        }
        Err(EngineError::invalid("Diesen Skin kennt Skinwatch nicht."))
    }
}
