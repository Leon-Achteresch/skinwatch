use std::collections::HashMap;
use std::ops::Range;

use serde::Serialize;

use crate::table::{Cell, Paint, Table};
use crate::weapons::glove_name;

const SPECIAL_KNIVES: Range<u32> = 500..600;

#[derive(Debug, PartialEq, Serialize)]
pub struct Skin {
    weapon: String,
    item: u32,
    paint: u32,
    seed: u32,
    wear: f32,
}

#[derive(Default)]
pub struct Looks {
    pub crosshairs: Vec<(i32, u8, String)>,
    pub skins: Vec<Skin>,
    pub worn: Vec<(i32, u8, u16, Option<u16>)>,
    pub gloves: Vec<(i32, u8, Option<u16>)>,
    pub agents: Vec<(i32, u8, u16)>,
    pub views: Vec<(i32, u8, [f32; 4], bool)>,
    known: HashMap<Paint, u16>,
    last: HashMap<u8, Cell>,
    held: HashMap<(u8, u16), u16>,
}

fn is_plain(paint: &Paint) -> bool {
    paint.paint == 0 && !SPECIAL_KNIVES.contains(&paint.item)
}

impl Looks {
    pub fn note(&mut self, table: &Table, player: u8, tick: i32, cell: &Cell) {
        let last = self.last.insert(player, *cell);
        if last.is_none_or(|last| last.crosshair != cell.crosshair)
            && let Some(code) = table.crosshairs.get(usize::from(cell.crosshair))
            && !code.is_empty()
        {
            self.crosshairs.push((tick, player, code.clone()));
        }
        if cell.agent != 0 && last.is_none_or(|last| last.agent != cell.agent) {
            self.agents.push((tick, player, cell.agent));
        }
        if last.is_none_or(|last| last.view != cell.view)
            && let Some(view) = table.views.get(usize::from(cell.view))
            && view.percent[3] > 0
        {
            let shown = view.percent.map(|value| value as f32 / 100.0);
            self.views.push((tick, player, shown, view.is_left));
        }
        if last.is_none_or(|last| last.glove != cell.glove) {
            let glove = self.skin(table, cell.glove, None);
            if last.is_some() || glove.is_some() {
                self.gloves.push((tick, player, glove));
            }
        }
        if last.is_some_and(|last| (last.weapon, last.skin) == (cell.weapon, cell.skin)) {
            return;
        }
        let before = self.held.insert((player, cell.weapon), cell.skin);
        if before == Some(cell.skin) {
            return;
        }
        let skin = self.skin(table, cell.skin, Some(cell.weapon));
        if before.is_some() || skin.is_some() {
            self.worn.push((tick, player, cell.weapon, skin));
        }
    }

    fn skin(&mut self, table: &Table, index: u16, weapon: Option<u16>) -> Option<u16> {
        let paint = *table.paints.get(usize::from(index))?;
        let weapon = match weapon {
            Some(weapon) => table.weapons.get(usize::from(weapon))?,
            None => glove_name(paint.item)?,
        };
        if is_plain(&paint) {
            return None;
        }
        let Self { known, skins, .. } = self;
        Some(*known.entry(paint).or_insert_with(|| {
            skins.push(Skin {
                weapon: weapon.into(),
                item: paint.item,
                paint: paint.paint,
                seed: paint.seed,
                wear: f32::from_bits(paint.wear_bits),
            });
            (skins.len() - 1) as u16
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::table::View;

    #[test]
    fn a_skin_is_told_when_a_player_holds_another_one_of_the_same_weapon() {
        let paint = |item, paint| Paint {
            item,
            paint,
            seed: 7,
            wear_bits: 0.25_f32.to_bits(),
        };
        let table = Table {
            weapons: ["AK-47", "knife", "Karambit"].map(String::from).to_vec(),
            crosshairs: vec![String::new(), "CSGO-a".into()],
            views: vec![
                View {
                    percent: [0; 4],
                    is_left: false,
                },
                View {
                    percent: [250, 0, -150, 6_800],
                    is_left: true,
                },
            ],
            paints: vec![
                paint(7, 0),
                paint(7, 282),
                paint(42, 0),
                paint(507, 0),
                paint(0, 10_058),
                paint(5_030, 10_058),
            ],
            ..Table::default()
        };
        let mut looks = Looks::default();
        let held = [
            (0, 0, 0),
            (1, 2, 1),
            (0, 1, 1),
            (1, 2, 1),
            (0, 1, 1),
            (0, 0, 1),
            (2, 3, 1),
        ];
        for (tick, (weapon, skin, crosshair)) in held.into_iter().enumerate() {
            let cell = Cell {
                weapon,
                skin,
                crosshair,
                glove: if tick < 3 { 4 } else { 5 },
                agent: if tick < 5 { 5036 } else { 4613 },
                view: u16::from(tick > 1),
                ..Cell::default()
            };
            looks.note(&table, 4, tick as i32, &cell);
        }
        assert_eq!(
            looks.worn,
            [(2, 4, 0, Some(0)), (5, 4, 0, None), (6, 4, 2, Some(2))]
        );
        assert_eq!(looks.crosshairs, [(1, 4, "CSGO-a".into())]);
        assert_eq!(looks.gloves, [(3, 4, Some(1))]);
        assert_eq!(looks.agents, [(0, 4, 5036), (5, 4, 4613)]);
        assert_eq!(looks.views, [(2, 4, [2.5, 0.0, -1.5, 68.0], true)]);
        let shown = looks
            .skins
            .iter()
            .map(|skin| (&skin.weapon[..], skin.paint));
        assert_eq!(
            shown.collect::<Vec<_>>(),
            [("AK-47", 282), ("Sport Gloves", 10_058), ("Karambit", 0)]
        );
    }
}
