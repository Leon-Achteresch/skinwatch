use std::cmp::Reverse;
use std::collections::{BTreeMap, HashSet};

use serde::Deserialize;
use skinwatch_core::names::split_name;
use skinwatch_core::types::{
    CatalogItem, Cents, Loadout, LoadoutDraft, LoadoutOption, LoadoutSkin, LoadoutSlot, SkinMatch,
    SkinVariant, SlotGroup, Team, UnixMs,
};

use crate::colors::{self, Color};
use crate::commands::MAX_TARGET;
use crate::contribute::is_name;
use crate::state::{State, View};
use crate::{Engine, EngineError, EngineEvent, db};

const MAX_LOADOUTS: usize = 20;
const MAX_NAME_LENGTH: usize = 40;
const MOST_MATCHES: usize = 300;
const MOST_TARGETS: usize = 20;
pub const TEAMS: [Team; 2] = [Team::T, Team::Ct];
pub const WEAPONS: [&str; 5] = [
    "Gewehr",
    "Pistole",
    "Maschinenpistole",
    "Schwere Waffe",
    "Ausrüstung",
];
const PLACES: [(SlotGroup, usize); 9] = [
    (SlotGroup::Knife, 1),
    (SlotGroup::Gloves, 1),
    (SlotGroup::Agent, 1),
    (SlotGroup::Zeus, 1),
    (SlotGroup::MusicKit, 1),
    (SlotGroup::StartPistol, 1),
    (SlotGroup::Pistol, 4),
    (SlotGroup::MidTier, 5),
    (SlotGroup::Rifle, 5),
];

type Choices = [&'static [&'static str]; 2];

const CHOICES: [(SlotGroup, Choices); 5] = [
    (SlotGroup::Zeus, [&["Zeus x27"], &["Zeus x27"]]),
    (SlotGroup::StartPistol, [&["Glock-18"], &["USP-S", "P2000"]]),
    (
        SlotGroup::Pistol,
        [
            &[
                "Desert Eagle",
                "Tec-9",
                "P250",
                "Dual Berettas",
                "CZ75-Auto",
                "R8 Revolver",
            ],
            &[
                "Desert Eagle",
                "Five-SeveN",
                "P250",
                "Dual Berettas",
                "CZ75-Auto",
                "R8 Revolver",
            ],
        ],
    ),
    (
        SlotGroup::MidTier,
        [
            &[
                "MAC-10",
                "MP7",
                "UMP-45",
                "P90",
                "XM1014",
                "MP5-SD",
                "PP-Bizon",
                "Nova",
                "M249",
                "Negev",
                "Sawed-Off",
            ],
            &[
                "MP9", "MP7", "UMP-45", "P90", "XM1014", "MP5-SD", "PP-Bizon", "Nova", "M249",
                "Negev", "MAG-7",
            ],
        ],
    ),
    (
        SlotGroup::Rifle,
        [
            &["AK-47", "AWP", "Galil AR", "SSG 08", "SG 553", "G3SG1"],
            &["M4A1-S", "M4A4", "AWP", "SSG 08", "FAMAS", "AUG", "SCAR-20"],
        ],
    ),
];
const T_FACTIONS: [&str; 6] = [
    "The Professionals",
    "Sabre",
    "Sabre Footsoldier",
    "Guerrilla Warfare",
    "Elite Crew",
    "Phoenix",
];

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct WishedSkin {
    pub name: String,
    #[serde(default)]
    pub team: Option<Team>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadoutWish {
    pub id: Option<i64>,
    pub name: Option<String>,
    pub budget_cents: Option<Cents>,
    pub skins: Vec<WishedSkin>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchWish {
    pub group: SlotGroup,
    pub weapon: Option<String>,
    #[serde(default)]
    pub to: Vec<String>,
    #[serde(default)]
    pub colors: Vec<String>,
    pub max_cents: Option<Cents>,
    pub limit: usize,
}

pub fn has_weapon(team: Team, weapon: &str) -> bool {
    let mut groups = CHOICES.iter();
    groups.any(|(group, _)| weapons(*group, team).contains(&weapon))
}

fn weapons(group: SlotGroup, team: Team) -> &'static [&'static str] {
    let choices = CHOICES.iter().find(|(known, _)| *known == group);
    choices.map_or(&[], |(_, [t, ct])| if team == Team::T { t } else { ct })
}

fn empty_slots() -> Vec<LoadoutSlot> {
    let per_team = |team| {
        PLACES.iter().flat_map(move |(group, places)| {
            (0..*places).map(move |index| LoadoutSlot {
                team,
                group: *group,
                weapon: weapons(*group, team)
                    .get(index)
                    .map(|weapon| (*weapon).into()),
                skin: None,
            })
        })
    };
    TEAMS.into_iter().flat_map(per_team).collect()
}

pub fn is_agent_of_other_team(item: &CatalogItem, team: Team) -> bool {
    item.category.as_deref() == category(SlotGroup::Agent) && {
        let faction = item.name.rsplit(" | ").next().unwrap_or_default();
        T_FACTIONS.contains(&faction) != (team == Team::T)
    }
}

fn equip(slots: &mut [LoadoutSlot], team: Team, item: &CatalogItem) -> bool {
    if is_agent_of_other_team(item, team) {
        return false;
    }
    let own = |slot: &LoadoutSlot| slot.team == team;
    let place = slots
        .iter()
        .position(|slot| own(slot) && fits(slot.group, slot.weapon.as_deref(), item));
    if let Some(place) = place {
        let is_free = slots[place].skin.is_none();
        if is_free {
            slots[place].skin = Some(item.name.clone());
        }
        return is_free;
    }
    let chosen = CHOICES.iter().find_map(|(group, _)| {
        let mut weapons = weapons(*group, team).iter();
        Some((
            *group,
            *weapons.find(|weapon| fits(*group, Some(weapon), item))?,
        ))
    });
    let Some((group, weapon)) = chosen else {
        return false;
    };
    let free = slots
        .iter_mut()
        .rfind(|slot| own(slot) && slot.group == group && slot.skin.is_none());
    let Some(slot) = free else {
        return false;
    };
    slot.weapon = Some(weapon.into());
    slot.skin = Some(item.name.clone());
    true
}

fn unknown_loadout() -> EngineError {
    EngineError::new("not_found", "Dieses Loadout existiert nicht mehr.")
}

fn category(group: SlotGroup) -> Option<&'static str> {
    match group {
        SlotGroup::Knife => Some("Messer"),
        SlotGroup::Gloves => Some("Handschuhe"),
        SlotGroup::Agent => Some("Agent"),
        SlotGroup::MusicKit => Some("Musik-Kit"),
        _ => None,
    }
}

fn fits(group: SlotGroup, weapon: Option<&str>, item: &CatalogItem) -> bool {
    match (category(group), weapon) {
        (Some(category), None) => item.category.as_deref() == Some(category),
        (None, Some(weapon)) => {
            item.name.contains(weapon)
                && split_name(&item.name)
                    .family
                    .strip_prefix(weapon)
                    .is_some_and(|finish| finish.starts_with(" | "))
        }
        _ => false,
    }
}

pub fn valid_places(slots: &[LoadoutSlot]) -> bool {
    let mut weapons = HashSet::new();
    let count = |team, group| {
        let places = slots.iter();
        places
            .filter(|slot| (slot.team, slot.group) == (team, group))
            .count()
    };
    let per_team: usize = PLACES.iter().map(|(_, places)| places).sum();
    slots.len() == TEAMS.len() * per_team
        && TEAMS.iter().all(|team| {
            PLACES
                .iter()
                .all(|(group, places)| count(*team, *group) == *places)
        })
        && slots.iter().all(|slot| match &slot.weapon {
            Some(weapon) => {
                category(slot.group).is_none()
                    && (1..=MAX_NAME_LENGTH).contains(&weapon.len())
                    && weapons.insert((slot.team, weapon))
            }
            None => category(slot.group).is_some() || slot.skin.is_none(),
        })
}

fn valid(mut draft: LoadoutDraft, state: &State, view: &View) -> Result<LoadoutDraft, EngineError> {
    draft.name = draft.name.trim().to_owned();
    if !is_name(&draft.name) || draft.name.chars().count() > MAX_NAME_LENGTH {
        return Err(EngineError::invalid(
            "Der Name muss 1 bis 40 Zeichen lang sein.",
        ));
    }
    if draft
        .budget_cents
        .is_some_and(|cents| !(1..=MAX_TARGET).contains(&cents))
    {
        return Err(EngineError::invalid(
            "Das Budget muss zwischen 0,01 € und 1.000.000 € liegen.",
        ));
    }
    if !valid_places(&draft.slots) {
        return Err(EngineError::invalid("Diese Plätze gibt es in CS2 nicht."));
    }
    let misplaced = draft.slots.iter().find_map(|slot| {
        let skin = slot.skin.as_deref()?;
        let fits = fits(slot.group, slot.weapon.as_deref(), &view.item(skin));
        (!fits || !state.knows(skin)).then_some(skin)
    });
    match misplaced {
        Some(skin) if !view.catalog.is_empty() => Err(EngineError::invalid(&format!(
            "{skin} passt nicht auf diesen Platz."
        ))),
        _ => Ok(draft),
    }
}

impl View {
    fn conditions(&self, name: &str, now: UnixMs) -> Vec<SkinVariant> {
        let chosen = split_name(name);
        let mut variants = self.catalog.variants(&self.item(name));
        variants.retain(|variant| {
            (variant.edition, variant.phase.as_deref()) == (chosen.edition, chosen.phase)
        });
        for variant in &mut variants {
            variant.buy = self.buy_range(&variant.item.name, now);
        }
        variants
    }

    fn priced(&self, loadout: Loadout, now: UnixMs) -> Loadout {
        let mut seen = HashSet::new();
        let names = loadout.slots.iter().filter_map(|slot| slot.skin.as_ref());
        let skins = names
            .filter(|name| seen.insert(*name))
            .map(|name| LoadoutSkin {
                name: name.clone(),
                conditions: self.conditions(name, now),
            })
            .collect();
        Loadout { skins, ..loadout }
    }

    fn choices(&self, group: SlotGroup, weapon: Option<&str>) -> Vec<Vec<SkinVariant>> {
        let every_weapon = category(group).is_none() && weapon.is_none();
        let families = self.catalog.families(|item| match &item.category {
            Some(category) if every_weapon => WEAPONS.contains(&category.as_str()),
            _ => fits(group, weapon, item),
        });
        let families = families.into_iter().map(|mut variants| {
            let edition = variants[0].edition;
            variants.retain(|variant| variant.edition == edition);
            variants
        });
        families.collect()
    }

    fn option(&self, variants: Vec<SkinVariant>, now: UnixMs) -> LoadoutOption {
        let items = variants.iter().map(|variant| variant.item.clone());
        let items: Vec<_> = items.collect();
        let details = self.catalog.details(&items[0].name);
        LoadoutOption {
            skin: self.skin_hit(&items, variants, now),
            collections: details
                .into_iter()
                .flat_map(|details| details.collections)
                .map(|collection| collection.name)
                .collect(),
        }
    }

    fn options(&self, group: SlotGroup, weapon: Option<&str>, now: UnixMs) -> Vec<LoadoutOption> {
        let choices = self.choices(group, weapon).into_iter();
        choices.map(|variants| self.option(variants, now)).collect()
    }

    fn matches(&self, wish: &MatchWish, wanted: &[Color], now: UnixMs) -> Vec<SkinMatch> {
        let choices = self.choices(wish.group, wish.weapon.as_deref());
        let mut ranked: Vec<_> = choices
            .into_iter()
            .flat_map(|variants| {
                let has_phases = variants.iter().any(|variant| variant.phase.is_some());
                let mut by_phase: BTreeMap<Option<String>, Vec<SkinVariant>> = BTreeMap::new();
                for variant in variants {
                    if variant.phase.is_some() || !has_phases {
                        let phase = variant.phase.clone();
                        by_phase.entry(phase).or_default().push(variant);
                    }
                }
                by_phase.into_values()
            })
            .filter_map(|variants| {
                let own = colors::of(&variants[0].item.name)?;
                Some((colors::score(own, wanted), variants))
            })
            .collect();
        ranked.sort_by_key(|(score, _)| Reverse(*score));
        let most = wish.max_cents.unwrap_or(Cents::MAX);
        ranked
            .into_iter()
            .map(|(score, variants)| SkinMatch {
                option: self.option(variants, now),
                score,
            })
            .filter(|found| {
                let low = found.option.skin.low_cents;
                wish.max_cents.is_none() || low.is_some_and(|cents| cents <= most)
            })
            .take(wish.limit.min(MOST_MATCHES))
            .collect()
    }
}

impl Engine {
    pub async fn list_loadouts(&self) -> Result<Vec<Loadout>, EngineError> {
        let loadouts = self.db.call(|connection| db::loadouts(connection)).await?;
        let now = self.now();
        let view = self.state().view();
        self.compute(move || {
            loadouts
                .into_iter()
                .map(|loadout| view.priced(loadout, now))
                .collect()
        })
        .await
    }

    pub async fn save_loadout(&self, draft: LoadoutDraft) -> Result<Loadout, EngineError> {
        let now = self.now();
        let (draft, view) = {
            let state = self.state();
            let view = state.view();
            (valid(draft, &state, &view)?, view)
        };
        let stored = draft.clone();
        let id = self
            .db
            .call(move |connection| match stored.id {
                Some(id) => Ok(db::update_loadout(connection, id, &stored)?.then_some(id)),
                None => db::insert_loadout(connection, &stored, MAX_LOADOUTS),
            })
            .await?;
        let id = id.ok_or_else(|| match draft.id {
            Some(_) => unknown_loadout(),
            None => EngineError::invalid("Mehr als 20 Loadouts gehen nicht."),
        })?;
        self.emit(EngineEvent::LoadoutsUpdated);
        let loadout = Loadout {
            id,
            name: draft.name,
            budget_cents: draft.budget_cents,
            slots: draft.slots,
            skins: Vec::new(),
        };
        self.compute(move || view.priced(loadout, now)).await
    }

    pub async fn build_loadout(&self, wish: LoadoutWish) -> Result<Loadout, EngineError> {
        let known = match wish.id {
            Some(id) => {
                let all = self.db.call(|connection| db::loadouts(connection)).await?;
                let known = all.into_iter().find(|loadout| loadout.id == id);
                Some(known.ok_or_else(unknown_loadout)?)
            }
            None => None,
        };
        let (name, budget_cents, mut slots) = match known {
            Some(known) => (Some(known.name), known.budget_cents, known.slots),
            None => (None, None, empty_slots()),
        };
        for slot in &mut slots {
            slot.skin = None;
        }
        let view = self.state().view();
        for skin in &wish.skins {
            let item = view.item(&skin.name);
            let mut placed = false;
            for team in TEAMS {
                if skin.team.is_none_or(|wanted| wanted == team) {
                    placed |= equip(&mut slots, team, &item);
                }
            }
            if !placed {
                return Err(EngineError::invalid(&format!(
                    "{} passt auf keinen freien Platz. Prüf Schreibweise, Seite und doppelte Waffen.",
                    skin.name
                )));
            }
        }
        self.save_loadout(LoadoutDraft {
            id: wish.id,
            name: wish.name.or(name).unwrap_or_default(),
            budget_cents: wish.budget_cents.or(budget_cents),
            slots,
        })
        .await
    }

    pub async fn remove_loadout(&self, id: i64) -> Result<(), EngineError> {
        let removed = self
            .db
            .call(move |connection| db::remove_loadout(connection, id))
            .await?;
        if !removed {
            return Err(unknown_loadout());
        }
        self.emit(EngineEvent::LoadoutsUpdated);
        Ok(())
    }

    pub async fn match_skins(&self, wish: MatchWish) -> Result<Vec<SkinMatch>, EngineError> {
        if wish.to.len() + wish.colors.len() > MOST_TARGETS {
            return Err(EngineError::invalid("Zu viele Vorgaben auf einmal."));
        }
        let mut wanted = Vec::new();
        for name in &wish.to {
            let known = colors::of(name).ok_or_else(|| {
                EngineError::invalid(&format!("Von {name} sind keine Farben bekannt."))
            })?;
            wanted.extend(known.iter().map(|color| color.shared_by(wish.to.len())));
        }
        for hex in &wish.colors {
            let color = Color::new(hex, 20.0).ok_or_else(|| {
                EngineError::invalid(&format!("{hex} ist keine Farbe wie #ff4fa3."))
            })?;
            wanted.push(color);
        }
        if wanted.is_empty() {
            return Err(EngineError::invalid(
                "Nenn mindestens einen Skin oder eine Farbe, zu der es passen soll.",
            ));
        }
        let now = self.now();
        let view = self.state().view();
        self.compute(move || view.matches(&wish, &wanted, now))
            .await
    }

    pub async fn loadout_options(
        &self,
        group: SlotGroup,
        weapon: Option<String>,
    ) -> Result<Vec<LoadoutOption>, EngineError> {
        let now = self.now();
        let view = self.state().view();
        self.compute(move || view.options(group, weapon.as_deref(), now))
            .await
    }
}
