use std::cmp::Reverse;
use std::path::Path;

use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use skinwatch_core::http::{Http, HttpError, parse_json};
use skinwatch_core::names::{PHASES, with_phase};
use skinwatch_core::types::CatalogItem;
use url::Url;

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

#[derive(Debug, Default)]
pub struct Catalog {
    entries: Vec<Entry>,
    phases: Vec<Phase>,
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
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Lenient {
    Row(ApiRow),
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

type SlimRow = (CatalogItem, Option<Phase>);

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
        let file = file.to_owned();
        blocking(move || {
            let slim = Slim::from_rows(rows);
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

    pub fn search(&self, query: &str, limit: usize) -> Vec<CatalogItem> {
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
        let mut hits: Vec<_> = self
            .entries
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
            .collect();
        if limit < hits.len() {
            hits.select_nth_unstable_by_key(limit, |(rank, _)| *rank);
            hits.truncate(limit);
        }
        hits.sort_by_key(|(rank, _)| *rank);
        hits.into_iter()
            .map(|(_, entry)| entry.item.clone())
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
            entries: Vec::new(),
            phases,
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

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, HttpError> + Send + 'static,
) -> Result<T, HttpError> {
    tokio::task::spawn_blocking(work).await.unwrap_or_else(|_| {
        Err(HttpError::Decode(
            "Der Katalog konnte nicht gelesen werden".into(),
        ))
    })
}

fn parse_rows(body: &[u8], category: &str) -> Result<Vec<SlimRow>, HttpError> {
    let rows: Vec<Lenient> = parse_json(body)?;
    Ok(rows
        .into_iter()
        .filter_map(|row| match row {
            Lenient::Row(row) => slim_row(row, category),
            Lenient::Broken(_) => None,
        })
        .collect())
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
    let phase = row
        .phase
        .filter(|phase| PHASES.contains(&phase.as_str()))
        .and_then(|phase| {
            Some((
                row.weapon?.weapon_id?,
                row.paint_index?.parse().ok()?,
                phase,
            ))
        });
    let item = CatalogItem {
        name,
        image_url: row.image.filter(|image| is_known_image(image)),
        category: Some(weapon_category.unwrap_or(category).to_owned()),
        rarity_color: row
            .rarity
            .and_then(|rarity| rarity.color)
            .filter(|color| is_color(color)),
    };
    Some((item, phase))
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

impl Slim {
    fn from_rows(mut rows: Vec<SlimRow>) -> Self {
        rows.sort_by_key(|(_, phase)| {
            phase
                .as_ref()
                .is_some_and(|(_, _, phase)| phase != "Phase 1")
        });
        let mut items = Vec::with_capacity(rows.len() + 2_000);
        let mut phases = Vec::new();
        for (item, phase) in rows {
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
        Self { items, phases }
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

    fn doppler(name: &str, paint_index: &str, phase: &str) -> Value {
        let mut row = skin("Knives", name);
        row["weapon"] = json!({"weapon_id": 507});
        row["paint_index"] = json!(paint_index);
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
        Slim::from_rows(rows).into()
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

    async fn serve(stickers: usize, status: u16) -> MockServer {
        let server = MockServer::start().await;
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

    #[tokio::test]
    async fn downloads_all_files_and_loads_the_same_catalog_again() {
        let file = temporary_file("download");
        let server = serve(MIN_ENTRIES, 200).await;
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
        assert_eq!(
            std::fs::read_dir(file.parent().unwrap()).unwrap().count(),
            1
        );
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }

    #[tokio::test]
    async fn a_failed_or_implausible_download_keeps_the_old_file() {
        let file = temporary_file("implausible");
        std::fs::write(&file, "alt").unwrap();
        let small = serve(MIN_ENTRIES / 2, 200).await;
        let result = Catalog::download_from(&Http::default(), &small.uri(), &file).await;
        assert!(matches!(result, Err(HttpError::Decode(_))));
        let incomplete = serve(MIN_ENTRIES, 503).await;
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
            let named: Catalog = Slim::from_rows(parse_rows(row.to_string().as_bytes(), "Skin").unwrap()).into();
            named.search(&text, limit);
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
