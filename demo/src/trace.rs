use std::collections::HashMap;

use parser::second_pass::game_events::GameEvent;
use serde::Serialize;
use skinwatch_matches::{GrenadeKind, MatchGrenade};

use crate::facts::SECOND;
use crate::rounds::{Frame, Round};
use crate::sight::distance;
use crate::table::{Cell, Table, Thrown, number, text};

pub const BEFORE: i32 = 3 * SECOND;
const PATH_EVERY: i32 = 4;
const LOOK_EVERY: i32 = 16;
const SAME_BURST: i32 = 4;
const NEAR_BURST: f32 = 250.0;
const RUNS_FROM: f32 = 70.0;
const JUMPS_FROM: f32 = 9.0;
const CELL: f32 = 96.0;

#[derive(Serialize)]
pub struct Flight {
    pub kind: GrenadeKind,
    pub by: Option<u8>,
    pub path: Vec<[i32; 4]>,
    pub burst: Option<i32>,
    pub until: Option<i32>,
    #[serde(skip)]
    pub thrower: Option<usize>,
}

fn kind_of(name: &str) -> Option<(GrenadeKind, &'static str)> {
    let name = name.to_lowercase();
    let kinds = [
        ("smoke", GrenadeKind::Smoke, "smokegrenade_detonate"),
        ("flash", GrenadeKind::Flash, "flashbang_detonate"),
        ("hegren", GrenadeKind::He, "hegrenade_detonate"),
        ("he_gren", GrenadeKind::He, "hegrenade_detonate"),
        ("molotov", GrenadeKind::Fire, "inferno_startburn"),
        ("incendiary", GrenadeKind::Fire, "inferno_startburn"),
        ("decoy", GrenadeKind::Decoy, "decoy_started"),
    ];
    let found = kinds.into_iter().find(|(part, ..)| name.contains(part));
    found.map(|(_, kind, event)| (kind, event))
}

fn path_of(thrown: &Thrown) -> Vec<[i32; 4]> {
    let mut path: Vec<[i32; 4]> = Vec::new();
    for (tick, at) in &thrown.path {
        let [x, y, z] = at.map(|axis| axis.round() as i32);
        let is_new = path
            .last()
            .is_none_or(|last| last[1..] != [x, y, z] && tick - last[0] >= PATH_EVERY);
        if is_new {
            path.push([*tick, x, y, z]);
        }
    }
    path
}

pub fn flights(table: &Table, rounds: &[Round], order: &[usize]) -> Vec<Flight> {
    let in_round = |tick: i32| {
        let mut rounds = rounds.iter();
        rounds.any(|round| (round.live - BEFORE..=round.until).contains(&tick))
    };
    let mut used = Vec::new();
    let mut found = Vec::new();
    for thrown in &table.thrown {
        let known = kind_of(&thrown.kind).zip(thrown.path.first().zip(thrown.path.last()));
        let Some(((kind, event), ((first, _), (last, _)))) = known else {
            continue;
        };
        if !in_round(*first) {
            continue;
        }
        let path = path_of(thrown);
        let near = |event: &GameEvent| {
            let end = path.last().map_or([0; 4], |end| *end);
            let [x, y] = ["x", "y"].map(|axis| number(event, axis) as f32);
            (x - end[1] as f32).hypot(y - end[2] as f32) < NEAR_BURST
        };
        let burst = table.events.iter().enumerate().find(|(index, known)| {
            known.name == event
                && known.tick > *first
                && known.tick < first + 20 * SECOND
                && near(known)
                && !used.contains(index)
        });
        let until = burst.and_then(|(index, burst)| {
            used.push(index);
            let (ends, longest) = match kind {
                GrenadeKind::Smoke => ("smokegrenade_expired", 22),
                GrenadeKind::Fire => ("inferno_expire", 7),
                _ => return None,
            };
            let ended = table.events.iter().find(|known| {
                known.name == ends
                    && known.tick > burst.tick
                    && number(known, "entityid") == number(burst, "entityid")
            });
            let latest = burst.tick + longest * SECOND;
            Some(ended.map_or(latest, |end| end.tick.min(latest)))
        });
        let thrower = thrown
            .by
            .and_then(|id| table.players.iter().position(|(known, _)| *known == id));
        found.push(Flight {
            kind,
            by: thrower.and_then(|thrower| {
                let place = order.iter().position(|known| *known == thrower);
                place.map(|index| index as u8)
            }),
            path,
            burst: burst.map(|(_, burst)| burst.tick).or(Some(*last)),
            until,
            thrower,
        });
    }
    found
}

pub struct Places(Vec<([f32; 3], u16)>);

impl Places {
    pub fn of(table: &Table) -> Self {
        let mut cells: HashMap<[i32; 3], ([f32; 3], u16)> = HashMap::new();
        for player in &table.cells {
            let seen = player.iter().step_by(8).flatten();
            for cell in
                seen.filter(|cell| cell.alive && !table.areas[usize::from(cell.area)].is_empty())
            {
                let key = cell.place.map(|axis| (axis / CELL).floor() as i32);
                cells.entry(key).or_insert((cell.place, cell.area));
            }
        }
        let mut all: Vec<_> = cells.into_iter().collect();
        all.sort_unstable_by_key(|(key, _)| *key);
        Self(all.into_iter().map(|(_, known)| known).collect())
    }

    fn nearest(&self, at: [f32; 3]) -> u16 {
        let away = |place: [f32; 3]| distance(place, at);
        let nearest = self
            .0
            .iter()
            .min_by(|one, two| away(one.0).total_cmp(&away(two.0)));
        nearest.map_or(0, |(_, area)| *area)
    }
}

pub fn path(table: &Table, round: &Round, player: usize) -> Vec<(u32, u16)> {
    let mut steps: Vec<(u32, u16)> = Vec::new();
    let mut last = None;
    for tick in (round.live..=round.end).step_by(LOOK_EVERY as usize) {
        let Some(cell) = table.cell(player, tick).filter(|cell| cell.alive) else {
            break;
        };
        let has_stayed = steps.is_empty() || last == Some(cell.area);
        let is_new = steps.last().is_none_or(|(_, area)| *area != cell.area);
        if has_stayed && is_new && !table.areas[usize::from(cell.area)].is_empty() {
            steps.push((tick as u32, cell.area));
        }
        last = Some(cell.area);
    }
    steps
}

fn throw_of(table: &Table, thrower: usize, tick: i32) -> Option<(Cell, bool)> {
    let cell = *table.cell(thrower, tick)?;
    let before = table.cell(thrower, tick - 4)?;
    Some((cell, cell.place[2] - before.place[2] > JUMPS_FROM))
}

pub fn grenades(
    table: &Table,
    frame: &Frame,
    flights: &[Flight],
    places: &Places,
) -> Vec<MatchGrenade> {
    let shown = flights.iter().filter_map(|flight| {
        let (first, last) = (flight.path.first()?, flight.path.last()?);
        let (thrower, player) = flight.thrower.zip(flight.by)?;
        let round = frame
            .rounds
            .iter()
            .position(|round| (round.live..=round.until).contains(&first[0]))?;
        let (cell, jumps) = throw_of(table, thrower, first[0])?;
        let to = [last[1] as f32, last[2] as f32, last[3] as f32];
        let burst = flight.burst.unwrap_or(last[0]);
        let mut grenade = MatchGrenade {
            round: round as u32 + 1,
            tick: first[0] as u32,
            player,
            kind: flight.kind,
            from: cell.place,
            yaw: cell.yaw,
            pitch: cell.pitch,
            jumps,
            runs: cell.speed > RUNS_FROM,
            to,
            from_place: cell.area,
            to_place: places.nearest(to),
            enemies: 0,
            mates: 0,
            damage: 0,
        };
        let until = flight.until.unwrap_or(burst) + SAME_BURST;
        let mut hit = 0_u64;
        for event in table
            .events
            .iter()
            .filter(|event| (burst - SAME_BURST..=until).contains(&event.tick))
        {
            let by = table.player(event, "attacker_steamid");
            let victim = table.player(event, "user_steamid");
            let Some(victim) = victim.filter(|_| by == Some(thrower)) else {
                continue;
            };
            let is_ours = match (flight.kind, event.name.as_str()) {
                (GrenadeKind::Flash, "player_blind") => number(event, "blind_duration") >= 1.1,
                (GrenadeKind::He, "player_hurt") => text(event, "weapon").contains("hegrenade"),
                (GrenadeKind::Fire, "player_hurt") => {
                    let weapon = text(event, "weapon");
                    ["inferno", "molotov", "incgrenade"].contains(&weapon)
                }
                _ => false,
            };
            if !is_ours {
                continue;
            }
            let is_new = hit & (1 << victim.min(63)) == 0;
            hit |= 1 << victim.min(63);
            match frame.team[victim] {
                team if team.is_some() && team != frame.team[thrower] => {
                    grenade.enemies += u32::from(is_new);
                    grenade.damage += number(event, "dmg_health").max(0.0) as u32;
                }
                _ if victim != thrower => grenade.mates += u32::from(is_new),
                _ => {}
            }
        }
        Some(grenade)
    });
    shown.collect()
}
