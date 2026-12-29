use std::io::Write;

use flate2::Compression;
use flate2::write::GzEncoder;
use serde::Serialize;
use skinwatch_matches::TICKS_PER_SECOND;

use crate::analyze::Analysis;
use crate::facts::SECOND;
use crate::table::{Cell, STEP, Table, number};
use crate::trace::{BEFORE, Flight};
use crate::weapons::{shown_name, weapon_of};

const MAGIC: &[u8; 4] = b"SKR1";
const FRAME: i32 = 4;
const TURN: f32 = 32_768.0 / 180.0;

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
    ]
    .into_iter()
    .enumerate()
    .fold(0, |all, (bit, is_set)| all | u8::from(is_set) << bit)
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
    let mut body = Vec::new();
    let mut spans = Vec::new();
    for round in &analysis.rounds {
        let from = (round.live - BEFORE).max(round.start) / STEP * STEP;
        let ticks: Vec<i32> = (from..=round.until).step_by(FRAME as usize).collect();
        for player in &analysis.order {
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
    let shots = named("weapon_fire").filter_map(|event| {
        let weapon = weapon_of(crate::table::text(event, "weapon"));
        let by = table
            .player(event, "user_steamid")
            .filter(|_| weapon.is_gun())?;
        Some((event.tick, shown(by)?))
    });
    let blinds = named("player_blind").filter_map(|event| {
        let ticks = (number(event, "blind_duration") * f64::from(SECOND)) as i32;
        let victim = table.player(event, "user_steamid")?;
        Some((event.tick, ticks, shown(victim)?))
    });
    let header = Header {
        ticks_per_second: TICKS_PER_SECOND,
        frame_ticks: FRAME,
        weapons: table.weapons.iter().map(|name| shown_name(name)).collect(),
        rounds: spans,
        grenades: &analysis.flights,
        shots: shots.collect(),
        blinds: blinds.collect(),
    };
    let header = serde_json::to_vec(&header)?;
    let mut packed = GzEncoder::new(Vec::new(), Compression::best());
    packed.write_all(MAGIC)?;
    packed.write_all(&(header.len() as u32).to_le_bytes())?;
    packed.write_all(&header)?;
    packed.write_all(&body)?;
    packed.finish()
}
