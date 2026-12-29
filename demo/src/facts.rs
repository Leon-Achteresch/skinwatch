use skinwatch_matches::{MatchSide, TICKS_PER_SECOND};

use crate::rounds::{Frame, MOST_PLAYERS, Round};
use crate::sight::{Point, Smoke, Walls, in_front, is_open};
use crate::table::{STEP, Table, number, text};
use crate::weapons::{real_weapon, weapon_of};

pub const SECOND: i32 = TICKS_PER_SECOND as i32;
const LOOK_EVERY: usize = 2;
const FORGOTTEN: i32 = SECOND / 2;
const SMOKE_GROWS: i32 = SECOND / 2;
const SMOKE_LASTS: i32 = 22 * SECOND;

pub struct Kill {
    pub tick: i32,
    pub killer: Option<usize>,
    pub victim: usize,
    pub assister: Option<usize>,
    pub flash_assist: bool,
    pub weapon: String,
    pub headshot: bool,
    pub wallbang: bool,
    pub smoke: bool,
    pub blind: bool,
    pub no_scope: bool,
}

pub struct Hurt {
    pub tick: i32,
    pub by: usize,
    pub victim: usize,
    pub weapon: String,
    pub damage: u32,
    pub head: bool,
}

pub struct Shot {
    pub tick: i32,
    pub by: usize,
    pub weapon: String,
}

pub struct Blind {
    pub tick: i32,
    pub by: usize,
    pub victim: usize,
    pub ticks: i32,
}

pub struct Sighting {
    pub by: usize,
    pub enemy: usize,
    pub from: i32,
    pub until: i32,
}

pub struct Bomb {
    pub planted: Option<(i32, Option<usize>, String)>,
    pub defused: Option<(i32, usize)>,
}

pub struct Facts {
    pub kills: Vec<Kill>,
    pub hurts: Vec<Hurt>,
    pub shots: Vec<Shot>,
    pub blinds: Vec<Blind>,
    pub reloads: Vec<(i32, usize)>,
    pub sightings: Vec<Sighting>,
    pub bomb: Bomb,
}

pub fn smokes(table: &Table) -> Vec<Smoke> {
    let named = |name: &'static str| table.events.iter().filter(move |event| event.name == name);
    named("smokegrenade_detonate")
        .map(|event| {
            let ends = named("smokegrenade_expired").find(|end| {
                end.tick > event.tick && number(end, "entityid") == number(event, "entityid")
            });
            let at: Point = ["x", "y", "z"].map(|axis| number(event, axis) as f32);
            Smoke {
                at: [at[0], at[1], at[2] + 60.0],
                from: event.tick + SMOKE_GROWS,
                until: ends
                    .map_or(event.tick + SMOKE_LASTS, |end| end.tick)
                    .min(event.tick + SMOKE_LASTS),
            }
        })
        .collect()
}

impl Facts {
    pub fn collect(
        table: &Table,
        frame: &Frame,
        round: &Round,
        walls: Option<&Walls>,
        smokes: &[Smoke],
    ) -> Self {
        let mut facts = Self {
            kills: Vec::new(),
            hurts: Vec::new(),
            shots: Vec::new(),
            blinds: Vec::new(),
            reloads: Vec::new(),
            sightings: Vec::new(),
            bomb: Bomb {
                planted: None,
                defused: None,
            },
        };
        let plays = |player: &usize| frame.team[*player].is_some();
        let mut health = vec![100_u32; table.players.len()];
        let events = table
            .events
            .iter()
            .filter(|event| (round.live..=round.until).contains(&event.tick));
        for event in events {
            let tick = event.tick;
            let who = |name| table.player(event, name).filter(plays);
            let user = who("user_steamid");
            match (event.name.as_str(), user) {
                ("player_death", Some(victim)) => {
                    let killer = who("attacker_steamid").filter(|killer| *killer != victim);
                    facts.kills.push(Kill {
                        tick,
                        killer,
                        victim,
                        assister: who("assister_steamid"),
                        flash_assist: number(event, "assistedflash") > 0.0,
                        weapon: text(event, "weapon").into(),
                        headshot: number(event, "headshot") > 0.0,
                        wallbang: number(event, "penetrated") > 0.0,
                        smoke: number(event, "thrusmoke") > 0.0,
                        blind: number(event, "attackerblind") > 0.0,
                        no_scope: number(event, "noscope") > 0.0,
                    });
                }
                ("player_hurt", Some(victim)) => {
                    let damage = (number(event, "dmg_health").max(0.0) as u32).min(health[victim]);
                    health[victim] -= damage;
                    let by = who("attacker_steamid");
                    if let Some(by) = by.filter(|by| frame.team[*by] != frame.team[victim]) {
                        let last = facts.shots.iter().rev().find(|shot| shot.by == by);
                        let fired = last.map_or("", |shot| &shot.weapon);
                        let weapon = real_weapon(text(event, "weapon"), fired).into();
                        facts.hurts.push(Hurt {
                            tick,
                            by,
                            victim,
                            weapon,
                            damage,
                            head: text(event, "hitgroup") == "head",
                        });
                    }
                }
                ("weapon_fire", Some(by)) => facts.shots.push(Shot {
                    tick,
                    by,
                    weapon: text(event, "weapon").into(),
                }),
                ("weapon_reload", Some(by)) => facts.reloads.push((tick, by)),
                ("player_blind", Some(victim)) => {
                    let ticks = (number(event, "blind_duration") * f64::from(SECOND)) as i32;
                    if let Some(by) = who("attacker_steamid").filter(|_| ticks > 0) {
                        facts.blinds.push(Blind {
                            tick,
                            by,
                            victim,
                            ticks,
                        });
                    }
                }
                ("bomb_planted", by) => {
                    let area = by
                        .and_then(|by| table.cell(by, tick))
                        .map_or("", |cell| &table.areas[usize::from(cell.area)]);
                    let site = area.strip_prefix("Bombsite").unwrap_or_default();
                    facts.bomb.planted = Some((tick, by, site.into()));
                }
                ("bomb_defused", Some(by)) => facts.bomb.defused = Some((tick, by)),
                _ => {}
            }
        }
        facts.sightings = sightings(table, frame, round, walls, smokes);
        facts
    }

    pub fn sees(&self, by: usize, enemy: usize, tick: i32) -> Option<&Sighting> {
        self.sightings.iter().find(|sighting| {
            (sighting.by, sighting.enemy) == (by, enemy)
                && (sighting.from..=sighting.until).contains(&tick)
        })
    }

    pub fn sees_anyone(&self, by: usize, tick: i32) -> bool {
        self.sightings
            .iter()
            .any(|sighting| sighting.by == by && (sighting.from..=sighting.until).contains(&tick))
    }

    pub fn is_blind(&self, player: usize, tick: i32) -> Option<&Blind> {
        self.blinds.iter().rev().find(|blind| {
            blind.victim == player && (blind.tick..blind.tick + blind.ticks).contains(&tick)
        })
    }

    pub fn gun_shots(&self, by: usize) -> impl Iterator<Item = &Shot> {
        self.shots
            .iter()
            .filter(move |shot| shot.by == by && weapon_of(&shot.weapon).is_gun())
    }
}

pub fn alive(
    table: &Table,
    frame: &Frame,
    round: &Round,
    side: MatchSide,
    tick: i32,
) -> Vec<usize> {
    let index = table.index(tick);
    (0..table.players.len())
        .filter(|player| {
            frame.team[*player].is_some_and(|team| round.side(team) == side)
                && table.cells[*player][index]
                    .as_ref()
                    .is_some_and(|cell| cell.alive)
        })
        .collect()
}

fn sightings(
    table: &Table,
    frame: &Frame,
    round: &Round,
    walls: Option<&Walls>,
    smokes: &[Smoke],
) -> Vec<Sighting> {
    let count = table.players.len().min(MOST_PLAYERS);
    let mut open: Vec<Option<Sighting>> = (0..count * count).map(|_| None).collect();
    let mut found = Vec::new();
    let (first, last) = (table.index(round.live), table.index(round.end));
    for index in (first..=last).step_by(LOOK_EVERY) {
        let tick = table.ticks[index];
        for a in 0..count {
            for b in a + 1..count {
                let (Some(one), Some(two)) = (&table.cells[a][index], &table.cells[b][index])
                else {
                    continue;
                };
                let are_enemies = match (frame.team[a], frame.team[b]) {
                    (Some(one), Some(two)) => one != two,
                    _ => false,
                };
                if !are_enemies || !one.alive || !two.alive {
                    continue;
                }
                let looks = [in_front(one, two), in_front(two, one)];
                let sees = match walls {
                    _ if looks == [false; 2] => looks,
                    Some(walls) if is_open(walls, smokes, tick, one, two) => looks,
                    Some(_) => [false; 2],
                    None => [
                        looks[0] && two.seen_by & (1 << a) != 0,
                        looks[1] && one.seen_by & (1 << b) != 0,
                    ],
                };
                for (sees, by, enemy) in [(sees[0], a, b), (sees[1], b, a)] {
                    if !sees {
                        continue;
                    }
                    let known = &mut open[by * count + enemy];
                    match known {
                        Some(known) if tick - known.until <= FORGOTTEN => known.until = tick,
                        _ => {
                            let new = Sighting {
                                by,
                                enemy,
                                from: tick,
                                until: tick + STEP,
                            };
                            found.extend(known.replace(new));
                        }
                    }
                }
            }
        }
    }
    found.extend(open.into_iter().flatten());
    found.sort_by_key(|sighting| sighting.from);
    found
}
