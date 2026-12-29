use skinwatch_matches::{MatchRound, Moment, MomentKind};

use crate::analyze::{NEAR, STANDS_BELOW, Scene, TRADE};
use crate::facts::{Kill, SECOND};
use crate::sight::{angles_to, eye, is_open};
use crate::weapons::{Class, weapon_of};

const MOST_PER_DEATH: usize = 2;
const LOST_GRENADES: u16 = 500;
const LONG_FLASH: i32 = SECOND * 3 / 2;
const LAST_FIGHT: i32 = SECOND * 3 / 2;
const MOVING_SHOTS: usize = 3;
const SLOW: i32 = SECOND * 6 / 10;
const RELOADS: i32 = SECOND * 2;
const HIGH_OR_LOW: f32 = 7.0;
const CLOSE: f32 = 300.0;
const BIG_LEAD: usize = 2;

struct Finder<'a> {
    scene: &'a Scene<'a>,
    found: Vec<Moment>,
}

impl Finder<'_> {
    fn add(
        &mut self,
        kind: MomentKind,
        player: usize,
        tick: i32,
        value: Option<f64>,
        other: Option<usize>,
    ) {
        self.found.push(Moment {
            kind,
            player: player as u8,
            round: self.scene.number,
            tick: tick.max(0) as u32,
            place: self.scene.area(player, tick - 2),
            value: value.map(|value| (value * 10.0).round() / 10.0),
            other: other.map(|other| other as u8),
        });
    }

    fn reasons(&self, index: usize, kill: &Kill, killer: usize) -> Vec<(MomentKind, Option<f64>)> {
        let scene = self.scene;
        let (table, facts) = (scene.table, scene.facts);
        let (victim, tick) = (kill.victim, kill.tick);
        let mut reasons = Vec::new();
        let Some(own) = table.cell(victim, tick - 2) else {
            return reasons;
        };
        let team = |player: usize| scene.frame.team[player];
        if let Some(blind) = facts
            .is_blind(victim, tick)
            .filter(|blind| blind.ticks >= SECOND)
        {
            let kind = match team(blind.by) == team(victim) {
                true => MomentKind::BlindedByMate,
                false => MomentKind::BlindDeath,
            };
            reasons.push((kind, Some(f64::from(blind.ticks) / f64::from(SECOND))));
        }
        let reloads = facts.reloads.iter().any(|(at, by)| {
            *by == victim
                && (tick - RELOADS..tick).contains(at)
                && !facts
                    .gun_shots(victim)
                    .any(|shot| (*at + 1..=tick).contains(&shot.tick))
        });
        if reloads {
            reasons.push((MomentKind::ReloadDeath, None));
        }
        let shots: Vec<_> = facts
            .gun_shots(victim)
            .filter(|shot| (tick - LAST_FIGHT..=tick).contains(&shot.tick))
            .collect();
        let rifle = shots
            .iter()
            .filter(|shot| weapon_of(&shot.weapon).class == Class::Rifle);
        let moving = rifle.clone().filter(|shot| {
            table
                .cell(victim, shot.tick)
                .is_some_and(|cell| cell.speed >= STANDS_BELOW * weapon_of(&shot.weapon).top_speed)
        });
        let (fired, moving) = (rifle.clone().count(), moving.count());
        if fired >= MOVING_SHOTS && 2 * moving > fired {
            let part = 100.0 * moving as f64 / fired as f64;
            reasons.push((MomentKind::MovingShots, Some(part)));
        }
        if let Some(sighting) = facts.sees(victim, killer, tick) {
            let waited = tick - sighting.from;
            let fired = facts
                .gun_shots(victim)
                .any(|shot| (sighting.from..=tick).contains(&shot.tick));
            if waited >= SLOW && !fired {
                let ms = 1_000.0 * f64::from(waited) / f64::from(SECOND);
                reasons.push((MomentKind::SlowReaction, Some(ms)));
            }
            let cells = table
                .cell(victim, sighting.from)
                .zip(table.cell(killer, sighting.from));
            if let Some((before, enemy)) = cells.filter(|_| waited < 2 * SECOND) {
                let (_, height) = angles_to(before, eye(enemy));
                let far = crate::sight::distance(before.place, enemy.place) > CLOSE;
                if far && height.abs() > HIGH_OR_LOW {
                    let kind = MomentKind::HighCrosshair;
                    reasons.push((kind, Some(f64::from(height.abs()))));
                }
            }
        }
        if let (Some(walls), Some(side)) = (scene.walls, scene.side(victim)) {
            let enemies = scene.alive(side.other(), tick - 2).into_iter();
            let open = enemies
                .filter_map(|enemy| table.cell(enemy, tick - 2))
                .filter(|enemy| is_open(walls, &[], tick, own, enemy))
                .count();
            if open >= 2 {
                reasons.push((MomentKind::Overpeek, Some(open as f64)));
            }
        }
        if let Some(side) = scene.side(victim) {
            let mates = scene.alive(side, tick - 2).len();
            let enemies = scene.alive(side.other(), tick - 2).len();
            if mates >= enemies + BIG_LEAD && scene.links.traded_by[index].is_none() {
                let lead = (mates - enemies) as f64;
                reasons.push((MomentKind::LostAdvantage, Some(lead)));
            }
        }
        if own.grenades >= LOST_GRENADES {
            let kind = MomentKind::UnusedUtility;
            reasons.push((kind, Some(f64::from(own.grenades))));
        }
        let nearest = scene.near_mates(victim, tick - 2);
        if let Some((_, distance)) = nearest.first().filter(|(_, distance)| *distance > NEAR)
            && scene.links.traded_by[index].is_none()
        {
            let kind = MomentKind::UntradedAlone;
            reasons.push((kind, Some(f64::from(*distance))));
        }
        reasons
    }
}

pub fn find(scene: &Scene, shown: &MatchRound) -> Vec<Moment> {
    let (facts, links) = (scene.facts, scene.links);
    let team = |player: usize| scene.frame.team[player];
    let mut finder = Finder {
        scene,
        found: Vec::new(),
    };
    for (index, kill) in facts.kills.iter().enumerate() {
        let Some(killer) = kill
            .killer
            .filter(|killer| team(*killer) != team(kill.victim))
        else {
            continue;
        };
        if kill.tick > scene.round.end {
            continue;
        }
        if links.opening == Some(index) {
            finder.add(
                MomentKind::OpeningKill,
                killer,
                kill.tick,
                None,
                Some(kill.victim),
            );
            finder.add(
                MomentKind::OpeningDeath,
                kill.victim,
                kill.tick,
                None,
                Some(killer),
            );
        }
        let reasons = finder.reasons(index, kill, killer);
        for (kind, value) in reasons.into_iter().take(MOST_PER_DEATH) {
            finder.add(kind, kill.victim, kill.tick, value, Some(killer));
        }
        if links.trades[index] {
            finder.add(
                MomentKind::TradeKill,
                killer,
                kill.tick,
                None,
                Some(kill.victim),
            );
        }
        if links.traded_by[index].is_none()
            && kill.tick + TRADE < scene.round.end
            && let Some((mate, distance)) = scene.near_mates(kill.victim, kill.tick).first()
            && *distance < NEAR / 2.0
        {
            let value = Some(f64::from(*distance));
            finder.add(
                MomentKind::MissedTrade,
                *mate,
                kill.tick,
                value,
                Some(kill.victim),
            );
        }
        if let Some(blind) = facts.is_blind(kill.victim, kill.tick)
            && team(blind.by) != team(kill.victim)
        {
            let seconds = Some(f64::from(blind.ticks) / f64::from(SECOND));
            finder.add(
                MomentKind::FlashKill,
                blind.by,
                blind.tick,
                seconds,
                Some(kill.victim),
            );
        }
    }
    for blind in &facts.blinds {
        let is_mate = blind.by != blind.victim && team(blind.by) == team(blind.victim);
        if is_mate && blind.ticks >= LONG_FLASH {
            let seconds = Some(f64::from(blind.ticks) / f64::from(SECOND));
            finder.add(
                MomentKind::TeamFlash,
                blind.by,
                blind.tick,
                seconds,
                Some(blind.victim),
            );
        }
    }
    for played in &shown.players {
        let player = usize::from(played.player);
        let last = facts
            .kills
            .iter()
            .rev()
            .find(|kill| kill.killer == Some(player) && team(kill.victim) != team(player));
        let Some(last) = last else {
            continue;
        };
        if played.kills >= 3 {
            let kills = Some(f64::from(played.kills));
            finder.add(MomentKind::MultiKill, player, last.tick, kills, None);
        }
        if played.clutch_won {
            let enemies = played.clutch.map(f64::from);
            finder.add(MomentKind::ClutchWon, player, last.tick, enemies, None);
        }
    }
    finder.found.sort_by_key(|moment| moment.tick);
    finder.found
}
