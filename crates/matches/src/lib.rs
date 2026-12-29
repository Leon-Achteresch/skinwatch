mod knowledge;
mod lessons;
mod library;
mod pros;
mod sound;
mod training;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub use knowledge::{Topic, knowledge};
pub use lessons::lessons;
pub use library::{
    Lineup, MapFacts, MapStudy, PlaceUse, ProMeasure, benchmark, lineups, map_facts, place_at,
    place_use, side_of, study,
};
pub use pros::{Pros, pros};
pub use training::{Played, area_scores, training};

pub const VERSION: u32 = 1;
pub const TICKS_PER_SECOND: u32 = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MatchSide {
    T,
    Ct,
}

impl MatchSide {
    pub fn index(self) -> usize {
        match self {
            Self::T => 0,
            Self::Ct => 1,
        }
    }

    pub fn other(self) -> Self {
        match self {
            Self::T => Self::Ct,
            Self::Ct => Self::T,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Buy {
    Pistol,
    Eco,
    Force,
    Full,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum RoundEnd {
    Kills,
    Exploded,
    Defused,
    Time,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MomentKind {
    UntradedAlone,
    Overpeek,
    UnusedUtility,
    BlindedByMate,
    BlindDeath,
    MovingShots,
    SlowReaction,
    HighCrosshair,
    LostAdvantage,
    ReloadDeath,
    MissedTrade,
    TeamFlash,
    OpeningDeath,
    MultiKill,
    ClutchWon,
    OpeningKill,
    TradeKill,
    FlashKill,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Category {
    Aim,
    Positioning,
    Utility,
    Opening,
    Clutch,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SideStats {
    pub rounds: u32,
    pub kills: u32,
    pub deaths: u32,
    pub adr: f64,
    pub impact: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PlayerStats {
    pub rounds: u32,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    pub headshots: u32,
    pub damage: u32,
    pub adr: f64,
    pub kast: f64,
    pub impact: f64,
    pub multi_kills: [u32; 4],
    pub opening_kills: u32,
    pub opening_deaths: u32,
    pub trade_kills: u32,
    pub trade_chances: u32,
    pub traded_deaths: u32,
    pub tradeable_deaths: u32,
    pub clutches: u32,
    pub clutches_won: u32,
    pub shots: u32,
    pub hits: u32,
    pub accuracy: Option<f64>,
    pub accuracy_spotted: Option<f64>,
    pub head_accuracy: Option<f64>,
    pub spray_accuracy: Option<f64>,
    pub counter_strafing: Option<f64>,
    pub crosshair_degrees: Option<f64>,
    pub time_to_damage_ms: Option<f64>,
    pub flashes: u32,
    pub enemies_flashed: u32,
    pub mates_flashed: u32,
    pub blind_seconds: f64,
    pub flash_assists: u32,
    pub he_grenades: u32,
    pub he_damage: u32,
    pub fires: u32,
    pub fire_damage: u32,
    pub smokes: u32,
    pub utility_lost: f64,
    pub mate_distance: Option<f64>,
    pub bomb_plants: u32,
    pub bomb_defuses: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WeaponStats {
    pub name: String,
    pub kills: u32,
    pub headshots: u32,
    pub shots: u32,
    pub hits: u32,
    pub damage: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MatchPlayer {
    pub steam_id: String,
    pub name: String,
    pub team: u8,
    pub rank: Option<u32>,
    pub rank_change: Option<i32>,
    pub stats: PlayerStats,
    pub sides: [SideStats; 2],
    pub weapons: Vec<WeaponStats>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RoundPlayer {
    pub player: u8,
    pub equipment: u32,
    pub buy: Buy,
    pub kills: u32,
    pub damage: u32,
    pub survived: bool,
    pub kast: bool,
    pub impact: f64,
    pub clutch: Option<u8>,
    pub clutch_won: bool,
    pub path: Vec<(u32, u16)>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MatchRound {
    pub number: u32,
    pub start: u32,
    pub live: u32,
    pub end: u32,
    pub winner: MatchSide,
    pub reason: RoundEnd,
    pub sides: [MatchSide; 2],
    pub score: [u32; 2],
    pub planted: Option<u32>,
    pub site: Option<String>,
    pub chances: Vec<(u32, f64)>,
    pub players: Vec<RoundPlayer>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MatchKill {
    pub round: u32,
    pub tick: u32,
    pub killer: Option<u8>,
    pub victim: u8,
    pub assister: Option<u8>,
    pub flash_assist: bool,
    pub weapon: String,
    pub headshot: bool,
    pub wallbang: bool,
    pub smoke: bool,
    pub blind: bool,
    pub no_scope: bool,
    pub opening: bool,
    pub trade: bool,
    pub traded: bool,
    pub swing: f64,
    pub place: String,
    pub from: Option<[f32; 3]>,
    pub at: [f32; 3],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum GrenadeKind {
    Smoke,
    Flash,
    He,
    Fire,
    Decoy,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MatchGrenade {
    pub round: u32,
    pub tick: u32,
    pub player: u8,
    pub kind: GrenadeKind,
    pub from: [f32; 3],
    pub yaw: f32,
    pub pitch: f32,
    pub jumps: bool,
    pub runs: bool,
    pub to: [f32; 3],
    pub from_place: u16,
    pub to_place: u16,
    pub enemies: u32,
    pub mates: u32,
    pub damage: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Moment {
    pub kind: MomentKind,
    pub player: u8,
    pub round: u32,
    pub tick: u32,
    pub place: String,
    pub value: Option<f64>,
    pub other: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MatchReport {
    pub version: u32,
    pub id: String,
    pub map: String,
    pub server: Option<String>,
    pub seconds: u32,
    pub score: [u32; 2],
    pub players: Vec<MatchPlayer>,
    pub rounds: Vec<MatchRound>,
    pub kills: Vec<MatchKill>,
    pub moments: Vec<Moment>,
    pub places: Vec<String>,
    pub grenades: Vec<MatchGrenade>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReviewNote {
    pub round: u32,
    pub second: f64,
    pub title: String,
    pub text: String,
    pub better: Option<String>,
    pub good: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MatchReview {
    pub summary: String,
    pub notes: Vec<ReviewNote>,
    pub drills: Vec<String>,
    pub author: Option<String>,
    #[ts(type = "number")]
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MatchCard {
    pub id: String,
    pub map: String,
    #[ts(type = "number")]
    pub played_at: i64,
    #[ts(type = "number")]
    pub added_at: i64,
    pub seconds: u32,
    pub me: Option<u8>,
    pub names: Vec<String>,
    pub score: [u32; 2],
    pub team: Option<u8>,
    pub stats: Option<PlayerStats>,
    pub rank: Option<u32>,
    pub rank_change: Option<i32>,
    pub areas: Vec<AreaScore>,
    pub has_replay: bool,
    pub reviewed: bool,
    pub reference: bool,
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Lesson {
    pub kind: MomentKind,
    pub good: bool,
    pub title: String,
    pub why: String,
    pub better: String,
    pub wrong: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MatchDetails {
    pub card: MatchCard,
    pub report: MatchReport,
    pub training: Option<Training>,
    pub review: Option<MatchReview>,
    pub lessons: Vec<Lesson>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Measure {
    pub id: String,
    pub label: String,
    pub explained: String,
    pub unit: String,
    pub value: Option<f64>,
    pub score: Option<f64>,
    pub usual: f64,
    pub pro: Option<f64>,
    pub lower_is_better: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AreaScore {
    pub category: Category,
    pub score: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Area {
    pub category: Category,
    pub label: String,
    pub score: Option<f64>,
    pub measures: Vec<Measure>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Example {
    pub match_id: String,
    pub round: u32,
    pub tick: u32,
    pub kind: MomentKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Focus {
    pub id: String,
    pub label: String,
    pub value: f64,
    pub goal: f64,
    pub unit: String,
    pub lower_is_better: bool,
    pub why: String,
    pub drills: Vec<String>,
    pub examples: Vec<Example>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Training {
    pub matches: u32,
    pub areas: Vec<Area>,
    pub focus: Vec<Focus>,
}
