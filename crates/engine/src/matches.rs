use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use skinwatch_core::types::UnixMs;
use skinwatch_matches::{
    MapStudy, MatchCard, MatchDetails, MatchReport, MatchReview, Played, Pros, Topic, Training,
    area_scores, knowledge, lessons, pros, study, training,
};

use crate::{Engine, EngineError, EngineEvent, blocking};

const FOLDER: &str = "matches";
const INDEX: &str = "index.json";
const ALL_FILES: [&str; 3] = ["json", "replay", "review"];
const MOST_MATCHES: usize = 300;
const MOST_GUEST_MATCHES: usize = 60;
const MOST_REPLAYS: usize = 60;
const MOST_GUEST_REPLAYS: usize = 15;
const MOST_TRAINED: usize = 20;
const LARGEST_REPLAY: usize = 3 * 1024 * 1024;
const LARGEST_REPORT: usize = 1024 * 1024;
const MAX_TITLE_LENGTH: usize = 60;
const MAX_NOTES: usize = 40;
const MAX_DRILLS: usize = 10;
const MAX_TEXT_LENGTH: usize = 1_200;
const EARLIEST: UnixMs = 1_600_000_000_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchDraft {
    pub report: MatchReport,
    pub replay: Option<String>,
    pub played_at: Option<UnixMs>,
    #[serde(default)]
    pub reference: bool,
    pub title: Option<String>,
    #[serde(skip)]
    pub makes_room: bool,
}

pub(crate) fn oldest_own(cards: &[MatchCard], before: UnixMs) -> Option<usize> {
    let unread = cards
        .iter()
        .rposition(|card| !card.reference && !card.reviewed);
    unread
        .or_else(|| cards.iter().rposition(|card| !card.reference))
        .filter(|&oldest| cards[oldest].played_at < before)
}

fn unknown_match() -> EngineError {
    EngineError::new("not_found", "Dieses Match gibt es nicht mehr.")
}

fn broken(error: &io::Error) -> EngineError {
    match error.kind() {
        io::ErrorKind::NotFound => unknown_match(),
        _ => EngineError::new(
            "storage",
            "Die Matches ließen sich nicht lesen oder speichern.",
        ),
    }
}

struct Shelf(PathBuf);

impl Shelf {
    fn file(&self, id: &str, kind: &str) -> PathBuf {
        self.0.join(format!("{id}.{kind}"))
    }

    fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        fs::create_dir_all(&self.0)?;
        let fresh = path.with_extension("new");
        let mut file = fs::File::create(&fresh)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(fresh, path)
    }

    fn read<T: DeserializeOwned>(path: &Path) -> io::Result<T> {
        Ok(serde_json::from_slice(&fs::read(path)?)?)
    }

    fn cards(&self) -> io::Result<Vec<MatchCard>> {
        match Self::read(&self.0.join(INDEX)) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
            found => found,
        }
    }

    fn keep(&self, cards: &[MatchCard]) -> io::Result<()> {
        self.write(&self.0.join(INDEX), &serde_json::to_vec(cards)?)
    }

    fn report(&self, id: &str) -> io::Result<MatchReport> {
        Self::read(&self.file(id, "json"))
    }

    fn change(&self, id: &str, change: impl FnOnce(&mut MatchCard)) -> io::Result<MatchCard> {
        let mut cards = self.cards()?;
        let card = cards.iter_mut().find(|card| card.id == id);
        let card = card.ok_or(io::ErrorKind::NotFound)?;
        change(card);
        let changed = card.clone();
        self.keep(&cards)?;
        Ok(changed)
    }

    fn drop_files(&self, id: &str, kinds: &[&str]) {
        for kind in kinds {
            let _ = fs::remove_file(self.file(id, kind));
        }
    }

    fn played(&self, map: Option<&str>) -> io::Result<Vec<(MatchCard, MatchReport)>> {
        let own = self.cards()?.into_iter().filter(|card| {
            !card.reference && card.me.is_some() && map.is_none_or(|map| card.map == map)
        });
        let read = own.filter_map(|card| {
            let report = self.report(&card.id);
            let report = report.inspect_err(|error| eprintln!("a match is unreadable: {error}"));
            Some((card, report.ok()?))
        });
        Ok(read.take(MOST_TRAINED).collect())
    }
}

fn trained(played: &[(MatchCard, MatchReport)]) -> Training {
    let shown = played.iter().filter_map(|(card, report)| {
        let me = card.me?;
        let moments = report.moments.iter().filter(|moment| moment.player == me);
        Some(Played {
            id: &report.id,
            stats: &report.players.get(usize::from(me))?.stats,
            moments: moments.collect(),
        })
    });
    training(&shown.collect::<Vec<_>>())
}

fn show_me(card: &mut MatchCard, report: &MatchReport, me: Option<u8>) {
    let player = me.and_then(|me| report.players.get(usize::from(me)));
    card.me = me.filter(|_| player.is_some());
    card.team = player.map(|player| player.team);
    card.stats = player.map(|player| player.stats.clone());
    card.rank = player.and_then(|player| player.rank);
    card.rank_change = player.and_then(|player| player.rank_change);
    card.areas = player.map_or_else(Vec::new, |player| area_scores(&player.stats));
}

fn cleaned(text: &str, most: usize) -> Result<String, EngineError> {
    let shown = text
        .chars()
        .filter(|sign| !sign.is_control() || *sign == '\n');
    let text = shown.collect::<String>().trim().to_owned();
    if text.chars().count() > most {
        return Err(EngineError::new(
            "invalid_input",
            format!("Der Text darf höchstens {most} Zeichen lang sein."),
        ));
    }
    Ok(text)
}

fn checked(mut review: MatchReview, report: &MatchReport) -> Result<MatchReview, EngineError> {
    if review.notes.len() > MAX_NOTES || review.drills.len() > MAX_DRILLS {
        return Err(EngineError::invalid(
            "Höchstens 40 Notizen und 10 Übungen pro Match.",
        ));
    }
    review.summary = cleaned(&review.summary, MAX_TEXT_LENGTH)?;
    if review.summary.is_empty() {
        return Err(EngineError::invalid("Die Zusammenfassung fehlt."));
    }
    for note in &mut review.notes {
        let has_round = (1..=report.rounds.len()).contains(&(note.round as usize));
        if !has_round || !(0.0..=600.0).contains(&note.second) {
            return Err(EngineError::invalid(
                "Eine Notiz nennt eine Runde oder Sekunde, die es in diesem Match nicht gibt.",
            ));
        }
        note.title = cleaned(&note.title, 100)?;
        note.text = cleaned(&note.text, MAX_TEXT_LENGTH)?;
        if let Some(better) = &mut note.better {
            *better = cleaned(better, MAX_TEXT_LENGTH)?;
        }
    }
    for drill in &mut review.drills {
        *drill = cleaned(drill, 300)?;
    }
    review.notes.sort_by(|one, two| {
        (one.round, one.second)
            .partial_cmp(&(two.round, two.second))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(review)
}

impl Engine {
    async fn shelf<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Shelf) -> io::Result<T> + Send + 'static,
    ) -> Result<T, EngineError> {
        let shelf = Shelf(self.data_dir.join(FOLDER));
        let _turn = self.matches.lock().await;
        blocking(move || work(&shelf))
            .await?
            .map_err(|error| broken(&error))
    }

    fn checked_id(id: &str) -> Result<String, EngineError> {
        let fits = (8..=64).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_hexdigit());
        fits.then(|| id.to_owned()).ok_or_else(unknown_match)
    }

    pub fn steam_id(&self) -> Option<String> {
        let state = self.state();
        state
            .account
            .as_ref()
            .map(|account| account.steam_id.clone())
    }

    pub fn match_limits(&self) -> (usize, usize) {
        match self.guest {
            Some(_) => (MOST_GUEST_MATCHES, MOST_GUEST_REPLAYS),
            None => (MOST_MATCHES, MOST_REPLAYS),
        }
    }

    pub async fn list_matches(&self) -> Result<Vec<MatchCard>, EngineError> {
        self.shelf(Shelf::cards).await
    }

    pub async fn save_match(&self, draft: MatchDraft) -> Result<MatchCard, EngineError> {
        let MatchDraft {
            report,
            replay,
            played_at,
            reference,
            title,
            makes_room,
        } = draft;
        let id = Self::checked_id(&report.id)?;
        let packed = serde_json::to_vec(&report).map_err(|_| EngineError::internal())?;
        let is_readable = || serde_json::from_slice::<MatchReport>(&packed).is_ok();
        if !report.is_sound() || packed.len() > LARGEST_REPORT || !is_readable() {
            return Err(EngineError::invalid(
                "Dieses Match ist unvollständig. Lade die Demo noch einmal.",
            ));
        }
        let replay = match replay {
            None => None,
            Some(replay) => {
                let bytes = STANDARD.decode(replay).ok();
                let bytes = bytes.filter(|bytes| {
                    bytes.starts_with(&[0x1f, 0x8b]) && bytes.len() <= LARGEST_REPLAY
                });
                Some(bytes.ok_or_else(|| {
                    EngineError::invalid("Die 3D-Aufzeichnung ist beschädigt oder zu groß.")
                })?)
            }
        };
        let title = title
            .map(|title| cleaned(&title, MAX_TITLE_LENGTH))
            .transpose()?
            .filter(|title| !title.is_empty());
        let now = self.now();
        let account = self.steam_id();
        let (matches, replays) = self.match_limits();
        let saved = self
            .shelf(move |shelf| {
                let mut cards = shelf.cards()?;
                let old = cards.iter().position(|card| card.id == id);
                let old = old.map(|index| cards.remove(index));
                let played = played_at.filter(|at| (EARLIEST..=now).contains(at));
                let played = played
                    .into_iter()
                    .chain(old.as_ref().map(|old| old.played_at))
                    .min()
                    .unwrap_or(now);
                let mut replaced = None;
                if cards.len() >= matches {
                    let Some(oldest) = oldest_own(&cards, played).filter(|_| makes_room) else {
                        return Ok(None);
                    };
                    replaced = Some(cards.remove(oldest).id);
                }
                let mine = account.and_then(|own| {
                    let place = report
                        .players
                        .iter()
                        .position(|player| player.steam_id == own);
                    place.map(|index| index as u8)
                });
                let mut card = MatchCard {
                    id: id.clone(),
                    map: report.map.clone(),
                    played_at: played,
                    added_at: old.as_ref().map_or(now, |old| old.added_at),
                    seconds: report.seconds,
                    me: None,
                    names: report
                        .players
                        .iter()
                        .map(|player| player.name.clone())
                        .collect(),
                    score: report.score,
                    team: None,
                    stats: None,
                    rank: None,
                    rank_change: None,
                    areas: Vec::new(),
                    has_replay: replay.is_some() || old.as_ref().is_some_and(|old| old.has_replay),
                    reviewed: old.as_ref().is_some_and(|old| old.reviewed),
                    reference,
                    title: title.or(old.as_ref().and_then(|old| old.title.clone())),
                };
                show_me(&mut card, &report, old.and_then(|old| old.me).or(mine));
                shelf.write(&shelf.file(&id, "json"), &packed)?;
                if let Some(replay) = replay {
                    shelf.write(&shelf.file(&id, "replay"), &replay)?;
                }
                cards.push(card.clone());
                cards.sort_by_key(|card| (std::cmp::Reverse(card.played_at), card.id.clone()));
                let mut kept = 0;
                let mut dropped = Vec::new();
                for known in cards.iter_mut().filter(|known| known.has_replay) {
                    kept += 1;
                    if kept > replays && known.id != id {
                        known.has_replay = false;
                        dropped.push(known.id.clone());
                    }
                }
                shelf.keep(&cards)?;
                for id in dropped {
                    shelf.drop_files(&id, &["replay"]);
                }
                if let Some(id) = replaced {
                    shelf.drop_files(&id, &ALL_FILES);
                }
                Ok(Some(card))
            })
            .await?;
        let saved = saved.ok_or_else(|| {
            EngineError::new(
                "invalid_input",
                format!("Mehr als {matches} Matches gehen nicht. Lösch zuerst alte Matches."),
            )
        })?;
        self.emit(EngineEvent::MatchesUpdated);
        Ok(saved)
    }

    pub async fn get_match(&self, id: &str) -> Result<MatchDetails, EngineError> {
        let id = Self::checked_id(id)?;
        self.shelf(move |shelf| {
            let card = shelf.cards()?.into_iter().find(|card| card.id == id);
            let card = card.ok_or(io::ErrorKind::NotFound)?;
            let report = shelf.report(&id)?;
            let review = match card.reviewed {
                true => Some(Shelf::read(&shelf.file(&id, "review"))?),
                false => None,
            };
            let played = [(card, report)];
            let training = played[0].0.me.map(|_| trained(&played));
            let [(card, report)] = played;
            Ok(MatchDetails {
                card,
                report,
                training,
                review,
                lessons: lessons(),
            })
        })
        .await
    }

    pub async fn get_replay(&self, id: &str) -> Result<String, EngineError> {
        let id = Self::checked_id(id)?;
        self.shelf(move |shelf| Ok(STANDARD.encode(fs::read(shelf.file(&id, "replay"))?)))
            .await
    }

    pub async fn remove_match(&self, id: &str) -> Result<(), EngineError> {
        let id = Self::checked_id(id)?;
        self.shelf(move |shelf| {
            let mut cards = shelf.cards()?;
            let before = cards.len();
            cards.retain(|card| card.id != id);
            if cards.len() == before {
                return Err(io::ErrorKind::NotFound.into());
            }
            shelf.keep(&cards)?;
            shelf.drop_files(&id, &ALL_FILES);
            Ok(())
        })
        .await?;
        self.emit(EngineEvent::MatchesUpdated);
        Ok(())
    }

    pub async fn set_match_player(
        &self,
        id: &str,
        player: Option<u8>,
    ) -> Result<MatchCard, EngineError> {
        let id = Self::checked_id(id)?;
        let changed = self
            .shelf(move |shelf| {
                let report = shelf.report(&id)?;
                shelf.change(&id, |card| show_me(card, &report, player))
            })
            .await?;
        self.emit(EngineEvent::MatchesUpdated);
        Ok(changed)
    }

    pub async fn get_training(&self, map: Option<String>) -> Result<Training, EngineError> {
        self.shelf(move |shelf| Ok(trained(&shelf.played(map.as_deref())?)))
            .await
    }

    pub async fn save_match_review(
        &self,
        id: &str,
        review: MatchReview,
    ) -> Result<MatchCard, EngineError> {
        let id = Self::checked_id(id)?;
        let own = id.clone();
        let report = self.shelf(move |shelf| shelf.report(&own)).await?;
        let mut review = checked(review, &report)?;
        review.at = self.now();
        let changed = self
            .shelf(move |shelf| {
                let known = shelf.cards()?.iter().any(|card| card.id == id);
                if !known {
                    return Err(io::ErrorKind::NotFound.into());
                }
                shelf.write(&shelf.file(&id, "review"), &serde_json::to_vec(&review)?)?;
                shelf.change(&id, |card| card.reviewed = true)
            })
            .await?;
        self.emit(EngineEvent::MatchesUpdated);
        Ok(changed)
    }

    pub async fn study_map(&self, map: String) -> Result<MapStudy, EngineError> {
        self.shelf(move |shelf| {
            let played = shelf.played(Some(&map))?;
            let own: Vec<_> = played
                .iter()
                .filter_map(|(card, report)| Some((report, card.me?)))
                .collect();
            Ok(study(&map, &own))
        })
        .await
    }

    pub fn pro_values(&self) -> &'static Pros {
        pros()
    }

    pub fn match_knowledge(&self) -> Vec<Topic> {
        knowledge()
    }
}
