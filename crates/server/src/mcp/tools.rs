use std::sync::Arc;

use axum::http::StatusCode;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use skinwatch_core::names::split_name;

use crate::Shared;
use crate::routes::Failure;

const MOST_OFFERS: usize = 5;
const SHOWN_DAYS: usize = 30;
const NOISE: [&str; 9] = [
    "imageUrl",
    "avatarUrl",
    "rarityColor",
    "inspectUrl",
    "paintIndex",
    "assetId",
    "links",
    "anyPhase",
    "computedAt",
];
const GEAR: [&str; 4] = ["knife", "gloves", "agent", "musicKit"];
const GRADES: [(&str, &str); 7] = [
    ("#b0c3d9", "Consumer Grade"),
    ("#5e98d9", "Industrial Grade"),
    ("#4b69ff", "Mil-Spec"),
    ("#8847ff", "Restricted"),
    ("#d32ce6", "Classified"),
    ("#eb4b4b", "Covert"),
    ("#e4ae39", "Contraband"),
];

#[derive(Clone, Copy)]
enum Kind {
    Reads,
    Writes,
}

type Tool = (
    &'static str,
    &'static str,
    &'static str,
    Kind,
    Value,
    &'static [&'static str],
);

fn text(about: &str) -> Value {
    json!({ "type": "string", "description": about })
}

fn number(about: &str) -> Value {
    json!({ "type": "integer", "minimum": 1, "description": about })
}

fn prices() -> Value {
    json!({
        "type": "string",
        "enum": ["steam", "markets"],
        "default": "steam",
        "description": "steam: Durchschnitt der letzten Steam-Verkäufe, Erlös als Steam-Guthaben. markets: billigster Kauf und bester Verkauf über alle Marktplätze, in echtem Geld",
    })
}

fn trade_up_skins() -> Value {
    json!({
        "type": "array",
        "minItems": 1,
        "maxItems": 10,
        "description": "Skins im Vertrag. Zusammen 10 Stück gleicher Seltenheit, bei roten Skins 5.",
        "items": {
            "type": "object",
            "required": ["name"],
            "properties": {
                "name": text("Genauer Name mit Abnutzung"),
                "quantity": { "type": "integer", "minimum": 1, "maximum": 10, "default": 1 },
                "floatValue": {
                    "type": "number", "minimum": 0, "maximum": 1,
                    "description": "Ohne Float rechnet Skinwatch mit der Mitte der Abnutzung",
                },
                "owned": { "type": "boolean", "default": false, "description": "Liegt schon im Inventar" },
            },
        },
    })
}

fn all() -> Vec<Tool> {
    vec![
        (
            "overview",
            "Überblick",
            "Depotwert der letzten 30 Tage, verdientes Geld, Stand der Preise und wie viel gespeichert ist.",
            Kind::Reads,
            json!({}),
            &[],
        ),
        (
            "inventory",
            "Inventar",
            "Skins im Steam-Inventar, die wertvollsten zuerst, mit bestem Erlös, Kaufpreis und Handelssperre.",
            Kind::Reads,
            json!({
                "query": text("Nur Skins, deren Name das enthält"),
                "limit": number("Höchstens so viele, sonst 100"),
            }),
            &[],
        ),
        (
            "search_skins",
            "Skins suchen",
            "Findet Skins nach Name und nennt Seltenheit und Preisspanne über alle Abnutzungen.",
            Kind::Reads,
            json!({ "query": text("Zum Beispiel „ak redline ft“"), "limit": number("Höchstens so viele, sonst 20") }),
            &["query"],
        ),
        (
            "skin",
            "Skin ansehen",
            "Alles zu einem Skin: Abnutzungen mit Preis, Float-Grenzen, beste Angebote zum Kaufen und Verkaufen, Trend und Tipps.",
            Kind::Reads,
            json!({ "name": text("Genauer Name") }),
            &["name"],
        ),
        (
            "bargains",
            "Schnäppchen",
            "Skins, die gerade deutlich unter ihrem üblichen Preis angeboten werden.",
            Kind::Reads,
            json!({ "limit": number("Höchstens so viele, sonst 20") }),
            &[],
        ),
        (
            "watchlist",
            "Beobachtungsliste",
            "Was der Nutzer verkaufen (sell) und kaufen (buy) will, mit Wunschpreisen.",
            Kind::Reads,
            json!({}),
            &[],
        ),
        (
            "watch_skin",
            "Skin beobachten",
            "Setzt einen Skin auf die Verkaufs- oder Kaufliste. Steht er schon drauf, ändert das Stückzahl und Wunschpreis. Mit Wunschpreis meldet sich Skinwatch, wenn er erreicht ist.",
            Kind::Writes,
            json!({
                "side": { "type": "string", "enum": ["sell", "buy"] },
                "name": text("Genauer Name"),
                "quantity": number("Stückzahl, sonst 1 oder wie bisher"),
                "targetCents": number("Wunschpreis in Cent"),
            }),
            &["side", "name"],
        ),
        (
            "unwatch_skin",
            "Nicht mehr beobachten",
            "Entfernt einen Eintrag aus der Beobachtungsliste.",
            Kind::Writes,
            json!({ "id": number("id aus watchlist") }),
            &["id"],
        ),
        (
            "trade_plan",
            "Tauschplan",
            "Rechnet für die Beobachtungsliste aus, was der Nutzer auf welcher Seite verkaufen und kaufen soll, samt direkten Tauschangeboten.",
            Kind::Reads,
            json!({}),
            &[],
        ),
        (
            "loadouts",
            "Loadouts",
            "Alle gespeicherten Loadouts mit ihren Skins und Preisen.",
            Kind::Reads,
            json!({}),
            &[],
        ),
        (
            "loadout_options",
            "Skins für einen Platz",
            "Welche Skins es für eine Waffe oder für Messer, Handschuhe, Agent und Musik-Kit gibt, die teuersten zuerst.",
            Kind::Reads,
            json!({
                "place": text("Waffe wie „AK-47“ oder knife, gloves, agent, musicKit"),
                "query": text("Nur Skins, deren Name oder Kollektion das enthält"),
                "maxCents": number("Höchstpreis in Cent"),
                "limit": number("Höchstens so viele, sonst 40"),
            }),
            &["place"],
        ),
        (
            "save_loadout",
            "Loadout speichern",
            "Baut ein Loadout und speichert es. skins ist die vollständige Liste: Mit id ersetzt sie die Skins des Loadouts. Je Seite gibt es Messer, Handschuhe, Agent, Zeus, Musik-Kit, 1 Startpistole, 4 Pistolen, 5 Mid-Tier und 5 Gewehre.",
            Kind::Writes,
            json!({
                "id": number("Nur zum Ändern: id aus loadouts"),
                "name": text("Name, höchstens 40 Zeichen"),
                "budgetCents": number("Budget in Cent"),
                "skins": {
                    "type": "array",
                    "maxItems": 40,
                    "items": {
                        "type": "object",
                        "required": ["name"],
                        "properties": {
                            "name": text("Genauer Name mit Abnutzung"),
                            "team": { "type": "string", "enum": ["t", "ct"], "description": "Ohne Angabe auf jeder Seite, auf der es passt" },
                        },
                    },
                },
            }),
            &["skins"],
        ),
        (
            "delete_loadout",
            "Loadout löschen",
            "Löscht ein Loadout für immer.",
            Kind::Writes,
            json!({ "id": number("id aus loadouts") }),
            &["id"],
        ),
        (
            "find_trade_ups",
            "Lohnende Trade-Ups",
            "Trade-Ups aus lauter gleichen Skins, die nach allen Gebühren im Schnitt Gewinn machen, der höchste Gewinn je Einsatz zuerst.",
            Kind::Reads,
            json!({ "maxCostCents": number("Höchster Einsatz in Cent"), "prices": prices() }),
            &[],
        ),
        (
            "check_trade_up",
            "Trade-Up prüfen",
            "Rechnet einen Vertrag durch: Einsatz, mögliche Ergebnisse mit Chance und Float, Gewinn im Schnitt. Speichert nichts.",
            Kind::Reads,
            json!({ "skins": trade_up_skins(), "prices": prices() }),
            &["skins"],
        ),
        (
            "craft_skin",
            "Skin selbst bauen",
            "Vergleicht für einen Wunsch-Skin, ob ein Trade-Up oder der Kauf billiger ist.",
            Kind::Reads,
            json!({ "name": text("Genauer Name des Wunsch-Skins") }),
            &["name"],
        ),
        (
            "trade_ups",
            "Gespeicherte Trade-Ups",
            "Alle gespeicherten Trade-Ups mit heutigen Preisen.",
            Kind::Reads,
            json!({ "prices": prices() }),
            &[],
        ),
        (
            "save_trade_up",
            "Trade-Up speichern",
            "Speichert einen Trade-Up auf der Trade-Up-Seite des Nutzers. Mit id wird ein vorhandener geändert.",
            Kind::Writes,
            json!({
                "id": number("Nur zum Ändern: id aus trade_ups"),
                "name": text("Kurzer Name, höchstens 60 Zeichen"),
                "note": text("Warum sich das lohnt und was schiefgehen kann, höchstens 600 Zeichen. Ohne Angabe bleibt beim Ändern die alte Notiz"),
                "skins": trade_up_skins(),
                "prices": prices(),
            }),
            &["name", "skins"],
        ),
        (
            "cases",
            "Kisten",
            "Was das Öffnen jeder Kiste im Schnitt bringt: Preis mit Schlüssel, Wert des Inhalts, Rendite, Gewinnchance und Preistrend der Kiste auf Steam über 90 Tage. Die beste Rendite zuerst.",
            Kind::Reads,
            json!({
                "query": text("Nur Kisten, deren Name das enthält"),
                "limit": number("Höchstens so viele, sonst alle"),
                "prices": prices(),
            }),
            &[],
        ),
        (
            "delete_trade_up",
            "Trade-Up löschen",
            "Löscht einen gespeicherten Trade-Up für immer.",
            Kind::Writes,
            json!({ "id": number("id aus trade_ups") }),
            &["id"],
        ),
    ]
}

pub fn list() -> Vec<Value> {
    let shown = all().into_iter();
    shown
        .map(|(name, title, about, kind, properties, required)| {
            json!({
                "name": name,
                "title": title,
                "description": about,
                "inputSchema": {
                    "type": "object",
                    "properties": properties,
                    "required": required,
                    "additionalProperties": false,
                },
                "annotations": {
                    "title": title,
                    "readOnlyHint": matches!(kind, Kind::Reads),
                    "destructiveHint": matches!(kind, Kind::Writes),
                    "openWorldHint": false,
                },
            })
        })
        .collect()
}

fn grade(item: &Value) -> Option<&'static str> {
    let name = item["name"].as_str()?;
    let color = item["rarityColor"].as_str()?;
    let is_weapon_skin = !name.starts_with('★') && split_name(name).wear.is_some();
    let known = GRADES.iter().find(|(known, _)| *known == color);
    known.filter(|_| is_weapon_skin).map(|(_, grade)| *grade)
}

fn slim(value: Value) -> Value {
    match value {
        Value::Array(rows) => rows.into_iter().map(slim).collect(),
        Value::Object(fields) if fields.contains_key("rarityColor") => {
            fields.get("name").cloned().unwrap_or_default()
        }
        Value::Object(mut fields) => {
            if let Some(grade) = fields.get("item").and_then(grade) {
                fields.insert("rarity".into(), grade.into());
            }
            let kept = fields
                .into_iter()
                .filter(|(key, value)| !value.is_null() && !NOISE.contains(&key.as_str()));
            Value::Object(kept.map(|(key, value)| (key, slim(value))).collect())
        }
        Value::Number(number) if number.is_f64() => {
            let exact = number.as_f64().unwrap_or_default();
            json!((exact * 1e6).round() / 1e6)
        }
        other => other,
    }
}

fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn first(value: &Value, most: usize) -> Value {
    rows(value).take(most).cloned().collect()
}

fn contains(value: &Value, query: &str) -> bool {
    let text = value.as_str().unwrap_or_default();
    text.to_lowercase().contains(&query.to_lowercase())
}

fn contract(contract: &Value, picks: &[Value]) -> Value {
    let mut skins: Vec<Value> = Vec::new();
    for (index, input) in rows(&contract["inputs"]).enumerate() {
        let is_owned = picks.get(index).is_some_and(|pick| pick["owned"] == true);
        let float = match input["floatKnown"] == true {
            true => "floatValue",
            false => "estimatedFloat",
        };
        let mut skin = json!({ "name": input["item"]["name"], float: input["floatValue"] });
        if is_owned {
            skin["owned"] = json!(true);
        }
        let known = skins.iter_mut().find(|known| {
            ["name", "floatValue", "estimatedFloat", "owned"]
                .iter()
                .all(|field| known.get(field) == skin.get(field))
        });
        let Some(known) = known else {
            skin["quantity"] = json!(1);
            skin["costCents"] = input["costCents"].clone();
            skins.push(skin);
            continue;
        };
        known["quantity"] = json!(known["quantity"].as_u64().unwrap_or_default() + 1);
        let both = known["costCents"].as_i64().zip(input["costCents"].as_i64());
        known["costCents"] = json!(both.map(|(sum, cost)| sum + cost));
    }
    let mut shown = contract.clone();
    shown["skins"] = json!(skins);
    if let Some(fields) = shown.as_object_mut() {
        fields.remove("inputs");
    }
    slim(shown)
}

fn trade_up(trade_up: &Value) -> Value {
    let mut shown = trade_up.clone();
    if trade_up["contract"].is_null() {
        shown["contract"] = json!("Lässt sich gerade nicht berechnen");
        return slim(shown);
    }
    let picks: Vec<Value> = rows(&trade_up["picks"]).cloned().collect();
    shown["contract"] = contract(&trade_up["contract"], &picks);
    if let Some(fields) = shown.as_object_mut() {
        fields.remove("picks");
    }
    slim(shown)
}

fn case(case: &Value) -> Value {
    let cents = |field: &str| case[field].as_i64().unwrap_or_default();
    let cost = cents("caseCents") + cents("keyCents");
    let mut shown = case.clone();
    shown["costCents"] = json!(cost);
    shown["expectedCents"] = json!(cents("contentsCents") - cost);
    let share = cents("contentsCents") as f64 / cost.max(1) as f64;
    shown["roiPercent"] = json!(((share - 1.0) * 1_000.0).round() / 10.0);
    slim(shown)
}

fn loadout(loadout: &Value) -> Value {
    let price = |name: &Value| {
        let known = rows(&loadout["skins"]).find(|skin| skin["name"] == *name)?;
        let own = rows(&known["conditions"]).find(|variant| variant["item"]["name"] == *name)?;
        own["buy"]["lowCents"].as_i64()
    };
    let filled = rows(&loadout["slots"]).filter(|slot| !slot["skin"].is_null());
    let skins: Vec<Value> = filled
        .map(|slot| {
            let place = Some(&slot["weapon"]).filter(|weapon| !weapon.is_null());
            json!({
                "team": slot["team"],
                "place": place.unwrap_or(&slot["group"]),
                "name": slot["skin"],
                "lowCents": price(&slot["skin"]),
            })
        })
        .collect();
    slim(json!({
        "id": loadout["id"],
        "name": loadout["name"],
        "budgetCents": loadout["budgetCents"],
        "skins": skins,
    }))
}

fn owned(item: &Value) -> Value {
    slim(json!({
        "name": item["item"]["name"],
        "rarity": grade(&item["item"]),
        "quantity": item["quantity"],
        "floatValue": item["floatValue"],
        "marketable": item["marketable"],
        "tradable": item["tradable"],
        "tradableAfter": item["tradableAfter"],
        "bestSellCents": item["bestSellCents"],
        "bestSellMarket": item["bestSellMarket"],
        "instantSellCents": item["instantSellCents"],
        "paidCents": item["purchase"]["priceCents"],
    }))
}

fn given<T: DeserializeOwned>(args: Value) -> Result<T, Failure> {
    let args = match args {
        Value::Null => Value::Object(Map::new()),
        args => args,
    };
    serde_json::from_value(args).map_err(|error| {
        let message = format!("Die Angaben passen nicht: {error}");
        Failure::new(StatusCode::BAD_REQUEST, "invalid_input", &message)
    })
}

#[derive(Deserialize)]
struct Filter {
    query: Option<String>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

#[derive(Deserialize)]
struct Numbered {
    id: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Watched {
    side: String,
    name: String,
    quantity: Option<u32>,
    target_cents: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Place {
    place: String,
    query: Option<String>,
    max_cents: Option<i64>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Affordable {
    max_cost_cents: Option<i64>,
    #[serde(default)]
    prices: Prices,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Prices {
    #[default]
    Steam,
    Markets,
}

#[derive(Deserialize)]
struct Priced {
    #[serde(default)]
    prices: Prices,
}

#[derive(Deserialize)]
struct Cases {
    query: Option<String>,
    limit: Option<usize>,
    #[serde(default)]
    prices: Prices,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pick {
    name: String,
    quantity: Option<usize>,
    float_value: Option<f64>,
    #[serde(default)]
    owned: bool,
}

#[derive(Deserialize)]
struct Planned {
    id: Option<i64>,
    #[serde(default)]
    name: String,
    note: Option<String>,
    skins: Vec<Pick>,
    #[serde(default)]
    prices: Prices,
}

const MOST_PICKS: usize = 11;

fn picks(skins: &[Pick]) -> Vec<Value> {
    let each = skins.iter().flat_map(|skin| {
        let pick =
            json!({ "name": skin.name, "floatValue": skin.float_value, "owned": skin.owned });
        std::iter::repeat_n(pick, skin.quantity.unwrap_or(1).min(MOST_PICKS))
    });
    each.take(MOST_PICKS).collect()
}

struct Caller<'a> {
    shared: &'a Arc<Shared>,
    guest: Option<String>,
}

impl Caller<'_> {
    async fn ask(&self, command: &str, args: Value) -> Result<Value, Failure> {
        let backend = &self.shared.backend;
        let answer = backend.dispatch(self.guest.clone(), command.into(), args);
        Ok(answer.await?)
    }

    async fn watch(&self, wanted: Watched) -> Result<Value, Failure> {
        let name = wanted.name.trim();
        let known = self.ask("list_entries", json!({})).await?;
        let entry = rows(&known)
            .find(|entry| entry["side"] == wanted.side && entry["item"]["name"] == name);
        let Some(entry) = entry else {
            let entry = json!({
                "side": wanted.side,
                "name": name,
                "quantity": wanted.quantity.unwrap_or(1),
                "targetCents": wanted.target_cents,
            });
            return self.ask("add_entry", json!({ "entry": entry })).await;
        };
        let mut entry = entry.clone();
        if let Some(quantity) = wanted.quantity {
            entry["quantity"] = json!(quantity);
        }
        if let Some(cents) = wanted.target_cents {
            entry["targetCents"] = json!(cents);
        }
        self.ask("update_entry", json!({ "entry": entry })).await
    }

    async fn save_trade_up(&self, wanted: Planned) -> Result<Value, Failure> {
        let mut note = json!(wanted.note);
        if let (Some(id), None) = (wanted.id, &wanted.note) {
            let known = self.ask("list_trade_ups", json!({})).await?;
            let known = rows(&known).find(|known| known["id"] == id);
            note = known.map(|known| known["note"].clone()).unwrap_or_default();
        }
        let draft = json!({
            "id": wanted.id,
            "name": wanted.name,
            "note": note,
            "byAi": true,
            "picks": picks(&wanted.skins),
        });
        let args = json!({ "tradeUp": draft, "prices": wanted.prices });
        self.ask("save_trade_up", args).await
    }

    async fn overview(&self) -> Result<Value, Failure> {
        let state = self.ask("get_state", json!({})).await?;
        let depot = self.ask("get_depot", json!({})).await?;
        let count = async |command| {
            let known = self.ask(command, json!({})).await?;
            Ok::<_, Failure>(rows(&known).count())
        };
        let days: Vec<_> = rows(&depot["days"]).collect();
        let sites = rows(&state["markets"]).filter(|market| market["health"] == "ok");
        Ok(slim(json!({
            "steamName": state["account"]["name"],
            "pricesAt": state["lastRefreshAt"],
            "sitesWithPrices": sites.count(),
            "depotDays": days[days.len().saturating_sub(SHOWN_DAYS)..],
            "earnedCents": depot["settledCents"],
            "watchlist": count("list_entries").await?,
            "loadouts": count("list_loadouts").await?,
            "tradeUps": count("list_trade_ups").await?,
        })))
    }

    async fn inventory(&self, filter: Filter) -> Result<Value, Failure> {
        let known = self.ask("get_inventory", json!({})).await?;
        let query = filter.query.unwrap_or_default();
        let mut items: Vec<_> = rows(&known["items"])
            .filter(|item| contains(&item["item"]["name"], &query))
            .collect();
        items.sort_by_key(|item| -item["bestSellCents"].as_i64().unwrap_or_default());
        let shown = items.iter().take(filter.limit.unwrap_or(100));
        Ok(slim(json!({
            "totalCents": known["totalBestCents"],
            "fetchedAt": known["fetchedAt"],
            "hiddenBySteam": known["hiddenCount"],
            "found": items.len(),
            "items": shown.map(|item| owned(item)).collect::<Vec<_>>(),
        })))
    }

    async fn skin(&self, name: &str) -> Result<Value, Failure> {
        let skin = self.ask("get_skin", json!({ "name": name })).await?;
        let offers = self.ask("compare_item", json!({ "name": name })).await?;
        let insights = self.ask("skin_insights", json!({ "names": [name] }));
        let insights = insights.await?;
        Ok(slim(json!({
            "name": name,
            "conditions": skin["variants"],
            "details": skin["details"],
            "buy": first(&offers["buy"], MOST_OFFERS),
            "sell": first(&offers["sell"], MOST_OFFERS),
            "sellNow": first(&offers["sellNow"], MOST_OFFERS),
            "signal": insights[0]["signal"],
            "bid": insights[0]["bid"],
            "alternatives": insights[0]["alternatives"],
        })))
    }

    async fn plan(&self) -> Result<Value, Failure> {
        let state = self.ask("get_state", json!({})).await?;
        let options = json!({ "options": state["settings"]["planOptions"] });
        let plan = self.ask("compute_plan", options).await?;
        let swaps = self.ask("swap_options", json!({})).await?;
        Ok(slim(json!({ "plan": plan, "swaps": swaps })))
    }

    async fn options(&self, wanted: Place) -> Result<Value, Failure> {
        let (group, weapon) = match GEAR.contains(&wanted.place.as_str()) {
            true => (wanted.place.as_str(), None),
            false => ("rifle", Some(&wanted.place)),
        };
        let args = json!({ "group": group, "weapon": weapon });
        let known = self.ask("loadout_options", args).await?;
        let query = wanted.query.unwrap_or_default();
        let low = |option: &Value| option["lowCents"].as_i64();
        let mut found: Vec<_> = rows(&known)
            .filter(|option| {
                contains(&option["item"]["name"], &query)
                    || rows(&option["collections"]).any(|name| contains(name, &query))
            })
            .filter(|option| {
                let most = wanted.max_cents;
                most.is_none_or(|most| low(option).is_some_and(|cents| cents <= most))
            })
            .collect();
        found.sort_by_key(|option| -low(option).unwrap_or_default());
        let count = found.len();
        found.truncate(wanted.limit.unwrap_or(40));
        Ok(slim(json!({ "found": count, "skins": found })))
    }

    async fn run(&self, name: &str, args: Value) -> Result<Value, Failure> {
        match name {
            "overview" => self.overview().await,
            "inventory" => self.inventory(given(args)?).await,
            "search_skins" => {
                let Filter { query, limit } = given(args)?;
                let args =
                    json!({ "query": query.unwrap_or_default(), "limit": limit.unwrap_or(20) });
                Ok(slim(self.ask("search_skins", args).await?))
            }
            "skin" => self.skin(&given::<Named>(args)?.name).await,
            "bargains" => {
                let limit = given::<Filter>(args)?.limit.unwrap_or(20);
                let found = self.ask("list_bargains", json!({})).await?;
                Ok(slim(first(&found, limit)))
            }
            "watchlist" => Ok(slim(self.ask("list_entries", json!({})).await?)),
            "watch_skin" => Ok(slim(self.watch(given(args)?).await?)),
            "unwatch_skin" => self.delete("remove_entry", args).await,
            "trade_plan" => self.plan().await,
            "loadouts" => {
                let known = self.ask("list_loadouts", json!({})).await?;
                Ok(rows(&known).map(loadout).collect())
            }
            "loadout_options" => self.options(given(args)?).await,
            "save_loadout" => {
                let saved = self.ask("build_loadout", json!({ "wish": args })).await?;
                Ok(loadout(&saved))
            }
            "delete_loadout" => self.delete("remove_loadout", args).await,
            "find_trade_ups" => {
                let wanted: Affordable = given(args)?;
                let args =
                    json!({ "maxCostCents": wanted.max_cost_cents, "prices": wanted.prices });
                let found = self.ask("find_trade_ups", args).await?;
                Ok(rows(&found).map(|found| contract(found, &[])).collect())
            }
            "check_trade_up" => {
                let wanted: Planned = given(args)?;
                let picks = picks(&wanted.skins);
                let args = json!({ "picks": picks, "prices": wanted.prices });
                Ok(contract(&self.ask("check_contract", args).await?, &picks))
            }
            "cases" => {
                let wanted: Cases = given(args)?;
                let args = json!({ "prices": wanted.prices });
                let known = self.ask("list_cases", args).await?;
                let query = wanted.query.unwrap_or_default();
                let found = rows(&known).filter(|case| contains(&case["item"]["name"], &query));
                Ok(found
                    .take(wanted.limit.unwrap_or(usize::MAX))
                    .map(case)
                    .collect())
            }
            "craft_skin" => {
                let name = given::<Named>(args)?.name;
                let mut plan = self.ask("build_plan", json!({ "name": name })).await?;
                if plan.is_null() {
                    return Ok(json!(
                        "Für diesen Skin ist kein Vertrag mit allen Preisen bekannt."
                    ));
                }
                plan["contract"] = contract(&plan["contract"], &[]);
                Ok(slim(plan))
            }
            "trade_ups" => {
                let args = json!({ "prices": given::<Priced>(args)?.prices });
                let known = self.ask("list_trade_ups", args).await?;
                Ok(rows(&known).map(trade_up).collect())
            }
            "save_trade_up" => Ok(trade_up(&self.save_trade_up(given(args)?).await?)),
            "delete_trade_up" => self.delete("remove_trade_up", args).await,
            _ => Err(Failure::not_found()),
        }
    }

    async fn delete(&self, command: &str, args: Value) -> Result<Value, Failure> {
        let id = given::<Numbered>(args)?.id;
        self.ask(command, json!({ "id": id })).await?;
        Ok(json!("Gelöscht"))
    }
}

pub async fn call(
    shared: &Arc<Shared>,
    guest: Option<String>,
    name: &str,
    args: Value,
) -> Option<Result<Value, Failure>> {
    if !all().iter().any(|(known, ..)| *known == name) {
        return None;
    }
    Some(Caller { shared, guest }.run(name, args).await)
}
