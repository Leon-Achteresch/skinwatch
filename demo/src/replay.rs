use std::collections::HashMap;
use std::io::Write;

use flate2::Compression;
use flate2::write::GzEncoder;
use serde::Serialize;
use skinwatch_matches::TICKS_PER_SECOND;

use crate::analyze::Analysis;
use crate::facts::SECOND;
use crate::looks::{Looks, Skin};
use crate::table::{Cell, STEP, Table, number, text};
use crate::trace::{BEFORE, Flight};
use crate::weapons::{Class, Weapon, ZEUS, shown_name, weapon_of};

const MAGIC: &[u8; 4] = b"SKR1";
const FRAMES: [i32; 2] = [STEP, 2 * STEP];
const LARGEST: usize = 2_800_000;
const DUCK_STEPS: f32 = 15.0;
const TURN: f32 = 32_768.0 / 180.0;
const UNKNOWN: u8 = 255;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Header<'a> {
    ticks_per_second: u32,
    frame_ticks: i32,
    weapons: Vec<&'a str>,
    rounds: Vec<Span>,
    grenades: &'a [Flight],
    shots: Vec<(i32, u8)>,
    blinds: Vec<(i32, i32, u8)>,
    extras: [&'static str; 4],
    loads: &'a [Vec<u32>],
    swings: Vec<(i32, u8)>,
    reloads: Vec<(i32, u8)>,
    plants: Vec<(i32, u8)>,
    hurts: Vec<(i32, Option<u8>, u8, u8, bool)>,
    crosshairs: Vec<(i32, u8, String)>,
    skins: Vec<Skin>,
    worn: Vec<(i32, u8, u16, Option<u16>)>,
    gloves: Vec<(i32, u8, Option<u16>)>,
    agents: Vec<(i32, u8, u16)>,
    views: Vec<(i32, u8, [f32; 4], bool)>,
    kicks: Vec<(f32, u8, [f32; 6])>,
    flinches: Vec<(f32, u8, f32)>,
}

#[derive(Serialize)]
struct Span {
    from: i32,
    frames: usize,
}

fn flags(cell: &Cell) -> u8 {
    [
        cell.alive,
        cell.duck > 0.5,
        cell.scoped,
        cell.bomb,
        cell.defusing,
        cell.kit,
        cell.windup.is_some(),
        cell.silenced,
    ]
    .into_iter()
    .enumerate()
    .fold(0, |all, (bit, is_set)| all | u8::from(is_set) << bit)
}

fn stance(cell: &Cell) -> u8 {
    let duck = (cell.duck.clamp(0.0, 1.0) * DUCK_STEPS).round() as u8;
    cell.windup.unwrap_or(cell.zoom)
        | u8::from(cell.helmet) << 2
        | u8::from(cell.airborne) << 3
        | duck << 4
}

fn reserves(cells: &[Cell]) -> Vec<u8> {
    let mut known: HashMap<u16, u8> = HashMap::new();
    let mut last = None;
    let mut all = Vec::with_capacity(cells.len());
    for cell in cells {
        let before = known.get(&cell.weapon).copied().unwrap_or(UNKNOWN);
        let was_told = before == 0 || (before != UNKNOWN && last == Some(cell.weapon));
        let left = match cell.reserve {
            0 if !was_told => UNKNOWN,
            left => left.min(UNKNOWN - 1),
        };
        known.insert(cell.weapon, left);
        last = Some(cell.weapon);
        all.push(left);
    }
    all
}

fn delta(values: impl Iterator<Item = i16>, out: &mut Vec<u8>) {
    let values: Vec<i16> = values.collect();
    let steps = values
        .iter()
        .scan(0_i16, |last, value| {
            let step = value.wrapping_sub(*last);
            *last = *value;
            Some(step)
        })
        .collect::<Vec<_>>();
    out.extend(steps.iter().map(|step| step.to_le_bytes()[0]));
    out.extend(steps.iter().map(|step| step.to_le_bytes()[1]));
}

pub fn write(table: &Table, analysis: &Analysis) -> std::io::Result<Vec<u8>> {
    let fine = pack(table, analysis, FRAMES[0])?;
    if fine.len() <= LARGEST {
        return Ok(fine);
    }
    pack(table, analysis, FRAMES[1])
}

fn pack(table: &Table, analysis: &Analysis, frame: i32) -> std::io::Result<Vec<u8>> {
    let mut body = Vec::new();
    let mut extra = Vec::new();
    let mut spans = Vec::new();
    let mut looks = Looks::default();
    for round in &analysis.rounds {
        let from = (round.live - BEFORE).max(round.start) / STEP * STEP;
        let ticks: Vec<i32> = (from..=round.until).step_by(frame as usize).collect();
        for (index, player) in analysis.order.iter().enumerate() {
            let mut last = Cell::default();
            let cells: Vec<Cell> = ticks
                .iter()
                .map(|tick| {
                    match table.cell(*player, *tick) {
                        Some(cell) if cell.alive => last = *cell,
                        _ => last.alive = false,
                    }
                    last
                })
                .collect();
            let alive = cells.iter().zip(&ticks).filter(|(cell, _)| cell.alive);
            for (cell, tick) in alive {
                looks.note(table, index as u8, *tick, cell);
            }
            for axis in 0..3 {
                delta(
                    cells.iter().map(|cell| cell.place[axis].round() as i16),
                    &mut body,
                );
            }
            let turned = |degrees: f32| (crate::sight::turn(degrees) * TURN) as i32 as i16;
            delta(cells.iter().map(|cell| turned(cell.yaw)), &mut body);
            delta(cells.iter().map(|cell| turned(cell.pitch)), &mut body);
            body.extend(cells.iter().map(|cell| cell.health));
            body.extend(cells.iter().map(|cell| cell.armor));
            body.extend(cells.iter().map(flags));
            body.extend(cells.iter().map(|cell| cell.weapon.min(255) as u8));
            delta(
                cells.iter().map(|cell| cell.money.min(30_000) as i16),
                &mut body,
            );
            extra.extend(cells.iter().map(|cell| cell.ammo));
            extra.extend(reserves(&cells));
            extra.extend(cells.iter().map(stance));
            delta(cells.iter().map(|cell| cell.load as i16), &mut extra);
        }
        spans.push(Span {
            from,
            frames: ticks.len(),
        });
    }
    let shown = |player: usize| {
        let place = analysis.order.iter().position(|known| *known == player);
        place.map(|index| index as u8)
    };
    let named = |name: &'static str| table.events.iter().filter(move |event| event.name == name);
    let acts = |name: &'static str| {
        named(name)
            .filter_map(|event| Some((event.tick, shown(table.player(event, "user_steamid")?)?)))
    };
    let fired = |fits: fn(&Weapon) -> bool| {
        named("weapon_fire")
            .filter(move |event| fits(&weapon_of(text(event, "weapon"))))
            .filter_map(|event| Some((event.tick, shown(table.player(event, "user_steamid")?)?)))
            .collect::<Vec<_>>()
    };
    let hurts = named("player_hurt").filter_map(|event| {
        let victim = shown(table.player(event, "user_steamid")?)?;
        let by = table.player(event, "attacker_steamid").and_then(shown);
        let damage = number(event, "dmg_health").clamp(0.0, 255.0) as u8;
        Some((
            event.tick,
            by,
            victim,
            damage,
            text(event, "hitgroup") == "head",
        ))
    });
    let blinds = named("player_blind").filter_map(|event| {
        let ticks = (number(event, "blind_duration") * f64::from(SECOND)) as i32;
        let victim = table.player(event, "user_steamid")?;
        Some((event.tick, ticks, shown(victim)?))
    });
    let round = |value: f32, parts: f32| (value * parts).round() / parts;
    let kicks = table.kicks.iter().filter_map(|push| {
        let turn = push.turn.map(|value| round(value, 100.0));
        Some((round(push.tick as f32, 10.0), shown(push.player)?, turn))
    });
    let flinches = table.flinches.iter().filter_map(|push| {
        let turn = round(push.turn[0], 100.0);
        Some((round(push.tick as f32, 10.0), shown(push.player)?, turn))
    });
    let header = Header {
        ticks_per_second: TICKS_PER_SECOND,
        frame_ticks: frame,
        weapons: table.weapons.iter().map(|name| shown_name(name)).collect(),
        rounds: spans,
        grenades: &analysis.flights,
        shots: fired(|weapon| weapon.is_gun() || weapon.name == ZEUS),
        blinds: blinds.collect(),
        extras: ["ammo", "reserve", "stance", "load"],
        loads: &table.loads,
        swings: fired(|weapon| weapon.class == Class::Knife),
        reloads: acts("weapon_reload").collect(),
        plants: acts("bomb_beginplant").collect(),
        hurts: hurts.collect(),
        crosshairs: looks.crosshairs,
        skins: looks.skins,
        worn: looks.worn,
        gloves: looks.gloves,
        agents: looks.agents,
        views: looks.views,
        kicks: kicks.collect(),
        flinches: flinches.collect(),
    };
    let header = serde_json::to_vec(&header)?;
    let mut packed = GzEncoder::new(Vec::new(), Compression::best());
    packed.write_all(MAGIC)?;
    packed.write_all(&(header.len() as u32).to_le_bytes())?;
    packed.write_all(&header)?;
    packed.write_all(&body)?;
    packed.write_all(&extra)?;
    packed.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_reserve_counts_only_after_the_game_told_one() {
        let seen = [
            (1, 0),
            (1, 30),
            (1, 0),
            (2, 0),
            (1, 0),
            (2, 24),
            (1, 0),
            (2, 0),
        ];
        let cells = seen.map(|(weapon, reserve)| Cell {
            weapon,
            reserve,
            ..Cell::default()
        });
        assert_eq!(
            reserves(&cells),
            [UNKNOWN, 30, 0, UNKNOWN, 0, 24, 0, UNKNOWN]
        );
    }
}
