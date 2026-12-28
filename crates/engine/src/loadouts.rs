use std::collections::HashSet;

use skinwatch_core::names::split_name;
use skinwatch_core::types::{
    CatalogItem, Loadout, LoadoutDraft, LoadoutOption, LoadoutSkin, LoadoutSlot, SkinVariant,
    SlotGroup, Team, UnixMs,
};

use crate::commands::MAX_TARGET;
use crate::contribute::is_name;
use crate::state::{State, View};
use crate::{Engine, EngineError, EngineEvent, db};

const MAX_LOADOUTS: usize = 20;
const MAX_NAME_LENGTH: usize = 40;
const TEAMS: [Team; 2] = [Team::T, Team::Ct];
const WEAPONS: [&str; 5] = [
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

    fn options(&self, group: SlotGroup, weapon: Option<&str>, now: UnixMs) -> Vec<LoadoutOption> {
        let every_weapon = category(group).is_none() && weapon.is_none();
        let families = self.catalog.families(|item| match &item.category {
            Some(category) if every_weapon => WEAPONS.contains(&category.as_str()),
            _ => fits(group, weapon, item),
        });
        families
            .into_iter()
            .map(|mut variants| {
                let edition = variants[0].edition;
                variants.retain(|variant| variant.edition == edition);
                let items: Vec<_> = variants
                    .iter()
                    .map(|variant| variant.item.clone())
                    .collect();
                let details = self.catalog.details(&items[0].name);
                LoadoutOption {
                    skin: self.skin_hit(&items, variants, now),
                    collections: details
                        .into_iter()
                        .flat_map(|details| details.collections)
                        .map(|collection| collection.name)
                        .collect(),
                }
            })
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
