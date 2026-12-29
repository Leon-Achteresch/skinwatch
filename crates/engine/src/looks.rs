use std::collections::{BTreeSet, HashMap, HashSet};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use skinwatch_core::names::{split_name, wear_name, wear_rank};
use skinwatch_core::types::{
    AppliedSticker, CatalogItem, Look, LookAnswer, LookDraft, LookPick, LookPiece, PieceAnswer,
    Team, UnixMs,
};
use skinwatch_steam::inventory::OwnedItem;

use crate::contribute::is_name;
use crate::db::{self, json};
use crate::loadouts::{TEAMS, WEAPONS, has_weapon, is_agent_of_other_team};
use crate::profile::is_photo;
use crate::state::View;
use crate::{Engine, EngineError, EngineEvent};

pub const KEY: &str = "looks";
const PICTURE: &str = "look:";
const MOST_LOOKS: usize = 40;
const MOST_SKINS: usize = 30;
const MOST_CHOICES: usize = 4;
const MOST_PAST: usize = 30;
const MOST_STICKERS: usize = 5;
const MOST_SEED: u32 = 1_000;
const MOST_PICTURES: usize = 8;
const LOOKS_WITH_PICTURES: usize = 8;
const LARGEST_PICTURE: usize = 256 * 1024;
const MAX_NAME_LENGTH: usize = 60;
const MAX_TEXT_LENGTH: usize = 600;
const WEAR_ENDS: [f64; 5] = [0.07, 0.15, 0.38, 0.45, 1.0];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredPick {
    #[serde(flatten)]
    pub pick: LookPick,
    pub liked: Option<bool>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredLook {
    pub id: i64,
    pub name: String,
    pub note: Option<String>,
    pub author: Option<String>,
    pub updated_at: UnixMs,
    pub answered_at: Option<UnixMs>,
    pub liked: Option<bool>,
    pub comment: Option<String>,
    pub picks: Vec<StoredPick>,
    pub past: Vec<PieceAnswer>,
}

fn unknown_look() -> EngineError {
    EngineError::new("not_found", "Diesen Vorschlag gibt es nicht mehr.")
}

fn refused(message: String) -> EngineError {
    EngineError::new("invalid_input", message)
}

fn cleaned(text: Option<String>) -> Result<Option<String>, EngineError> {
    let Some(text) = text else {
        return Ok(None);
    };
    let shown = text
        .chars()
        .filter(|sign| !sign.is_control() || *sign == '\n');
    let text = shown.collect::<String>().trim().to_owned();
    if text.chars().count() > MAX_TEXT_LENGTH {
        return Err(EngineError::invalid(
            "Der Text darf höchstens 600 Zeichen lang sein.",
        ));
    }
    Ok(Some(text).filter(|text| !text.is_empty()))
}

pub fn stored(connection: &Connection) -> rusqlite::Result<Vec<StoredLook>> {
    Ok(db::get(connection, KEY)?.unwrap_or_default())
}

pub fn store(connection: &Connection, all: &[StoredLook]) -> rusqlite::Result<()> {
    let kept: BTreeSet<_> = all.iter().map(|look| look.id).collect();
    for (id, key) in pictures(connection)? {
        if !kept.contains(&id) {
            db::remove(connection, &key)?;
        }
    }
    if all.is_empty() {
        return db::remove(connection, KEY);
    }
    db::put(connection, KEY, &json(&all))
}

pub fn next_id(all: &[StoredLook], at: UnixMs) -> i64 {
    let last = all.iter().map(|known| known.id).max();
    at.max(last.unwrap_or_default() + 1)
}

fn picture_key(id: i64, weapon: &str) -> String {
    format!("{PICTURE}{id}:{weapon}")
}

fn pictures(connection: &Connection) -> rusqlite::Result<Vec<(i64, String)>> {
    let mut keys = connection.prepare_cached("SELECT key FROM meta WHERE key GLOB 'look:*'")?;
    let keys = keys.query_map([], |row| row.get::<_, String>(0))?;
    let mut found = Vec::new();
    for key in keys {
        let key = key?;
        let id = key
            .strip_prefix(PICTURE)
            .and_then(|rest| rest.split_once(':'))
            .and_then(|(id, _)| id.parse().ok());
        found.push((id.unwrap_or_default(), key));
    }
    Ok(found)
}

fn weapon_of(item: &CatalogItem) -> Option<String> {
    let category = item.category.as_deref()?;
    WEAPONS.contains(&category).then(|| {
        let family = split_name(&item.name).family;
        family.split(" | ").next().unwrap_or_default().to_owned()
    })
}

fn place_of(item: &CatalogItem) -> Option<String> {
    let place = match item.category.as_deref()? {
        place @ ("Messer" | "Handschuhe") => place.to_owned(),
        "Agent" => {
            let team = match is_agent_of_other_team(item, Team::T) {
                true => "CT",
                false => "T",
            };
            format!("Agent {team}")
        }
        _ => weapon_of(item)?,
    };
    Some(place)
}

fn judged(mut past: Vec<PieceAnswer>, picks: Vec<StoredPick>) -> Vec<PieceAnswer> {
    let answers = picks.into_iter().map(|stored| PieceAnswer {
        name: stored.pick.name,
        liked: stored.liked,
        comment: stored.comment,
    });
    past.extend(answers.filter(|answer| answer.liked.is_some() || answer.comment.is_some()));
    past
}

impl View {
    fn check_look(&self, picks: &[LookPick]) -> Result<(), EngineError> {
        if picks.is_empty() || picks.len() > MOST_SKINS {
            return Err(EngineError::invalid(
                "Ein Vorschlag braucht 1 bis 30 Skins.",
            ));
        }
        let mut names = HashSet::new();
        let mut places: HashMap<String, usize> = HashMap::new();
        let mut agents = Vec::new();
        for pick in picks {
            let name = &pick.name;
            let item = self.catalog.get(name).ok_or_else(|| {
                refused(format!(
                    "{name} gibt es nicht. Such den genauen Namen mit Abnutzung."
                ))
            })?;
            let place = place_of(&item).ok_or_else(|| {
                refused(format!(
                    "{name} lässt sich nicht anprobieren. Es gehen Waffen, Messer, Handschuhe und Agents."
                ))
            })?;
            if !names.insert(name) {
                return Err(refused(format!("{name} steht doppelt im Vorschlag.")));
            }
            let count = places.entry(place).or_default();
            *count += 1;
            if *count > MOST_CHOICES {
                return Err(refused(format!(
                    "Für einen Platz gehen höchstens {MOST_CHOICES} Skins zur Auswahl. {name} ist zu viel."
                )));
            }
            self.check_piece(pick, &item)?;
            if item.category.as_deref() == Some("Agent") {
                agents.push(item);
            }
        }
        for pick in picks {
            let Some(weapon) = weapon_of(&self.item(&pick.name)) else {
                continue;
            };
            let fits = TEAMS.into_iter().any(|team| {
                let mut agents = agents.iter();
                has_weapon(team, &weapon)
                    && agents.any(|agent| !is_agent_of_other_team(agent, team))
            });
            if !agents.is_empty() && !fits {
                return Err(refused(format!(
                    "{weapon} gibt es nur auf der anderen Seite als deinen Agent. Nimm einen passenden Agent dazu."
                )));
            }
        }
        Ok(())
    }

    fn own_piece(&self, pick: LookPick, owned: &[OwnedItem]) -> LookPick {
        let is_plain =
            pick.float_value.is_none() && pick.paint_seed.is_none() && pick.stickers.is_empty();
        let mut owned = owned.iter().filter(|own| own.float_value.is_some());
        let own = owned.find(|own| is_plain && own.name == pick.name);
        let (Some(own), Some(item)) = (own, self.catalog.get(&pick.name)) else {
            return pick;
        };
        let stickers = own.stickers.iter().map(|sticker| sticker.name.clone());
        let known = |name: &String| {
            let found = self.catalog.get(name);
            found.is_some_and(|item| item.category.as_deref() == Some("Sticker"))
        };
        let exact = LookPick {
            float_value: own.float_value,
            paint_seed: own.paint_seed,
            stickers: stickers.filter(known).take(MOST_STICKERS).collect(),
            ..pick.clone()
        };
        match self.check_piece(&exact, &item) {
            Ok(()) => exact,
            Err(_) => pick,
        }
    }

    fn check_piece(&self, pick: &LookPick, item: &CatalogItem) -> Result<(), EngineError> {
        let name = &pick.name;
        if let Some(float) = pick.float_value {
            let details = self.catalog.details(name);
            let rank = split_name(name).wear.and_then(wear_rank);
            let (Some(details), Some(rank)) = (details, rank) else {
                return Err(refused(format!("{name} hat keinen Float.")));
            };
            let starts = [0.0, WEAR_ENDS[0], WEAR_ENDS[1], WEAR_ENDS[2], WEAR_ENDS[3]];
            let from = details.min_float.max(starts[rank]);
            let to = details.max_float.min(WEAR_ENDS[rank]);
            if !(from..=to).contains(&float) {
                let wear = wear_name(rank).unwrap_or_default();
                return Err(refused(format!(
                    "Float {float} passt nicht zu {name}. {wear} geht hier von {from} bis {to}."
                )));
            }
        }
        if pick.paint_seed.is_some_and(|seed| seed > MOST_SEED) {
            return Err(EngineError::invalid("Muster gehen von 0 bis 1000."));
        }
        if pick.stickers.len() > MOST_STICKERS
            || !pick.stickers.is_empty() && weapon_of(item).is_none()
        {
            return Err(refused(format!(
                "Auf {name} passen so nicht: höchstens 5 Sticker und nur auf Waffen."
            )));
        }
        let unknown = pick.stickers.iter().find(|sticker| {
            let known = self.catalog.get(sticker);
            known.is_none_or(|item| item.category.as_deref() != Some("Sticker"))
        });
        match unknown {
            Some(sticker) => Err(refused(format!("Den Sticker {sticker} gibt es nicht."))),
            None => Ok(()),
        }
    }

    fn look(
        &self,
        look: StoredLook,
        owned: &HashSet<String>,
        pictures: Vec<String>,
        now: UnixMs,
    ) -> Look {
        let pieces = look.picks.into_iter().map(|stored| {
            let StoredPick {
                pick,
                liked,
                comment,
            } = stored;
            let stickers = pick.stickers.into_iter().map(|name| AppliedSticker {
                name,
                scraped: false,
            });
            let item = self.item(&pick.name);
            LookPiece {
                place: place_of(&item).unwrap_or_default(),
                item,
                float_value: pick.float_value,
                paint_seed: pick.paint_seed,
                stickers: self.shown_stickers(&stickers.collect::<Vec<_>>(), &[]),
                buy: self.buy_range(&pick.name, now),
                owned: owned.contains(&pick.name),
                liked,
                comment,
            }
        });
        Look {
            id: look.id,
            name: look.name,
            note: look.note,
            author: look.author,
            updated_at: look.updated_at,
            answered_at: look.answered_at,
            liked: look.liked,
            comment: look.comment,
            pictures,
            pieces: pieces.collect(),
            past: look.past,
        }
    }
}

impl Engine {
    async fn shown_looks(&self, looks: Vec<StoredLook>) -> Result<Vec<Look>, EngineError> {
        let now = self.now();
        let known = self.db.call(|connection| pictures(connection)).await?;
        let owned = self.owned_items().into_iter().map(|(name, _)| name);
        let owned: HashSet<_> = owned.collect();
        let view = self.state().view();
        self.compute(move || {
            let shown = looks.into_iter().map(|look| {
                let prefix = picture_key(look.id, "");
                let pictures = known
                    .iter()
                    .filter_map(|(_, key)| key.strip_prefix(&prefix));
                let pictures = pictures.map(str::to_owned).collect();
                view.look(look, &owned, pictures, now)
            });
            shown.collect()
        })
        .await
    }

    async fn shown_look(&self, look: StoredLook) -> Result<Look, EngineError> {
        Ok(self.shown_looks(vec![look]).await?.swap_remove(0))
    }

    pub async fn list_looks(&self) -> Result<Vec<Look>, EngineError> {
        let mut known = self.db.call(|connection| stored(connection)).await?;
        known.sort_by_key(|look| (-look.updated_at, -look.id));
        self.shown_looks(known).await
    }

    pub async fn save_look(&self, draft: LookDraft) -> Result<Look, EngineError> {
        let name = draft.name.trim().to_owned();
        if !is_name(&name) || name.chars().count() > MAX_NAME_LENGTH {
            return Err(EngineError::invalid(
                "Der Name muss 1 bis 60 Zeichen lang sein.",
            ));
        }
        let note = cleaned(draft.note)?;
        let (view, inventory) = {
            let state = self.state();
            let inventory = state.inventory.as_ref();
            (state.view(), inventory.map(|stored| stored.owned.clone()))
        };
        let owned = inventory.as_ref().map_or(&[][..], |owned| &owned.items);
        let skins: Vec<_> = draft
            .skins
            .into_iter()
            .map(|pick| view.own_piece(pick, owned))
            .collect();
        view.check_look(&skins)?;
        let now = self.now();
        let (id, author) = (draft.id, draft.author);
        let saved = self.db.call(move |connection| {
            let mut all = stored(connection)?;
            let known = match id {
                Some(id) => match all.iter().position(|known| known.id == id) {
                    Some(place) => Some(all.remove(place)),
                    None => return Ok(None),
                },
                None if all.len() < MOST_LOOKS => None,
                None => return Ok(None),
            };
            let (id, mut past, note) = match known {
                Some(known) => (
                    known.id,
                    judged(known.past, known.picks),
                    note.or(known.note),
                ),
                None => (next_id(&all, now), Vec::new(), note),
            };
            let picks = skins.into_iter().map(|pick| {
                let place = past.iter().rposition(|answer| answer.name == pick.name);
                let answer = place.map(|place| past.remove(place));
                let (liked, comment) =
                    answer.map_or((None, None), |answer| (answer.liked, answer.comment));
                StoredPick {
                    pick,
                    liked,
                    comment,
                }
            });
            let picks = picks.collect();
            past.drain(..past.len().saturating_sub(MOST_PAST));
            for (_, key) in pictures(connection)?.iter().filter(|(own, _)| *own == id) {
                db::remove(connection, key)?;
            }
            let look = StoredLook {
                id,
                name,
                note,
                author,
                updated_at: now,
                answered_at: None,
                liked: None,
                comment: None,
                picks,
                past,
            };
            all.push(look.clone());
            store(connection, &all)?;
            Ok(Some(look))
        });
        let saved = saved.await?.ok_or_else(|| match id {
            Some(_) => unknown_look(),
            None => EngineError::invalid(
                "Mehr als 40 Vorschläge gehen nicht. Lösch zuerst alte Vorschläge.",
            ),
        })?;
        self.emit(EngineEvent::LooksUpdated);
        self.shown_look(saved).await
    }

    pub async fn answer_look(&self, answer: LookAnswer) -> Result<Look, EngineError> {
        let comment = cleaned(answer.comment)?;
        let mut pieces = HashMap::new();
        for piece in answer.pieces {
            pieces.insert(piece.name, (piece.liked, cleaned(piece.comment)?));
        }
        let now = self.now();
        let saved = self.db.call(move |connection| {
            let mut all = stored(connection)?;
            let Some(look) = all.iter_mut().find(|look| look.id == answer.id) else {
                return Ok(Err(unknown_look()));
            };
            if look.updated_at != answer.updated_at {
                return Ok(Err(EngineError::new(
                    "changed",
                    "Der Vorschlag hat sich gerade geändert. Sieh ihn dir an und schick dann deine Bewertung.",
                )));
            }
            let mut has_changed = false;
            for stored in &mut look.picks {
                if let Some((liked, comment)) = pieces.remove(&stored.pick.name) {
                    has_changed |= stored.liked != liked;
                    (stored.liked, stored.comment) = (liked, comment);
                }
            }
            if has_changed {
                let old = pictures(connection)?.into_iter();
                for (_, key) in old.filter(|(own, _)| *own == look.id) {
                    db::remove(connection, &key)?;
                }
            }
            look.liked = answer.liked;
            look.comment = comment;
            look.answered_at = Some(now);
            let look = look.clone();
            store(connection, &all)?;
            Ok(Ok(look))
        });
        let saved = saved.await??;
        self.emit(EngineEvent::LooksUpdated);
        self.shown_look(saved).await
    }

    pub async fn remove_look(&self, id: i64) -> Result<(), EngineError> {
        let removed = self.db.call(move |connection| {
            let mut all = stored(connection)?;
            let before = all.len();
            all.retain(|look| look.id != id);
            if all.len() < before {
                store(connection, &all)?;
            }
            Ok(all.len() < before)
        });
        if !removed.await? {
            return Err(unknown_look());
        }
        self.emit(EngineEvent::LooksUpdated);
        Ok(())
    }

    pub async fn save_look_picture(
        &self,
        id: i64,
        version: UnixMs,
        weapon: String,
        picture: String,
    ) -> Result<(), EngineError> {
        if !is_photo(&picture, LARGEST_PICTURE) {
            return Err(EngineError::invalid("Dieses Bild geht nicht."));
        }
        let saved = self.db.call(move |connection| {
            let mut all = stored(connection)?;
            all.sort_by_key(|look| (-look.updated_at, -look.id));
            all.truncate(LOOKS_WITH_PICTURES);
            let is_part = all.iter().any(|look| {
                let shown = look.answered_at.unwrap_or(look.updated_at);
                let mut picks = look.picks.iter();
                look.id == id && shown == version && picks.any(|stored| stored.pick.name == weapon)
            });
            let known = pictures(connection)?;
            let key = picture_key(id, &weapon);
            let others = known
                .iter()
                .filter(|(own, name)| *own == id && *name != key);
            if !is_part || others.count() + 1 > MOST_PICTURES {
                return Ok(false);
            }
            for (_, old) in known
                .iter()
                .filter(|(own, _)| all.iter().all(|look| look.id != *own))
            {
                db::remove(connection, old)?;
            }
            db::put(connection, &key, &json(&picture))?;
            Ok(true)
        });
        if !saved.await? {
            return Err(unknown_look());
        }
        self.emit(EngineEvent::LooksUpdated);
        Ok(())
    }

    pub async fn look_picture(
        &self,
        id: i64,
        weapon: String,
    ) -> Result<Option<String>, EngineError> {
        let key = picture_key(id, &weapon);
        self.db
            .call(move |connection| db::get(connection, &key))
            .await
    }
}
