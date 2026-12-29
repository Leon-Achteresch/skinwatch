use std::collections::BTreeMap;
use std::sync::Arc;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use skinwatch_core::types::{Profile, ProfileDraft, ProfilePicture, UnixMs};

use crate::commands::unknown_item;
use crate::db::{self, json};
use crate::{Engine, EngineError, EngineEvent};

pub const KEY: &str = "profile";
const MAX_NAME_LENGTH: usize = 40;
const MAX_PHOTO_LENGTH: usize = 48 * 1024;
const PHOTO_KINDS: [&str; 3] = ["jpeg", "png", "webp"];
const BADGES: [&str; 8] = [
    "steam",
    "goal",
    "hit",
    "knife",
    "collector",
    "thousand",
    "loadout",
    "profit",
];
const FIRST_TRACE: &str = "
    SELECT min(at) FROM (
        SELECT min(created_at) AS at FROM entries
        UNION ALL SELECT min(at) FROM alerts
        UNION ALL SELECT min(at) FROM notices
        UNION ALL SELECT unixepoch(min(day)) * 1000 FROM depot_days
    )";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredProfile {
    pub name: String,
    pub picture: ProfilePicture,
    pub photo: Option<String>,
    pub favorite: Option<String>,
    pub badges: BTreeMap<String, UnixMs>,
    pub since: UnixMs,
}

impl StoredProfile {
    fn read(connection: &Connection, now: UnixMs) -> rusqlite::Result<Self> {
        let first: Option<UnixMs> = connection.query_row(FIRST_TRACE, [], |row| row.get(0))?;
        let known: Option<Self> = db::get(connection, KEY)?;
        let mut profile = known.clone().unwrap_or_else(|| Self {
            since: now,
            ..Self::default()
        });
        profile.since = profile.since.min(first.unwrap_or(now));
        if known.as_ref() != Some(&profile) {
            profile.write(connection)?;
        }
        Ok(profile)
    }

    fn write(&self, connection: &Connection) -> rusqlite::Result<()> {
        db::put(connection, KEY, &json(self))
    }

    pub fn joined(mut self, other: Self) -> Self {
        for (id, at) in other.badges {
            let first = self.badges.entry(id).or_insert(at);
            *first = at.min(*first);
        }
        self.since = self.since.min(other.since);
        self
    }
}

pub fn is_photo(photo: &str, most: usize) -> bool {
    let parts = photo.strip_prefix("data:image/");
    let Some((kind, encoded)) = parts.and_then(|rest| rest.split_once(";base64,")) else {
        return false;
    };
    let bare = encoded.trim_end_matches('=');
    PHOTO_KINDS.contains(&kind)
        && photo.len() <= most
        && !bare.is_empty()
        && encoded.len().is_multiple_of(4)
        && encoded.len() - bare.len() <= 2
        && bare
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
}

fn valid(mut draft: ProfileDraft) -> Result<ProfileDraft, EngineError> {
    draft.name = draft.name.trim().to_owned();
    if draft.name.chars().count() > MAX_NAME_LENGTH || draft.name.contains(char::is_control) {
        return Err(EngineError::invalid(
            "Der Name darf höchstens 40 Zeichen lang sein und keine Steuerzeichen enthalten.",
        ));
    }
    let is_wrong = |photo: &str| !is_photo(photo, MAX_PHOTO_LENGTH);
    if draft.photo.as_deref().is_some_and(is_wrong) {
        return Err(EngineError::invalid(
            "Dieses Bild geht nicht. Nimm ein JPG, PNG oder WebP mit höchstens 48 KB.",
        ));
    }
    Ok(draft)
}

impl Engine {
    fn profile(&self, stored: StoredProfile) -> Profile {
        let view = self.state().view();
        Profile {
            name: stored.name,
            picture: stored.picture,
            photo: stored.photo,
            favorite: stored.favorite.map(|name| view.item(&name)),
            badges: stored.badges,
            since: stored.since,
        }
    }

    pub async fn get_profile(&self) -> Result<Profile, EngineError> {
        let now = self.now();
        let read = move |connection: &mut Connection| StoredProfile::read(connection, now);
        Ok(self.profile(self.db.call(read).await?))
    }

    pub async fn save_profile(&self, draft: ProfileDraft) -> Result<Profile, EngineError> {
        let draft = valid(draft)?;
        let now = self.now();
        let catalog = Arc::clone(&self.state().catalog);
        let saved = self.db.call(move |connection| {
            let known = StoredProfile::read(connection, now)?;
            let is_known = |name: &String| {
                known.favorite.as_ref() == Some(name) || catalog.get(name).is_some()
            };
            if !draft.favorite.iter().all(is_known) {
                return Ok(None);
            }
            let profile = StoredProfile {
                name: draft.name,
                picture: draft.picture,
                photo: draft.photo,
                favorite: draft.favorite,
                ..known
            };
            profile.write(connection)?;
            Ok(Some(profile))
        });
        let profile = saved.await?.ok_or_else(unknown_item)?;
        self.emit(EngineEvent::ProfileUpdated);
        Ok(self.profile(profile))
    }

    pub async fn earn_badges(&self, ids: Vec<String>) -> Result<Profile, EngineError> {
        if !ids.iter().all(|id| BADGES.contains(&id.as_str())) {
            return Err(EngineError::invalid("Dieses Abzeichen gibt es nicht."));
        }
        let now = self.now();
        let earned = self.db.call(move |connection| {
            let mut profile = StoredProfile::read(connection, now)?;
            let before = profile.badges.len();
            for id in ids {
                profile.badges.entry(id).or_insert(now);
            }
            let is_new = profile.badges.len() > before;
            if is_new {
                profile.write(connection)?;
            }
            Ok((profile, is_new))
        });
        let (profile, is_new) = earned.await?;
        if is_new {
            self.emit(EngineEvent::ProfileUpdated);
        }
        Ok(self.profile(profile))
    }
}
