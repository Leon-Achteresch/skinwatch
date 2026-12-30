use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use serde::de::{DeserializeOwned, IgnoredAny};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use skinwatch_core::http::{Http, HttpError, parse_json};
use skinwatch_core::names::{PHASES, family_names, split_name, unpriced_variant, with_phase};
use skinwatch_core::types::{CatalogItem, Edition, SkinDetails, SkinSource, SkinVariant};
use url::Url;

mod families;

pub use families::{CASE_COLORS, Family};

const BASE_URL: &str = "https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en";
const MIN_ENTRIES: usize = 20_000;

const FILES: [[(&str, &str); 3]; 4] = [
    [
        ("skins_not_grouped", "Skin"),
        ("stickers", "Sticker"),
        ("sticker_slabs", "Sticker-Slab"),
    ],
    [
        ("crates", "Behälter"),
        ("graffiti", "Graffiti"),
        ("highlights", "Souvenir-Anhänger"),
    ],
    [
        ("collectibles", "Sammlerstück"),
        ("music_kits", "Musik-Kit"),
        ("agents", "Agent"),
    ],
    [
        ("patches", "Aufnäher"),
        ("keychains", "Anhänger"),
        ("keys", "Schlüssel"),
    ],
];

const WEAPON_CATEGORIES: [(&str, &str); 7] = [
    ("Knives", "Messer"),
    ("Gloves", "Handschuhe"),
    ("Rifles", "Gewehr"),
    ("Pistols", "Pistole"),
    ("SMGs", "Maschinenpistole"),
    ("Heavy", "Schwere Waffe"),
    ("Equipment", "Ausrüstung"),
];

const WEARS: [&str; 5] = [
    " factory new ",
    " minimal wear ",
    " fieldtested ",
    " wellworn ",
    " battlescarred ",
];

type Phase = (u32, u32, String);
type Rank = (Reverse<u32>, u8, bool, usize, usize, usize);

#[derive(Debug, Default)]
pub struct Catalog {
    entries: Vec<Entry>,
    phases: Vec<Phase>,
    skins: BTreeMap<String, Paint>,
    bare: BTreeMap<String, Origin>,
    sources: Vec<SkinSource>,
}

#[derive(Debug)]
struct Entry {
    item: CatalogItem,
    text: String,
    compact: String,
    kind: u8,
    stattrak: bool,
    souvenir: bool,
    words: usize,
    group: usize,
    wear: usize,
}

#[derive(Serialize, Deserialize)]
struct Slim {
    items: Vec<CatalogItem>,
    phases: Vec<Phase>,
    #[serde(default)]
    skins: BTreeMap<String, Paint>,
    #[serde(default)]
    bare: BTreeMap<String, Origin>,
    #[serde(default)]
    sources: Vec<SkinSource>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Paint {
    min_float: f64,
    max_float: f64,
    paint_index: u32,
    #[serde(flatten)]
    origin: Origin,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
struct Origin {
    collections: Vec<usize>,
    crates: Vec<usize>,
}

#[derive(Default)]
struct Origins {
    skins: HashMap<String, Origin>,
    sources: Vec<SkinSource>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Lenient<T> {
    Row(T),
    Broken(IgnoredAny),
}

#[derive(Deserialize)]
struct ApiRow {
    market_hash_name: Option<String>,
    image: Option<String>,
    rarity: Option<ApiRarity>,
    category: Option<ApiCategory>,
    weapon: Option<ApiWeapon>,
    paint_index: Option<String>,
    phase: Option<String>,
    skin_id: Option<Value>,
    min_float: Option<Value>,
    max_float: Option<Value>,
}

#[derive(Deserialize)]
struct ApiSkin {
    id: String,
    collections: Option<Vec<ApiSource>>,
    crates: Option<Vec<ApiSource>>,
}

#[derive(Deserialize)]
struct ApiSource {
    name: String,
    image: Option<String>,
}

#[derive(Deserialize)]
struct ApiRarity {
    color: Option<String>,
}

#[derive(Deserialize)]
struct ApiCategory {
    name: Option<String>,
}

#[derive(Deserialize)]
struct ApiWeapon {
    weapon_id: Option<u32>,
}

struct SlimRow {
    item: CatalogItem,
    phase: Option<Phase>,
    skin_id: Option<String>,
    paint: Option<Paint>,
}

impl Catalog {
    pub fn load(file: &Path) -> std::io::Result<Self> {
        let slim: Slim = serde_json::from_slice(&std::fs::read(file)?)?;
        Ok(slim.into())
    }

    pub async fn download(http: &Http, file: &Path) -> Result<Self, HttpError> {
        Self::download_from(http, BASE_URL, file).await
    }

    async fn download_from(http: &Http, base: &str, file: &Path) -> Result<Self, HttpError> {
        let mut rows = Vec::new();
        for [first, second, third] in FILES {
            let (first, second, third) = tokio::try_join!(
                load_rows(http, base, first),
                load_rows(http, base, second),
                load_rows(http, base, third)
            )?;
            rows.extend(first.into_iter().chain(second).chain(third));
        }
        let origins = load_origins(http, base).await.unwrap_or_default();
        let file = file.to_owned();
        blocking(move || {
            let slim = Slim::from_rows(rows, origins);
            if slim.items.len() < MIN_ENTRIES {
                return Err(HttpError::Decode(format!(
                    "Der Katalog hat nur {} Einträge",
                    slim.items.len()
                )));
            }
            slim.write(&file).map_err(|_| {
                HttpError::Decode("Der Katalog konnte nicht gespeichert werden".into())
            })?;
            Ok(slim.into())
        })
        .await
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn get(&self, name: &str) -> Option<CatalogItem> {
        let index = self
            .entries
            .binary_search_by(|entry| entry.item.name.as_str().cmp(name))
            .ok()?;
        Some(self.entries[index].item.clone())
    }

    pub fn has_details(&self) -> bool {
        !self.skins.is_empty()
    }

    pub fn has_contents(&self) -> bool {
        !self.bare.is_empty()
    }

    pub fn details(&self, name: &str) -> Option<SkinDetails> {
        let name = split_name(name);
        let paint = self.skins.get(&with_phase(&name.family, name.phase))?;
        let named = |sources: &[usize]| {
            let known = sources.iter().filter_map(|index| self.sources.get(*index));
            known.cloned().collect()
        };
        Some(SkinDetails {
            min_float: paint.min_float,
            max_float: paint.max_float,
            paint_index: paint.paint_index,
            collections: named(&paint.origin.collections),
            crates: named(&paint.origin.crates),
        })
    }

    pub fn worn(&self, weapon: &str, paint_index: u32, wear: &str) -> Option<CatalogItem> {
        let weapons = [weapon.to_owned(), format!("★ {weapon}")];
        if paint_index == 0 {
            return weapons.iter().find_map(|name| self.get(name));
        }
        let found = weapons.iter().find_map(|weapon| {
            let start = format!("{weapon} | ");
            let own = self.skins.range(start.clone()..);
            own.take_while(|(name, _)| name.starts_with(&start))
                .filter(|(_, paint)| paint.paint_index == paint_index)
                .map(|(name, _)| split_name(name))
                .max_by_key(|name| name.phase.is_some())
        })?;
        let exact = with_phase(&format!("{} ({wear})", found.family), found.phase);
        self.get(&exact).or_else(|| {
            let others = family_names(&found.family);
            others.iter().find_map(|name| self.get(name))
        })
    }

    pub fn variants(&self, item: &CatalogItem) -> Vec<SkinVariant> {
        let names = family_names(&split_name(&item.name).family);
        let known = names.iter().filter_map(|name| self.get(name));
        let variants: Vec<_> = known.map(unpriced_variant).collect();
        if variants.iter().any(|variant| variant.item == *item) {
            variants
        } else {
            vec![unpriced_variant(item.clone())]
        }
    }

    pub fn search(&self, query: &str, limit: usize) -> Vec<CatalogItem> {
        let mut hits = self.matches(query);
        if limit < hits.len() {
            hits.select_nth_unstable_by_key(limit, |(rank, _)| *rank);
            hits.truncate(limit);
        }
        hits.sort_by_key(|(rank, _)| *rank);
        hits.into_iter()
            .map(|(_, entry)| entry.item.clone())
            .collect()
    }

    pub fn search_skins(
        &self,
        query: &str,
        limit: usize,
    ) -> Vec<(Vec<CatalogItem>, Vec<SkinVariant>)> {
        let mut hits = self.matches(query);
        hits.sort_unstable_by_key(|(rank, _)| *rank);
        let same_but_wear =
            |(a, _): &(Rank, &Entry), (b, _): &(Rank, &Entry)| (a.0, a.4) == (b.0, b.4);
        let mut seen = HashSet::new();
        hits.chunk_by(same_but_wear)
            .filter_map(|matched| {
                let ((_, _, unwanted, ..), entry) = matched[0];
                let name = split_name(&entry.item.name);
                let edition = name.edition;
                if !seen.insert((name.family, edition)) {
                    return None;
                }
                let mut variants = self.variants(&entry.item);
                let has_plain = variants[0].edition == Edition::Normal;
                if unwanted && edition != Edition::Normal && has_plain {
                    return None;
                }
                variants.retain(|variant| variant.edition == edition);
                let matched = matched.iter().map(|(_, entry)| entry.item.clone());
                Some((matched.collect(), variants))
            })
            .take(limit)
            .collect()
    }

    pub fn families(&self, wanted: impl Fn(&CatalogItem) -> bool) -> Vec<Vec<SkinVariant>> {
        let mut seen = HashSet::new();
        self.entries
            .iter()
            .map(|entry| &entry.item)
            .filter(|item| wanted(item) && seen.insert(split_name(&item.name).family))
            .map(|item| self.variants(item))
            .collect()
    }

    fn matches(&self, query: &str) -> Vec<(Rank, &Entry)> {
        let text = searchable(query);
        let terms: Vec<Term> = text.split_whitespace().map(Term::new).collect();
        if terms.is_empty() {
            return Vec::new();
        }
        let asks_for = |word: &str| {
            terms
                .iter()
                .any(|term| term.word().len() > 1 && word.starts_with(term.word()))
        };
        let (stattrak, souvenir) = (asks_for("stattrak"), asks_for("souvenir"));
        self.entries
            .iter()
            .filter_map(|entry| {
                let score = terms
                    .iter()
                    .map(|term| term.score(entry))
                    .sum::<Option<u32>>()?;
                let unwanted = (entry.stattrak && !stattrak) || (entry.souvenir && !souvenir);
                Some((
                    (
                        Reverse(score),
                        entry.kind,
                        unwanted,
                        entry.words,
                        entry.group,
                        entry.wear,
                    ),
                    entry,
                ))
            })
            .collect()
    }

    pub fn phase(&self, defindex: u32, paint_index: u32) -> Option<&str> {
        self.phases
            .iter()
            .find(|(weapon, paint, _)| (*weapon, *paint) == (defindex, paint_index))
            .map(|(_, _, phase)| phase.as_str())
    }

    #[cfg(test)]
    pub(crate) fn with_phases(phases: &[(u32, u32, &str)]) -> Self {
        let phases = phases
            .iter()
            .map(|(weapon, paint, phase)| (*weapon, *paint, (*phase).to_owned()))
            .collect();
        Self {
            phases,
            ..Self::default()
        }
    }
}

struct Term {
    padded: String,
    phrase: Option<&'static str>,
}

impl Term {
    fn new(word: &str) -> Self {
        let phrase = match word {
            "fn" => Some(WEARS[0]),
            "mw" => Some(WEARS[1]),
            "ft" => Some(WEARS[2]),
            "ww" => Some(WEARS[3]),
            "bs" => Some(WEARS[4]),
            "st" => Some(" stattrak "),
            "p1" => Some(" phase 1 "),
            "p2" => Some(" phase 2 "),
            "p3" => Some(" phase 3 "),
            "p4" => Some(" phase 4 "),
            _ => None,
        };
        Self {
            padded: format!(" {word} "),
            phrase,
        }
    }

    fn word(&self) -> &str {
        self.padded.trim()
    }

    fn score(&self, entry: &Entry) -> Option<u32> {
        if let Some(phrase) = self.phrase {
            return (entry.text.contains(phrase) || entry.text.contains(&self.padded)).then_some(3);
        }
        if !entry.compact.contains(self.word()) {
            None
        } else if entry.text.contains(&self.padded) {
            Some(3)
        } else if entry.text.contains(self.padded.trim_end()) {
            Some(2)
        } else {
            Some(1)
        }
    }
}

impl From<Slim> for Catalog {
    fn from(slim: Slim) -> Self {
        let mut group = 0;
        let mut previous = String::new();
        let entries = slim
            .items
            .into_iter()
            .map(|item| {
                let text = searchable(&item.name);
                let wear = WEARS.iter().position(|wear| text.ends_with(wear));
                let base = &text[..text.len() - wear.map_or(0, |wear| WEARS[wear].len())];
                if base != previous {
                    group += 1;
                    previous = base.to_owned();
                }
                Entry {
                    kind: kind(item.category.as_deref()),
                    stattrak: text.contains(" stattrak "),
                    souvenir: text.contains(" souvenir "),
                    words: base.split_whitespace().count(),
                    group,
                    wear: wear.unwrap_or_default(),
                    compact: text.replace(' ', ""),
                    text,
                    item,
                }
            })
            .collect();
        Self {
            entries,
            phases: slim.phases,
            skins: slim.skins,
            bare: slim.bare,
            sources: slim.sources,
        }
    }
}

fn kind(category: Option<&str>) -> u8 {
    match category {
        Some("Sticker" | "Sticker-Slab" | "Graffiti") => 2,
        Some("Skin") => 0,
        Some(name) if WEAPON_CATEGORIES.iter().any(|(_, german)| *german == name) => 0,
        _ => 1,
    }
}

fn searchable(name: &str) -> String {
    let mut text = String::with_capacity(name.len() + 2);
    text.push(' ');
    for char in name.chars().flat_map(char::to_lowercase) {
        if char.is_alphanumeric() {
            text.push(plain_letter(char));
        } else if (char.is_whitespace() || "|()/,:_".contains(char)) && !text.ends_with(' ') {
            text.push(' ');
        }
    }
    if !text.ends_with(' ') {
        text.push(' ');
    }
    text
}

fn plain_letter(char: char) -> char {
    match char {
        'à'..='å' | 'ā' => 'a',
        'ç' => 'c',
        'è'..='ë' | 'ē' => 'e',
        'ì'..='ï' | 'ī' => 'i',
        'ñ' => 'n',
        'ò'..='ö' | 'ō' => 'o',
        'ù'..='ü' | 'ū' => 'u',
        other => other,
    }
}

async fn load_rows(
    http: &Http,
    base: &str,
    (file, category): (&str, &'static str),
) -> Result<Vec<SlimRow>, HttpError> {
    let response = http.get(&format!("{base}/{file}.json"), &[]).await?;
    blocking(move || parse_rows(&response.body, category)).await
}

async fn load_origins(http: &Http, base: &str) -> Result<Origins, HttpError> {
    let response = http.get(&format!("{base}/skins.json"), &[]).await?;
    blocking(move || parse_origins(&response.body)).await
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, HttpError> + Send + 'static,
) -> Result<T, HttpError> {
    tokio::task::spawn_blocking(work).await.unwrap_or_else(|_| {
        Err(HttpError::Decode(
            "Der Katalog konnte nicht gelesen werden".into(),
        ))
    })
}

fn lenient_rows<T: DeserializeOwned>(body: &[u8]) -> Result<impl Iterator<Item = T>, HttpError> {
    let rows: Vec<Lenient<T>> = parse_json(body)?;
    Ok(rows.into_iter().filter_map(|row| match row {
        Lenient::Row(row) => Some(row),
        Lenient::Broken(_) => None,
    }))
}

fn parse_rows(body: &[u8], category: &str) -> Result<Vec<SlimRow>, HttpError> {
    Ok(lenient_rows(body)?
        .filter_map(|row| slim_row(row, category))
        .collect())
}

fn parse_origins(body: &[u8]) -> Result<Origins, HttpError> {
    let mut origins = Origins::default();
    for skin in lenient_rows::<ApiSkin>(body)? {
        let mut indices = |rows: Option<Vec<ApiSource>>| {
            let rows = rows.unwrap_or_default().into_iter();
            rows.map(|row| origins.index(row)).collect()
        };
        let origin = Origin {
            collections: indices(skin.collections),
            crates: indices(skin.crates),
        };
        origins.skins.insert(skin.id, origin);
    }
    Ok(origins)
}

impl Origins {
    fn index(&mut self, row: ApiSource) -> usize {
        let source = SkinSource {
            name: row.name,
            image_url: row.image.filter(|image| is_known_image(image)),
        };
        let known = self.sources.iter().position(|known| *known == source);
        known.unwrap_or_else(|| {
            self.sources.push(source);
            self.sources.len() - 1
        })
    }
}

fn slim_row(row: ApiRow, category: &str) -> Option<SlimRow> {
    let name = row
        .market_hash_name
        .filter(|name| !name.trim().is_empty())?;
    let weapon_category = row
        .category
        .and_then(|category| category.name)
        .and_then(|english| {
            WEAPON_CATEGORIES
                .iter()
                .find(|(name, _)| *name == english)
                .map(|(_, german)| *german)
        });
    let paint_index = row.paint_index.and_then(|index| index.parse().ok());
    let paint = paint_index.and_then(|paint_index| {
        let float = |value: Option<Value>| value?.as_f64().filter(|at| (0.0..=1.0).contains(at));
        let paint = Paint {
            min_float: float(row.min_float)?,
            max_float: float(row.max_float)?,
            paint_index,
            origin: Origin::default(),
        };
        (paint.min_float < paint.max_float).then_some(paint)
    });
    let phase = row
        .phase
        .filter(|phase| PHASES.contains(&phase.as_str()))
        .and_then(|phase| Some((row.weapon?.weapon_id?, paint_index?, phase)));
    let item = CatalogItem {
        name,
        image_url: row.image.filter(|image| is_known_image(image)),
        category: Some(weapon_category.unwrap_or(category).to_owned()),
        rarity_color: row
            .rarity
            .and_then(|rarity| rarity.color)
            .filter(|color| is_color(color)),
    };
    Some(SlimRow {
        item,
        phase,
        skin_id: row
            .skin_id
            .as_ref()
            .and_then(Value::as_str)
            .map(str::to_owned),
        paint,
    })
}

fn is_color(text: &str) -> bool {
    text.len() == 7
        && text.starts_with('#')
        && text[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn is_known_image(image: &str) -> bool {
    Url::parse(image).is_ok_and(|url| {
        url.scheme() == "https"
            && url.port().is_none()
            && match url.host_str() {
                Some("community.akamai.steamstatic.com" | "cdn.steamstatic.com") => true,
                Some("raw.githubusercontent.com") => url.path().starts_with("/ByMykel/"),
                _ => false,
            }
    })
}

fn add_paint(skins: &mut BTreeMap<String, Paint>, name: String, paint: Paint) {
    let known = skins.entry(name).or_insert_with(|| paint.clone());
    if known.origin == Origin::default() && paint.origin != Origin::default() {
        *known = paint;
    }
}

impl Slim {
    fn from_rows(mut rows: Vec<SlimRow>, origins: Origins) -> Self {
        rows.sort_by_key(|row| {
            let phase = row.phase.as_ref();
            phase.is_some_and(|(_, _, phase)| phase != "Phase 1")
        });
        let mut items = Vec::with_capacity(rows.len() + 2_000);
        let mut phases = Vec::new();
        let mut skins = BTreeMap::new();
        let mut bare = BTreeMap::new();
        for row in rows {
            let (item, phase) = (row.item, row.phase);
            let origin = row.skin_id.and_then(|id| origins.skins.get(&id)).cloned();
            let family = split_name(&item.name).family;
            if let Some(mut paint) = row.paint {
                paint.origin = origin.unwrap_or_default();
                if let Some((_, _, phase)) = &phase {
                    add_paint(&mut skins, with_phase(&family, Some(phase)), paint.clone());
                }
                add_paint(&mut skins, family, paint);
            } else if let Some(origin) = origin.filter(|_| !family.contains(" | ")) {
                bare.insert(family, origin);
            }
            if let Some(phase) = phase {
                items.push(CatalogItem {
                    name: with_phase(&item.name, Some(&phase.2)),
                    ..item.clone()
                });
                phases.push(phase);
            }
            items.push(item);
        }
        items.sort_by(|a, b| a.name.cmp(&b.name));
        items.dedup_by(|later, first| later.name == first.name);
        phases.sort_unstable();
        phases.dedup();
        Self {
            items,
            phases,
            skins,
            bare,
            sources: origins.sources,
        }
    }

    fn write(&self, file: &Path) -> std::io::Result<()> {
        let temporary = file.with_extension("tmp");
        std::fs::write(&temporary, serde_json::to_vec(self)?)?;
        std::fs::rename(temporary, file)
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use proptest::prelude::*;
    use serde_json::{Value, json};
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const IMAGE: &str = "https://community.akamai.steamstatic.com/economy/image/abc";

    fn skin(category: &str, name: &str) -> Value {
        json!({"market_hash_name": name, "image": IMAGE, "rarity": {"color": "#eb4b4b"}, "category": {"name": category}})
    }

    fn painted(category: &str, name: &str, paint_index: &str, skin_id: &str) -> Value {
        let mut row = skin(category, name);
        row["paint_index"] = json!(paint_index);
        row["skin_id"] = json!(skin_id);
        row["min_float"] = json!(0);
        row["max_float"] = json!(0.08);
        row
    }

    fn doppler(name: &str, paint_index: &str, phase: &str) -> Value {
        let mut row = painted("Knives", name, paint_index, &format!("skin-{paint_index}"));
        row["weapon"] = json!({"weapon_id": 507});
        row["phase"] = json!(phase);
        row["image"] = json!(format!("{IMAGE}/{paint_index}"));
        row
    }

    fn skins() -> Value {
        json!([
            skin("Rifles", "AK-47 | Redline (Battle-Scarred)"),
            skin("Rifles", "AK-47 | Redline (Field-Tested)"),
            skin("Rifles", "AK-47 | Redline (Minimal Wear)"),
            skin("Rifles", "StatTrak™ AK-47 | Redline (Field-Tested)"),
            skin("Rifles", "AWP | Asiimov (Field-Tested)"),
            skin("Rifles", "StatTrak™ AWP | Asiimov (Field-Tested)"),
            skin("Rifles", "AWP | Dragon Lore (Factory New)"),
            skin("Rifles", "Souvenir AWP | Dragon Lore (Factory New)"),
            skin("Rifles", "AWP | Storm (Factory New)"),
            skin("Rifles", "AUG | Flame Jörmungandr (Factory New)"),
            skin("Rifles", "SSG 08 | Blood in the Water (Factory New)"),
            skin("Pistols", "P2000 | Imperial Dragon (Factory New)"),
            doppler("★ Karambit | Doppler (Factory New)", "417", "Black Pearl"),
            doppler("★ Karambit | Doppler (Factory New)", "418", "Phase 1"),
            doppler("★ Karambit | Doppler (Factory New)", "419", "Phase 2"),
            doppler("★ Karambit | Gamma Doppler (Factory New)", "570", "Phase 2"),
            doppler("★ StatTrak™ Karambit | Doppler (Factory New)", "419", "Phase 2"),
            {"market_hash_name": null, "name": "Unverkäuflich"},
            {"market_hash_name": 5},
            "kaputt",
        ])
    }

    fn catalog() -> Catalog {
        let stickers = json!([
            {"market_hash_name": "Sticker | Asiimov"},
            {"market_hash_name": "Sticker | Awp Country"},
            {"market_hash_name": "Sticker | Redlined"},
        ]);
        let mut rows = parse_rows(&serde_json::to_vec(&skins()).unwrap(), "Skin").unwrap();
        rows.extend(parse_rows(&serde_json::to_vec(&stickers).unwrap(), "Sticker").unwrap());
        Slim::from_rows(rows, Origins::default()).into()
    }

    fn catalog_of(skins: &Value, origins: &Value) -> Catalog {
        let rows = parse_rows(skins.to_string().as_bytes(), "Skin").unwrap();
        let origins = parse_origins(origins.to_string().as_bytes()).unwrap_or_default();
        Slim::from_rows(rows, origins).into()
    }

    fn family(catalog: &Catalog, name: &str) -> Vec<String> {
        let variants = catalog.variants(&catalog.get(name).unwrap());
        variants
            .into_iter()
            .map(|variant| variant.item.name)
            .collect()
    }

    fn skin_hits(query: &str, limit: usize) -> Vec<(Vec<String>, usize)> {
        let found = catalog().search_skins(query, limit).into_iter();
        found
            .map(|(matched, variants)| {
                let names = matched.into_iter().map(|item| item.name);
                (names.collect(), variants.len())
            })
            .collect()
    }

    fn names(query: &str) -> Vec<String> {
        catalog()
            .search(query, 50)
            .into_iter()
            .map(|item| item.name)
            .collect()
    }

    fn temporary_file(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("skinwatch-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        folder.join("catalog.json")
    }

    #[test]
    fn finds_items_without_special_characters_in_any_word_order() {
        assert_eq!(
            names("ak47 redline ft"),
            [
                "AK-47 | Redline (Field-Tested)",
                "StatTrak™ AK-47 | Redline (Field-Tested)"
            ]
        );
        for query in [
            "AK-47 | Redline (Field-Tested)",
            "redline FT ak",
            "ak 47 red field tested",
        ] {
            assert_eq!(names(query)[0], "AK-47 | Redline (Field-Tested)", "{query}");
        }
        assert_eq!(
            names("ssg08 blood"),
            ["SSG 08 | Blood in the Water (Factory New)"]
        );
        assert_eq!(
            names("jormungandr"),
            ["AUG | Flame Jörmungandr (Factory New)"]
        );
        assert_eq!(
            names("JÖRMUNGANDR fn"),
            ["AUG | Flame Jörmungandr (Factory New)"]
        );
    }

    #[test]
    fn a_worn_skin_is_found_by_weapon_and_paint() {
        let catalog = catalog_of(
            &json!([
                painted("Rifles", "AK-47 | Redline (Field-Tested)", "282", "a"),
                painted("Rifles", "AK-47 | Redline (Well-Worn)", "282", "a"),
                painted("Rifles", "AK-47 | Slate (Field-Tested)", "1035", "b"),
                painted("Rifles", "M4A4 | Redline (Field-Tested)", "282", "c"),
                painted(
                    "Gloves",
                    "★ Sport Gloves | Vice (Field-Tested)",
                    "10048",
                    "d"
                ),
                doppler("★ Karambit | Doppler (Factory New)", "418", "Phase 1"),
                doppler("★ Karambit | Doppler (Factory New)", "419", "Phase 2"),
                skin("Knives", "★ Karambit"),
            ]),
            &json!([]),
        );
        let worn = |weapon: &str, paint, wear: &str| {
            let item = catalog.worn(weapon, paint, wear);
            item.map(|item| item.name)
        };
        let found = |name: &str| Some(name.to_owned());
        assert_eq!(
            worn("AK-47", 282, "Well-Worn"),
            found("AK-47 | Redline (Well-Worn)")
        );
        assert_eq!(
            worn("AK-47", 282, "Factory New"),
            found("AK-47 | Redline (Field-Tested)")
        );
        assert_eq!(
            worn("Sport Gloves", 10048, "Field-Tested"),
            found("★ Sport Gloves | Vice (Field-Tested)")
        );
        assert_eq!(
            worn("Karambit", 419, "Factory New"),
            found("★ Karambit | Doppler Phase 2 (Factory New)")
        );
        assert_eq!(worn("Karambit", 0, "Factory New"), found("★ Karambit"));
        assert_eq!(worn("AK-47", 0, "Factory New"), None);
        assert_eq!(worn("AK-47", 5, "Factory New"), None);
        assert_eq!(worn("AK", 282, "Field-Tested"), None);
    }

    #[test]
    fn puts_normal_weapons_before_stattrak_and_stickers() {
        assert_eq!(
            names("asiimov"),
            [
                "AWP | Asiimov (Field-Tested)",
                "StatTrak™ AWP | Asiimov (Field-Tested)",
                "Sticker | Asiimov"
            ]
        );
        assert_eq!(
            names("redline"),
            [
                "AK-47 | Redline (Minimal Wear)",
                "AK-47 | Redline (Field-Tested)",
                "AK-47 | Redline (Battle-Scarred)",
                "StatTrak™ AK-47 | Redline (Field-Tested)",
                "Sticker | Redlined"
            ]
        );
        assert_eq!(names("sticker awp"), ["Sticker | Awp Country"]);
        assert_eq!(
            names("dragon lore"),
            [
                "AWP | Dragon Lore (Factory New)",
                "Souvenir AWP | Dragon Lore (Factory New)"
            ]
        );
    }

    #[test]
    fn understands_stattrak_and_souvenir_when_asked() {
        for query in ["stattrak awp asiimov", "asiimov st", "stat trak asiimov"] {
            assert_eq!(
                names(query),
                ["StatTrak™ AWP | Asiimov (Field-Tested)"],
                "{query}"
            );
        }
        assert_eq!(
            names("souvenir lore"),
            ["Souvenir AWP | Dragon Lore (Factory New)"]
        );
    }

    #[test]
    fn understands_phases() {
        assert_eq!(
            names("karambit doppler p2"),
            [
                "★ Karambit | Doppler Phase 2 (Factory New)",
                "★ Karambit | Gamma Doppler Phase 2 (Factory New)",
                "★ StatTrak™ Karambit | Doppler Phase 2 (Factory New)"
            ]
        );
        assert_eq!(
            names("karambit doppler")[0],
            "★ Karambit | Doppler (Factory New)"
        );
        assert_eq!(
            names("black pearl"),
            ["★ Karambit | Doppler Black Pearl (Factory New)"]
        );
        assert_eq!(names("p2000"), ["P2000 | Imperial Dragon (Factory New)"]);
    }

    #[test]
    fn returns_nothing_for_empty_unknown_or_limited_queries() {
        for query in ["", "  ", "★ | -", "ak47 asiimov"] {
            assert!(names(query).is_empty(), "{query}");
        }
        assert_eq!(catalog().search("awp", 2).len(), 2);
        assert_eq!(catalog().search("awp", 0).len(), 0);
        assert!(Catalog::default().search("awp", 5).is_empty());
    }

    #[test]
    fn keeps_plain_and_phase_entries_with_their_own_image() {
        let catalog = catalog();
        let plain = catalog.get("★ Karambit | Doppler (Factory New)").unwrap();
        let pearl = catalog
            .get("★ Karambit | Doppler Black Pearl (Factory New)")
            .unwrap();
        assert_eq!(plain.image_url.unwrap(), format!("{IMAGE}/418"));
        assert_eq!(pearl.image_url.unwrap(), format!("{IMAGE}/417"));
        assert_eq!(
            (pearl.category.as_deref(), pearl.rarity_color.as_deref()),
            (Some("Messer"), Some("#eb4b4b"))
        );
        assert_eq!(catalog.phase(507, 417), Some("Black Pearl"));
        assert_eq!(catalog.phase(507, 570), Some("Phase 2"));
        assert_eq!(catalog.phase(500, 417), None);
        assert!(catalog.get("★ Karambit").is_none());
    }

    #[test]
    fn allows_images_only_from_the_known_hosts() {
        for (image, known) in [
            (IMAGE, true),
            ("https://cdn.steamstatic.com/apps/730/a.png", true),
            ("https://raw.githubusercontent.com/ByMykel/x/a.png", true),
            ("https://raw.githubusercontent.com/other/x/a.png", false),
            (
                "http://community.akamai.steamstatic.com/economy/image/abc",
                false,
            ),
            (
                "https://community.akamai.steamstatic.com.example.com/a",
                false,
            ),
            ("https://example.com/a.png", false),
            ("a.png", false),
        ] {
            assert_eq!(is_known_image(image), known, "{image}");
        }
    }

    #[test]
    fn a_family_has_exactly_the_same_weapon_and_finish() {
        let rows = json!([
            skin("Rifles", "AK-47 | Redline (Minimal Wear)"),
            skin("Rifles", "AK-47 | Redline (Field-Tested)"),
            skin("Rifles", "StatTrak™ AK-47 | Redline (Field-Tested)"),
            skin("Rifles", "Souvenir AK-47 | Redline (Factory New)"),
            skin("Rifles", "AK-47 | Red Laminate (Field-Tested)"),
            skin("Rifles", "AK-47 | Redline Two (Field-Tested)"),
            skin("Rifles", "M4A1-S | Redline (Field-Tested)"),
            skin("Rifles", "M4A4 | Redline (Field-Tested)"),
            skin("Pistols", "Desert Eagle | Fade (Factory New)"),
            skin("Pistols", "Desert Eagle | Amber Fade (Factory New)"),
            skin("Knives", "★ Karambit"),
            skin("Knives", "★ StatTrak™ Karambit"),
            skin("Knives", "★ Karambit | Fade (Factory New)"),
            skin("Knives", "★ StatTrak™ Karambit | Fade (Factory New)"),
            {"market_hash_name": "Music Kit | Noisia, Sharpened"},
            {"market_hash_name": "StatTrak™ Music Kit | Noisia, Sharpened"},
            {"market_hash_name": "Fracture Case"},
        ]);
        let catalog = catalog_of(&rows, &json!([]));
        let families: [&[&str]; 9] = [
            &[
                "AK-47 | Redline (Minimal Wear)",
                "AK-47 | Redline (Field-Tested)",
                "StatTrak™ AK-47 | Redline (Field-Tested)",
                "Souvenir AK-47 | Redline (Factory New)",
            ],
            &["AK-47 | Red Laminate (Field-Tested)"],
            &["M4A1-S | Redline (Field-Tested)"],
            &["M4A4 | Redline (Field-Tested)"],
            &["Desert Eagle | Fade (Factory New)"],
            &["★ Karambit", "★ StatTrak™ Karambit"],
            &[
                "★ Karambit | Fade (Factory New)",
                "★ StatTrak™ Karambit | Fade (Factory New)",
            ],
            &[
                "Music Kit | Noisia, Sharpened",
                "StatTrak™ Music Kit | Noisia, Sharpened",
            ],
            &["Fracture Case"],
        ];
        for expected in families {
            for name in expected {
                assert_eq!(family(&catalog, name), expected, "{name}");
            }
        }
        let unknown = unpriced_variant(CatalogItem {
            name: "★ Karambit | Neu (Factory New)".into(),
            image_url: None,
            category: None,
            rarity_color: None,
        });
        assert_eq!(catalog.variants(&unknown.item), [unknown]);
    }

    #[test]
    fn phases_belong_to_the_family_and_follow_the_plain_entry() {
        let catalog = catalog();
        let doppler = [
            "★ Karambit | Doppler (Factory New)",
            "★ Karambit | Doppler Phase 1 (Factory New)",
            "★ Karambit | Doppler Phase 2 (Factory New)",
            "★ Karambit | Doppler Black Pearl (Factory New)",
            "★ StatTrak™ Karambit | Doppler (Factory New)",
            "★ StatTrak™ Karambit | Doppler Phase 2 (Factory New)",
        ];
        for name in doppler {
            assert_eq!(family(&catalog, name), doppler, "{name}");
        }
        let variants = catalog.variants(&catalog.get(doppler[5]).unwrap());
        assert_eq!(
            (&variants[0].phase, variants[0].edition),
            (&None, Edition::Normal)
        );
        assert_eq!(
            (
                variants[5].phase.as_deref(),
                variants[5].wear.as_deref(),
                variants[5].edition
            ),
            (Some("Phase 2"), Some("Factory New"), Edition::StatTrak)
        );
    }

    #[test]
    fn finds_every_skin_once_and_leaves_special_editions_out() {
        let redline = [
            "AK-47 | Redline (Minimal Wear)",
            "AK-47 | Redline (Field-Tested)",
            "AK-47 | Redline (Battle-Scarred)",
        ];
        let names = |names: &[&str]| names.iter().map(|name| (*name).to_owned()).collect();
        assert_eq!(
            skin_hits("redline", 9),
            [(names(&redline), 3), (names(&["Sticker | Redlined"]), 1)]
        );
        assert_eq!(skin_hits("redline ft", 9), [(names(&redline[1..2]), 3)]);
        for query in ["stattrak redline", "redline st"] {
            let stattrak = names(&["StatTrak™ AK-47 | Redline (Field-Tested)"]);
            assert_eq!(skin_hits(query, 9), [(stattrak, 1)], "{query}");
        }
        assert_eq!(
            skin_hits("souvenir lore", 9),
            [(names(&["Souvenir AWP | Dragon Lore (Factory New)"]), 1)]
        );
        assert_eq!(
            skin_hits("dragon lore", 9),
            [(names(&["AWP | Dragon Lore (Factory New)"]), 1)]
        );
        assert_eq!(skin_hits("awp", 2).len(), 2);
        assert!(skin_hits("awp", 0).is_empty() && skin_hits(" ", 9).is_empty());
        let alone = json!([skin(
            "Rifles",
            "Souvenir M4A4 | Radiation Hazard (Field-Tested)"
        )]);
        let alone = catalog_of(&alone, &json!([]));
        assert_eq!(alone.search_skins("radiation", 9).len(), 1);
    }

    #[test]
    fn phases_are_one_hit_and_a_named_phase_wins() {
        let first = |query: &str| skin_hits(query, 9).remove(0);
        for (query, name) in [
            ("karambit doppler", "★ Karambit | Doppler (Factory New)"),
            ("karambit p2", "★ Karambit | Doppler Phase 2 (Factory New)"),
            (
                "black pearl",
                "★ Karambit | Doppler Black Pearl (Factory New)",
            ),
        ] {
            assert_eq!(first(query), (vec![name.to_owned()], 4), "{query}");
        }
        assert_eq!(skin_hits("karambit doppler", 9).len(), 2);
    }

    #[test]
    fn details_come_from_both_files_and_shared_sources() {
        let (red, blue) = ("AK-47 | Red (Factory New)", "★ StatTrak™ Bayonet | Blue");
        let source = |name: &str, image: &str| json!({"id": "x", "name": name, "image": image});
        let rows = json!([
            painted("Rifles", red, "282", "red"),
            painted("Knives", &format!("{blue} (Field-Tested)"), "1480", "new"),
            painted("Knives", &format!("{blue} (Field-Tested)"), "42", "old"),
            doppler("★ Karambit | Doppler (Factory New)", "419", "Phase 2"),
            doppler("★ Karambit | Doppler (Factory New)", "418", "Phase 1"),
            skin("Knives", "★ Bayonet"),
        ]);
        let origins = json!([
            {"id": "red", "collections": [source("Phoenix", IMAGE)], "crates": [source("Case", "https://example.com/a.png")]},
            {"id": "old", "collections": null, "crates": [source("Case", "a.png"), source("Zwei", IMAGE)]},
            {"id": "new", "collections": [], "crates": []},
            {"id": 5},
            "kaputt",
        ]);
        let catalog = catalog_of(&rows, &origins);
        let seen = |name: &str| {
            let details = catalog.details(name).unwrap();
            let names = |sources: Vec<SkinSource>| -> Vec<String> {
                sources.into_iter().map(|source| source.name).collect()
            };
            (
                details.paint_index,
                names(details.collections),
                names(details.crates),
            )
        };
        assert_eq!(
            seen(red),
            (282, vec!["Phoenix".into()], vec!["Case".into()])
        );
        assert_eq!(
            seen(&format!("{blue} (Field-Tested)")),
            (42, vec![], vec!["Case".into(), "Zwei".into()])
        );
        assert_eq!(seen("★ Karambit | Doppler (Factory New)").0, 418);
        assert_eq!(seen("★ Karambit | Doppler Phase 2 (Factory New)").0, 419);
        assert_eq!(catalog.details("★ Bayonet"), None);
        assert_eq!(catalog.sources.len(), 3);
        let details = catalog.details(red).unwrap();
        assert_eq!((details.min_float, details.max_float), (0.0, 0.08));
        assert_eq!(details.collections[0].image_url.as_deref(), Some(IMAGE));
        assert_eq!(details.crates[0].image_url, None);
    }

    #[test]
    fn impossible_floats_only_cost_the_details() {
        for (min, max) in [
            (json!(0.5), json!(0.5)),
            (json!(0.6), json!(0.5)),
            (json!(-0.1), json!(0.5)),
            (json!(0), json!(1.01)),
            (json!("0"), json!(1)),
            (Value::Null, json!(1)),
        ] {
            let mut row = painted("Rifles", "AK-47 | Red (Factory New)", "282", "red");
            (row["min_float"], row["max_float"]) = (min, max);
            let catalog = catalog_of(&json!([row]), &json!([]));
            assert!(catalog.get("AK-47 | Red (Factory New)").is_some(), "{row}");
            assert!(!catalog.has_details(), "{row}");
        }
    }

    async fn serve(stickers: usize, status: u16, origins: ResponseTemplate) -> MockServer {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/skins.json"))
            .respond_with(origins)
            .mount(&server)
            .await;
        for (file, _) in FILES.as_flattened() {
            let response = match *file {
                "skins_not_grouped" => ResponseTemplate::new(200).set_body_json(skins()),
                "stickers" => {
                    let rows: Vec<_> = (0..stickers)
                        .map(|n| json!({"market_hash_name": format!("Sticker | {n}")}))
                        .collect();
                    ResponseTemplate::new(200).set_body_json(rows)
                }
                "keys" => ResponseTemplate::new(status).set_body_string("[]"),
                _ => ResponseTemplate::new(200).set_body_string("[]"),
            };
            Mock::given(method("GET"))
                .and(path(format!("/{file}.json")))
                .respond_with(response)
                .expect(1)
                .mount(&server)
                .await;
        }
        server
    }

    fn no_origins() -> ResponseTemplate {
        ResponseTemplate::new(200).set_body_string("[]")
    }

    #[tokio::test]
    async fn downloads_all_files_and_loads_the_same_catalog_again() {
        let file = temporary_file("download");
        let origins = json!([{"id": "skin-419", "crates": [{"name": "Case", "image": IMAGE}]}]);
        let origins = ResponseTemplate::new(200).set_body_json(origins);
        let server = serve(MIN_ENTRIES, 200, origins).await;
        let downloaded = Catalog::download_from(&Http::default(), &server.uri(), &file)
            .await
            .unwrap();
        let loaded = Catalog::load(&file).unwrap();
        assert!(loaded.len() > MIN_ENTRIES);
        assert_eq!(loaded.len(), downloaded.len());
        assert_eq!(
            loaded.search("karambit p2", 9),
            downloaded.search("karambit p2", 9)
        );
        assert_eq!(loaded.phase(507, 419), Some("Phase 2"));
        let phase = "★ Karambit | Doppler Phase 2 (Factory New)";
        assert_eq!(loaded.details(phase), downloaded.details(phase));
        assert_eq!(loaded.details(phase).unwrap().crates[0].name, "Case");
        assert_eq!(
            std::fs::read_dir(file.parent().unwrap()).unwrap().count(),
            1
        );
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }

    #[tokio::test]
    async fn a_missing_or_broken_skin_file_only_costs_the_sources() {
        let file = temporary_file("sources");
        for origins in [
            ResponseTemplate::new(404),
            ResponseTemplate::new(200).set_body_string("[{\"id\":"),
            ResponseTemplate::new(200).set_body_string("{}"),
        ] {
            let server = serve(MIN_ENTRIES, 200, origins).await;
            let downloaded = Catalog::download_from(&Http::default(), &server.uri(), &file)
                .await
                .unwrap();
            let details = downloaded
                .details("★ Karambit | Doppler Phase 2 (Factory New)")
                .unwrap();
            assert_eq!(details.paint_index, 419);
            assert!(details.collections.is_empty() && details.crates.is_empty());
        }
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_catalog_of_the_previous_version_still_loads_without_details() {
        let file = temporary_file("previous");
        let old = json!({
            "items": [{"name": "AK-47 | Redline (Field-Tested)", "imageUrl": null, "category": "Gewehr", "rarityColor": null}],
            "phases": [[507, 419, "Phase 2"]],
        });
        std::fs::write(&file, old.to_string()).unwrap();
        let catalog = Catalog::load(&file).unwrap();
        assert_eq!(catalog.search("redline", 5).len(), 1);
        assert_eq!(catalog.search_skins("redline", 5).len(), 1);
        assert_eq!(catalog.phase(507, 419), Some("Phase 2"));
        assert!(!catalog.has_details());
        assert_eq!(catalog.details("AK-47 | Redline (Field-Tested)"), None);
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }

    #[tokio::test]
    async fn a_failed_or_implausible_download_keeps_the_old_file() {
        let file = temporary_file("implausible");
        std::fs::write(&file, "alt").unwrap();
        let small = serve(MIN_ENTRIES / 2, 200, no_origins()).await;
        let result = Catalog::download_from(&Http::default(), &small.uri(), &file).await;
        assert!(matches!(result, Err(HttpError::Decode(_))));
        let incomplete = serve(MIN_ENTRIES, 503, no_origins()).await;
        let result = Catalog::download_from(&Http::default(), &incomplete.uri(), &file).await;
        assert!(matches!(result, Err(HttpError::Status(503))));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "alt");
        assert!(Catalog::load(&file).is_err());
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
        assert!(Catalog::load(&file).is_err());
    }

    proptest! {
        #[test]
        fn random_input_never_panics(bytes in proptest::collection::vec(any::<u8>(), 0..300), text in ".*", limit in 0..5usize) {
            let _ = parse_rows(&bytes, "Skin");
            let row = json!([{"market_hash_name": text, "image": text, "rarity": {"color": text}, "phase": "Ruby", "paint_index": text}]);
            let named: Catalog = Slim::from_rows(parse_rows(row.to_string().as_bytes(), "Skin").unwrap(), Origins::default()).into();
            named.search(&text, limit);
            named.search_skins(&text, limit);
            let _ = parse_origins(&bytes);
            prop_assert!(catalog().search(&text, limit).len() <= limit);
        }
    }

    #[tokio::test]
    #[ignore = "loads the real catalog"]
    async fn live_catalog_download() {
        let file = temporary_file("live");
        let downloaded = Catalog::download(&Http::default(), &file).await.unwrap();
        report(&downloaded, &file);
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }

    fn report(catalog: &Catalog, file: &Path) {
        let started = std::time::Instant::now();
        let loaded = Catalog::load(file).unwrap();
        println!(
            "{} Einträge in {:?} geladen",
            loaded.len(),
            started.elapsed()
        );
        assert_eq!(loaded.len(), catalog.len());
        assert!(loaded.len() > 45_000);
        for query in [
            "ak47 redline ft",
            "karambit doppler p2",
            "stattrak awp asiimov",
            "s",
            "case",
            "howl",
            "st",
            "m4a1 fn",
        ] {
            let started = std::time::Instant::now();
            let hits = loaded.search(query, 6);
            println!("{query}: {:?}", started.elapsed());
            hits.iter().for_each(|item| println!("    {}", item.name));
            assert!(!hits.is_empty(), "{query}");
        }
    }
}
