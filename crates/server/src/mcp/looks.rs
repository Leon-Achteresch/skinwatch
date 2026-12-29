use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::Deserialize;
use serde_json::{Value, json};
use skinwatch_core::types::Team;
use skinwatch_engine::{has_weapon, kind_of_picture};
use tokio::sync::broadcast::Receiver;
use tokio::sync::broadcast::error::RecvError;
use tokio::time::{Instant, timeout_at};
use url::form_urlencoded::Serializer;

use super::tools::{Caller, Numbered, contains, given, rows, slim};
use crate::ServerEvent;
use crate::routes::Failure;
use crate::viewer;

const LONGEST_WAIT: u64 = 45;
const RENDER_WAIT: u64 = 40;
const RENDER_PATIENCE: Duration = Duration::from_secs(15);
const MOST_VIEWS: usize = 8;
const MOST_PICTURES: usize = 8;
const AGENT: &str = "Agent";
const KNIFE: &str = "Messer";
const GLOVES: &str = "Handschuhe";
const FLOATS: [(&str, f64); 5] = [
    ("(Factory New)", 0.02),
    ("(Minimal Wear)", 0.09),
    ("(Field-Tested)", 0.21),
    ("(Well-Worn)", 0.4),
    ("(Battle-Scarred)", 0.6),
];

struct Watch {
    events: Receiver<ServerEvent>,
    until: Instant,
}

impl Watch {
    async fn changed(&mut self) -> bool {
        loop {
            match timeout_at(self.until, self.events.recv()).await {
                Err(_) | Ok(Err(RecvError::Closed)) => return false,
                Ok(Err(RecvError::Lagged(_))) => return true,
                Ok(Ok(event)) if event.name == "looks-updated" => return true,
                Ok(Ok(_)) => {}
            }
        }
    }
}

pub struct Found {
    pub text: Value,
    pub pictures: Vec<Value>,
}

impl From<Value> for Found {
    fn from(text: Value) -> Self {
        Self {
            text,
            pictures: Vec::new(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tried {
    id: Option<i64>,
    #[serde(default)]
    name: String,
    note: Option<String>,
    skins: Value,
}

#[derive(Deserialize)]
struct Waited {
    id: i64,
    seconds: Option<u64>,
}

#[derive(Deserialize)]
struct Watched {
    id: i64,
    weapon: Option<String>,
}

#[derive(Deserialize)]
struct Named {
    names: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Matched {
    place: String,
    #[serde(default)]
    to: Vec<String>,
    #[serde(default)]
    colors: Vec<String>,
    max_cents: Option<i64>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Sited {
    buy: Option<Vec<Value>>,
    sell: Option<Vec<Value>>,
    loadout_id: Option<i64>,
    suggestion_id: Option<i64>,
    #[serde(default)]
    instant_only: bool,
    limit: Option<usize>,
}

fn category(piece: &Value) -> &str {
    piece["item"]["category"].as_str().unwrap_or_default()
}

fn name(piece: &Value) -> &str {
    piece["item"]["name"].as_str().unwrap_or_default()
}

fn is_held(piece: &Value) -> bool {
    ![AGENT, GLOVES].contains(&category(piece))
}

fn place(piece: &Value) -> &str {
    piece["place"].as_str().unwrap_or_default()
}

fn carries(agent: &Value, weapon: &Value) -> bool {
    let team = match place(agent) {
        "Agent CT" => Team::Ct,
        _ => Team::T,
    };
    category(weapon) == KNIFE || has_weapon(team, place(weapon))
}

fn rendered(look: &Value) -> Vec<&str> {
    let pieces: Vec<&Value> = rows(&look["pieces"]).collect();
    let gloves = pieces.iter().filter(|piece| category(piece) == GLOVES);
    let has_choice = gloves.count() > 1;
    if !pieces.iter().any(|piece| is_held(piece)) {
        return Vec::new();
    }
    let mut shown: Vec<&Value> = pieces.clone();
    shown.retain(|piece| is_held(piece) || has_choice && category(piece) == GLOVES);
    shown.sort_by_key(|piece| {
        let first = pieces.iter().position(|other| place(other) == place(piece));
        (
            [KNIFE, GLOVES]
                .iter()
                .position(|kind| *kind == category(piece)),
            first,
        )
    });
    shown.into_iter().map(name).take(MOST_PICTURES).collect()
}

fn chosen(look: &Value) -> Vec<&Value> {
    let mut chosen: Vec<&Value> = Vec::new();
    for piece in rows(&look["pieces"]) {
        match chosen.iter_mut().find(|known| place(known) == place(piece)) {
            Some(known) if known["liked"] != true && piece["liked"] == true => *known = piece,
            Some(known) if known["liked"] == false && piece["liked"].is_null() => *known = piece,
            Some(_) => {}
            None => chosen.push(piece),
        }
    }
    chosen
}

fn float_of(piece: &Value) -> f64 {
    let usual = || {
        let mut floats = FLOATS.iter();
        floats
            .find(|(wear, _)| name(piece).ends_with(wear))
            .map(|(_, float)| *float)
    };
    piece["floatValue"].as_f64().or_else(usual).unwrap_or(0.02)
}

fn wish(name: &Value) -> Value {
    match name {
        Value::String(name) => json!({ "name": name, "quantity": 1 }),
        named => {
            json!({ "name": named["name"], "quantity": named["quantity"].as_u64().unwrap_or(1) })
        }
    }
}

fn shown(look: &Value) -> Value {
    let pieces = rows(&look["pieces"]).map(|piece| {
        json!({
            "name": name(piece),
            "place": place(piece),
            "floatValue": piece["floatValue"],
            "paintSeed": piece["paintSeed"],
            "stickers": rows(&piece["stickers"]).map(|sticker| &sticker["name"]).collect::<Vec<_>>(),
            "lowCents": piece["buy"]["lowCents"],
            "lowMarket": piece["buy"]["lowMarketName"],
            "owned": piece["owned"],
            "liked": piece["liked"],
            "comment": piece["comment"],
        })
    });
    let missing = chosen(look)
        .into_iter()
        .filter(|piece| piece["owned"] != true);
    let missing: Vec<_> = missing
        .map(|piece| piece["buy"]["lowCents"].as_i64())
        .collect();
    slim(json!({
        "id": look["id"],
        "name": look["name"],
        "note": look["note"],
        "updatedAt": look["updatedAt"],
        "answeredAt": look["answeredAt"],
        "liked": look["liked"],
        "comment": look["comment"],
        "missingCents": missing.iter().flatten().sum::<i64>(),
        "withoutPrice": missing.iter().filter(|cents| cents.is_none()).count(),
        "skins": pieces.collect::<Vec<_>>(),
    }))
}

fn taste(looks: &Value) -> Value {
    let judged = |liked: bool| -> Vec<Value> {
        let answers = rows(looks).flat_map(|look| {
            let pieces = rows(&look["pieces"]).map(|piece| (&piece["item"]["name"], piece));
            pieces.chain(rows(&look["past"]).map(|past| (&past["name"], past)))
        });
        let mut found: Vec<Value> = Vec::new();
        for (name, answer) in answers.filter(|(_, answer)| answer["liked"] == liked) {
            if found.iter().all(|known| known["name"] != *name) {
                found.push(slim(json!({ "name": name, "comment": answer["comment"] })));
            }
        }
        found
    };
    json!({ "liked": judged(true), "disliked": judged(false) })
}

fn picture(kind: &str, encoded: &str) -> Value {
    json!({ "type": "image", "mimeType": kind, "data": encoded })
}

impl Caller<'_> {
    async fn looks(&self) -> Result<Value, Failure> {
        self.ask("list_looks", json!({})).await
    }

    async fn look(&self, id: i64) -> Result<Value, Failure> {
        let looks = self.looks().await?;
        let found = rows(&looks).find(|look| look["id"] == id).cloned();
        found.ok_or_else(|| {
            Failure::new(
                axum::http::StatusCode::NOT_FOUND,
                "not_found",
                "Diesen Vorschlag gibt es nicht mehr.",
            )
        })
    }

    fn views(&self, look: &Value) -> Vec<Value> {
        let Some(base) = viewer::link(self.shared, &self.device) else {
            return Vec::new();
        };
        let pieces = chosen(look);
        let gloves = pieces.iter().find(|piece| category(piece) == GLOVES);
        let agents = pieces.iter().filter(|piece| category(piece) == AGENT);
        let held = pieces.iter().filter(|piece| is_held(piece));
        held.take(MOST_VIEWS)
            .map(|piece| {
                let mut query = Serializer::new(String::new());
                query
                    .append_pair("name", name(piece))
                    .append_pair("view", "fpv")
                    .append_pair("float", &float_of(piece).to_string())
                    .append_pair(
                        "seed",
                        &piece["paintSeed"].as_u64().unwrap_or(1).to_string(),
                    );
                if let Some(gloves) = gloves {
                    query
                        .append_pair("loadout_gloves", name(gloves))
                        .append_pair("loadout_gloves_float", &float_of(gloves).to_string());
                }
                if let Some(agent) = agents.clone().find(|agent| carries(agent, piece)) {
                    query.append_pair("loadout_agent", name(agent));
                }
                json!({ "weapon": name(piece), "url": format!("{base}?{}", query.finish()) })
            })
            .collect()
    }

    async fn try_on(&self, args: Value) -> Result<Value, Failure> {
        let wanted: Tried = given(args)?;
        let draft = json!({
            "id": wanted.id,
            "name": wanted.name,
            "note": wanted.note,
            "author": self.author,
            "skins": wanted.skins,
        });
        let look = self.ask("save_look", json!({ "look": draft })).await?;
        let mut saved = shown(&look);
        saved["appOpen"] = json!(self.is_watched());
        saved["views"] = json!(self.views(&look));
        Ok(saved)
    }

    async fn follow(&self, seconds: u64) -> Result<Watch, Failure> {
        let events = self.shared.backend.listen(self.guest.clone()).await?;
        let until = Instant::now() + Duration::from_secs(seconds);
        Ok(Watch { events, until })
    }

    async fn wait_for_answer(&self, args: Value) -> Result<Value, Failure> {
        let Waited { id, seconds } = given(args)?;
        let seconds = seconds.unwrap_or(LONGEST_WAIT).min(LONGEST_WAIT);
        let mut watch = self.follow(seconds).await?;
        loop {
            let look = self.look(id).await?;
            let answered = !look["answeredAt"].is_null();
            if answered || !watch.changed().await {
                return Ok(json!({ "answered": answered, "suggestion": shown(&look) }));
            }
        }
    }

    async fn flat_pictures(&self, names: &[&str]) -> Vec<Value> {
        let loads = names.iter().map(|name| {
            let backend = &self.shared.backend;
            backend.picture(self.guest.clone(), (*name).to_owned())
        });
        let loaded = futures::future::join_all(loads).await.into_iter();
        loaded
            .zip(names)
            .filter_map(|(bytes, name)| {
                let bytes = bytes.ok()?;
                let title = json!({ "type": "text", "text": name });
                Some([
                    title,
                    picture(kind_of_picture(&bytes)?, &STANDARD.encode(&bytes)),
                ])
            })
            .flatten()
            .collect()
    }

    async fn rendered_picture(&self, id: i64, weapon: &str) -> Result<Option<Value>, Failure> {
        let args = json!({ "id": id, "weapon": weapon });
        let known = self.ask("look_picture", args).await?;
        let parts = known.as_str().and_then(|url| {
            let (kind, encoded) = url.strip_prefix("data:")?.split_once(";base64,")?;
            Some(picture(kind, encoded))
        });
        Ok(parts)
    }

    async fn look_at(&self, args: Value) -> Result<Found, Failure> {
        let Watched { id, weapon } = given(args)?;
        let is_wanted = |name: &str| {
            let mut weapon = weapon.iter();
            weapon.all(|weapon| contains(&json!(name), weapon))
        };
        let mut watch = self.follow(RENDER_WAIT).await?;
        let end = watch.until;
        let mut known = None;
        let (look, ready) = loop {
            let look = self.look(id).await?;
            let mut wanted = rendered(&look);
            wanted.retain(|name| is_wanted(name));
            let mut ready = wanted.clone();
            ready.retain(|name| rows(&look["pictures"]).any(|known| known == name));
            if known != Some(ready.len()) {
                known = Some(ready.len());
                watch.until = end.min(Instant::now() + RENDER_PATIENCE);
            }
            let is_complete = ready.len() == wanted.len();
            let ready: Vec<_> = ready.into_iter().map(str::to_owned).collect();
            if is_complete || !self.is_watched() || !watch.changed().await {
                break (look, ready);
            }
        };
        let mut pictures = Vec::new();
        for name in &ready {
            if let Some(picture) = self.rendered_picture(id, name).await? {
                pictures.push(json!({ "type": "text", "text": name }));
                pictures.push(picture);
            }
        }
        let is_real = !pictures.is_empty();
        if !is_real {
            let mut names: Vec<_> = rows(&look["pieces"]).map(name).collect();
            names.retain(|name| is_wanted(name));
            if weapon.is_none() || names.is_empty() {
                names = chosen(&look).into_iter().map(name).collect();
            }
            names.truncate(MOST_PICTURES);
            pictures = self.flat_pictures(&names).await;
        }
        let about = if is_real {
            "So sieht es im Spiel aus der Hand aus. Steht ein Handschuh dabei, siehst du die erste Waffe mit genau diesen Handschuhen."
        } else if self.is_watched() {
            "Noch kein 3D-Bild: Die App des Nutzers ist offen, macht aber gerade keins. Vielleicht ist sie nur auf dem Handy offen oder eine alte Version. Das sind die Vorschaubilder der Teile. Mit einem Browser kannst du views öffnen."
        } else {
            "Noch kein 3D-Bild, weil die App des Nutzers gerade nicht offen ist. Das sind die Vorschaubilder der Teile. Mit einem Browser kannst du views öffnen."
        };
        Ok(Found {
            text: json!({ "rendered": is_real, "about": about, "views": self.views(&look) }),
            pictures,
        })
    }

    async fn matching(&self, args: Value) -> Result<Value, Failure> {
        let wanted: Matched = given(args)?;
        let (group, weapon) = super::tools::place_of(&wanted.place);
        let wish = json!({
            "group": group,
            "weapon": weapon,
            "to": wanted.to,
            "colors": wanted.colors,
            "maxCents": wanted.max_cents,
            "limit": wanted.limit.unwrap_or(20),
        });
        let found = self.ask("match_skins", json!({ "wish": wish })).await?;
        Ok(slim(found))
    }

    async fn missing_for(&self, wanted: &Sited) -> Result<Option<Vec<Value>>, Failure> {
        if let Some(id) = wanted.suggestion_id {
            let look = self.look(id).await?;
            let missing = chosen(&look)
                .into_iter()
                .filter(|piece| piece["owned"] != true);
            let missing = missing.map(|piece| wish(&piece["item"]["name"]));
            return Ok(Some(missing.collect()));
        }
        let Some(id) = wanted.loadout_id else {
            return Ok(None);
        };
        let loadouts = self.ask("list_loadouts", json!({})).await?;
        let loadout = rows(&loadouts).find(|loadout| loadout["id"] == id);
        let loadout = loadout.ok_or_else(Failure::not_found)?;
        let inventory = self.ask("get_inventory", json!({})).await?;
        let owns = |name: &Value| rows(&inventory["items"]).any(|own| own["item"]["name"] == *name);
        let mut missing: Vec<Value> = Vec::new();
        for slot in rows(&loadout["slots"]) {
            let skin = &slot["skin"];
            let is_new = missing.iter().all(|known| known["name"] != *skin);
            if !skin.is_null() && is_new && !owns(skin) {
                missing.push(wish(skin));
            }
        }
        Ok(Some(missing))
    }

    async fn one_site(&self, args: Value) -> Result<Value, Failure> {
        let wanted: Sited = given(args)?;
        let missing = self.missing_for(&wanted).await?;
        let wishes = |names: &Option<Vec<Value>>| -> Vec<Value> {
            names.iter().flatten().map(wish).collect()
        };
        let (mut buy, mut sell) = (wishes(&wanted.buy), wishes(&wanted.sell));
        let uses_list = missing.is_none() && buy.is_empty() && sell.is_empty();
        buy.extend(missing.into_iter().flatten());
        if uses_list {
            let entries = self.ask("list_entries", json!({})).await?;
            for entry in rows(&entries).filter(|entry| entry["inPlan"] == true) {
                let entry_wish =
                    json!({ "name": entry["item"]["name"], "quantity": entry["quantity"] });
                match entry["side"] == "buy" {
                    true => buy.push(entry_wish),
                    false => sell.push(entry_wish),
                }
            }
        }
        let args = json!({ "buy": buy, "sell": sell, "instantOnly": wanted.instant_only });
        let deals = self.ask("one_site_deals", args).await?;
        let sites = rows(&deals)
            .take(wanted.limit.unwrap_or(6))
            .map(|deal| {
                let plan = &deal["plan"];
                let steps = |side: &str| -> Vec<Value> {
                    let steps = rows(&plan["steps"]).filter(|step| step["side"] == side);
                    steps
                        .map(|step| {
                            json!({
                                "name": step["item"]["name"],
                                "quantity": step["quantity"],
                                "amountCents": step["amountCents"],
                                "instant": step["offer"]["instant"],
                                "url": step["offer"]["url"],
                                "warnings": step["offer"]["warnings"],
                            })
                        })
                        .collect()
                };
                let unplaced: Vec<_> = rows(&plan["unplaced"])
                    .map(|entry| {
                        let reason = match (&entry["side"], &entry["reason"]) {
                            (side, reason) if side == "sell" && reason == "noOffer" => &json!("nobodyBuysItHere"),
                            (_, reason) => reason,
                        };
                        json!({ "name": entry["item"]["name"], "side": entry["side"], "reason": reason })
                    })
                    .collect();
                json!({
                    "site": deal["marketName"],
                    "id": deal["marketId"],
                    "registered": deal["registered"],
                    "everythingHere": unplaced.is_empty(),
                    "payoutPossible": deal["payoutPossible"],
                    "saleMoneyBuysDirectly": deal["balanceReusable"],
                    "swap": deal["trades"],
                    "netCents": plan["netCents"],
                    "payInCents": plan["upfrontCents"],
                    "stuckAsBalanceCents": plan["stuckCents"],
                    "feesCents": plan["feesCents"],
                    "sell": steps("sell"),
                    "buy": steps("buy"),
                    "missing": unplaced,
                })
            });
        Ok(slim(
            json!({ "buy": buy, "sell": sell, "sites": sites.collect::<Vec<_>>() }),
        ))
    }

    pub async fn run_look(&self, tool: &str, args: Value) -> Option<Result<Found, Failure>> {
        let found = match tool {
            "try_on" => self.try_on(args).await,
            "suggestions" => self.looks().await.map(|looks| {
                let all: Vec<_> = rows(&looks).map(shown).collect();
                json!({ "taste": taste(&looks), "suggestions": all })
            }),
            "wait_for_answer" => self.wait_for_answer(args).await,
            "remove_suggestion" => match given::<Numbered>(args) {
                Ok(Numbered { id }) => self
                    .ask("remove_look", json!({ "id": id }))
                    .await
                    .map(|_| json!("Gelöscht")),
                Err(failure) => Err(failure),
            },
            "matching_skins" => self.matching(args).await,
            "one_site" => self.one_site(args).await,
            "look_at" => return Some(self.look_at(args).await),
            "skin_pictures" => {
                let named: Named = match given(args) {
                    Ok(named) => named,
                    Err(failure) => return Some(Err(failure)),
                };
                let names: Vec<_> = named.names.iter().map(String::as_str).collect();
                let first = &names[..names.len().min(MOST_PICTURES)];
                let pictures = self.flat_pictures(first).await;
                let text = json!({ "shown": pictures.len() / 2 });
                return Some(Ok(Found { text, pictures }));
            }
            _ => return None,
        };
        Some(found.map(Found::from))
    }

    fn is_watched(&self) -> bool {
        self.shared.is_watched(self.guest.as_deref())
    }
}

pub fn waits(tool: &str) -> bool {
    ["wait_for_answer", "look_at"].contains(&tool)
}
