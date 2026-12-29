use skinwatch_matches::{
    Buy, MatchKill, MatchPlayer, MatchReport, MatchRound, MatchSide, Moment, PlayerStats, RoundEnd,
    RoundPlayer, SideStats, VERSION, WeaponStats,
};

use crate::chance::Situation;
use crate::facts::{Facts, Hurt, Kill, SECOND, Shot, alive, smokes};
use crate::moments;
use crate::rounds::{Frame, Round, find};
use crate::sight::{Walls, angle_between, distance};
use crate::table::{Table, number};
use crate::trace::{self, Flight, Places};
use crate::weapons::{Class, weapon_of};

pub const TRADE: i32 = 5 * SECOND;
pub const NEAR: f32 = 1_000.0;
pub const STANDS_BELOW: f32 = 0.34;
pub const SEEN_FLASH: i32 = SECOND * 11 / 10;
const CROUCHED: f32 = 0.5;
const SAME_SPRAY: i32 = 13;
const SPRAY: usize = 3;
const BY_KILL: f64 = 0.5;
const BY_DAMAGE: f64 = 0.35;
const BY_FLASH: f64 = 0.15;
const ECO_BELOW: u32 = 2_000;
const FULL_FROM: u32 = 3_800;
const RANK_PREMIER: f64 = 11.0;

#[derive(Default)]
struct Tally {
    stats: PlayerStats,
    sides: [SideStats; 2],
    side_damage: [u32; 2],
    weapons: Vec<WeaponStats>,
    contributed: u32,
    spotted: [u32; 2],
    sprayed: [u32; 2],
    head: [u32; 2],
    standing: [u32; 2],
    angles: Vec<f64>,
    times: Vec<f64>,
    lost: u32,
    mate_distances: Vec<f64>,
}

impl Tally {
    fn weapon(&mut self, id: &str) -> &mut WeaponStats {
        let name = weapon_of(id).name;
        let known = self.weapons.iter().position(|weapon| weapon.name == name);
        let index = known.unwrap_or_else(|| {
            self.weapons.push(WeaponStats {
                name: name.into(),
                kills: 0,
                headshots: 0,
                shots: 0,
                hits: 0,
                damage: 0,
            });
            self.weapons.len() - 1
        });
        &mut self.weapons[index]
    }
}

fn percent([part, whole]: [u32; 2]) -> Option<f64> {
    (whole > 0).then(|| round(100.0 * f64::from(part) / f64::from(whole)))
}

fn round(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

fn median(mut values: Vec<f64>) -> Option<f64> {
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    let upper = *values.get(middle)?;
    Some(round(match values.len() % 2 {
        0 => (values[middle - 1] + upper) / 2.0,
        _ => upper,
    }))
}

fn mean(values: &[f64]) -> Option<f64> {
    (!values.is_empty()).then(|| round(values.iter().sum::<f64>() / values.len() as f64))
}

pub struct Links {
    pub trades: Vec<bool>,
    pub traded_by: Vec<Option<usize>>,
    pub opening: Option<usize>,
}

fn link(frame: &Frame, kills: &[Kill]) -> Links {
    let enemies = |a: usize, b: usize| frame.team[a] != frame.team[b];
    let mut trades = vec![false; kills.len()];
    let mut traded_by = vec![None; kills.len()];
    for (index, kill) in kills.iter().enumerate() {
        let Some(killer) = kill.killer.filter(|killer| enemies(*killer, kill.victim)) else {
            continue;
        };
        let avenged = kills[..index].iter().enumerate().filter(|(_, earlier)| {
            earlier.killer == Some(kill.victim)
                && !enemies(earlier.victim, killer)
                && kill.tick - earlier.tick <= TRADE
        });
        for (earlier, _) in avenged {
            trades[index] = true;
            traded_by[earlier] = Some(index);
        }
    }
    let opening = kills.iter().position(|kill| {
        kill.killer
            .is_some_and(|killer| enemies(killer, kill.victim))
    });
    Links {
        trades,
        traded_by,
        opening,
    }
}

pub struct Scene<'a> {
    pub table: &'a Table,
    pub frame: &'a Frame,
    pub round: &'a Round,
    pub number: u32,
    pub facts: &'a Facts,
    pub links: &'a Links,
    pub walls: Option<&'a Walls>,
}

impl Scene<'_> {
    pub fn side(&self, player: usize) -> Option<MatchSide> {
        self.frame.team[player].map(|team| self.round.side(team))
    }

    pub fn alive(&self, side: MatchSide, tick: i32) -> Vec<usize> {
        alive(self.table, self.frame, self.round, side, tick)
    }

    pub fn near_mates(&self, player: usize, tick: i32) -> Vec<(usize, f32)> {
        let Some((side, own)) = self.side(player).zip(self.table.cell(player, tick)) else {
            return Vec::new();
        };
        let mates = self.alive(side, tick).into_iter();
        let mut mates: Vec<_> = mates
            .filter(|mate| *mate != player)
            .filter_map(|mate| {
                let cell = self.table.cell(mate, tick)?;
                Some((mate, distance(cell.place, own.place)))
            })
            .collect();
        mates.sort_by(|a, b| a.1.total_cmp(&b.1));
        mates
    }

    pub fn area(&self, player: usize, tick: i32) -> String {
        let cell = self.table.cell(player, tick);
        cell.map_or_else(String::new, |cell| {
            self.table.areas[usize::from(cell.area)].clone()
        })
    }
}

fn is_hit(shot: &Shot, hurts: &[Hurt]) -> bool {
    hurts.iter().any(|hurt| {
        hurt.by == shot.by
            && (shot.tick..=shot.tick + 1).contains(&hurt.tick)
            && weapon_of(&hurt.weapon).is_gun()
    })
}

fn count_shots(scene: &Scene, player: usize, tally: &mut Tally) {
    let facts = scene.facts;
    let shots: Vec<_> = facts.gun_shots(player).collect();
    let mut spray: Vec<&Shot> = Vec::new();
    let end_spray = |spray: &mut Vec<&Shot>, sprayed: &mut [u32; 2]| {
        if spray.len() >= SPRAY {
            sprayed[0] += spray
                .iter()
                .filter(|shot| is_hit(shot, &facts.hurts))
                .count() as u32;
            sprayed[1] += spray.len() as u32;
        }
        spray.clear();
    };
    for shot in shots {
        let weapon = weapon_of(&shot.weapon);
        let hit = u32::from(is_hit(shot, &facts.hurts));
        tally.stats.shots += 1;
        tally.stats.hits += hit;
        let own = tally.weapon(&shot.weapon);
        own.shots += 1;
        own.hits += hit;
        let sees = facts.sees_anyone(player, shot.tick);
        if sees {
            tally.spotted[0] += hit;
            tally.spotted[1] += 1;
        }
        let goes_on = spray
            .last()
            .is_some_and(|last| shot.tick - last.tick <= SAME_SPRAY && last.weapon == shot.weapon);
        if !goes_on {
            end_spray(&mut spray, &mut tally.sprayed);
        }
        if weapon.class != Class::Rifle || !sees {
            continue;
        }
        spray.push(shot);
        let cell = scene.table.cell(player, shot.tick);
        if let Some(cell) = cell.filter(|cell| cell.duck < CROUCHED) {
            tally.standing[0] += u32::from(cell.speed < STANDS_BELOW * weapon.top_speed);
            tally.standing[1] += 1;
        }
    }
    end_spray(&mut spray, &mut tally.sprayed);
}

fn count_duels(scene: &Scene, player: usize, tally: &mut Tally) {
    let facts = scene.facts;
    let mut known: Vec<(usize, i32)> = Vec::new();
    for hurt in facts.hurts.iter().filter(|hurt| hurt.by == player) {
        let weapon = weapon_of(&hurt.weapon);
        tally.stats.damage += hurt.damage;
        let own = tally.weapon(&hurt.weapon);
        own.damage += hurt.damage;
        match hurt.weapon.as_str() {
            "hegrenade" => tally.stats.he_damage += hurt.damage,
            "inferno" | "molotov" | "incgrenade" => tally.stats.fire_damage += hurt.damage,
            _ => {}
        }
        if !weapon.is_gun() {
            continue;
        }
        if weapon.class != Class::Sniper {
            tally.head[0] += u32::from(hurt.head);
            tally.head[1] += 1;
        }
        let Some(sighting) = facts.sees(player, hurt.victim, hurt.tick) else {
            continue;
        };
        if known.contains(&(hurt.victim, sighting.from)) {
            continue;
        }
        known.push((hurt.victim, sighting.from));
        let waited = hurt.tick - sighting.from;
        let cells = scene
            .table
            .cell(player, sighting.from)
            .zip(scene.table.cell(player, hurt.tick));
        if let Some((before, then)) = cells.filter(|_| waited < SECOND) {
            tally
                .times
                .push(1_000.0 * f64::from(waited) / f64::from(SECOND));
            tally.angles.push(f64::from(angle_between(before, then)));
        }
    }
}

fn count_grenades(scene: &Scene, player: usize, tally: &mut Tally) {
    let facts = scene.facts;
    for shot in facts.shots.iter().filter(|shot| shot.by == player) {
        match shot.weapon.trim_start_matches("weapon_") {
            "flashbang" => tally.stats.flashes += 1,
            "hegrenade" => tally.stats.he_grenades += 1,
            "smokegrenade" => tally.stats.smokes += 1,
            "molotov" | "incgrenade" => tally.stats.fires += 1,
            _ => {}
        }
    }
    for blind in facts.blinds.iter().filter(|blind| blind.by == player) {
        if blind.ticks < SEEN_FLASH || blind.victim == player {
            continue;
        }
        if scene.frame.team[blind.victim] == scene.frame.team[player] {
            tally.stats.mates_flashed += 1;
            continue;
        }
        tally.stats.enemies_flashed += 1;
        tally.stats.blind_seconds += f64::from(blind.ticks) / f64::from(SECOND);
        let died = facts.kills.iter().any(|kill| {
            kill.victim == blind.victim
                && (blind.tick..blind.tick + blind.ticks).contains(&kill.tick)
                && kill
                    .killer
                    .is_some_and(|killer| scene.frame.team[killer] == scene.frame.team[player])
        });
        tally.stats.flash_assists += u32::from(died);
    }
}

fn count_trades(scene: &Scene, tallies: &mut [Tally]) {
    let kills = &scene.facts.kills;
    for (index, kill) in kills.iter().enumerate() {
        let Some(killer) = kill.killer else {
            continue;
        };
        if scene.frame.team[killer] == scene.frame.team[kill.victim] {
            continue;
        }
        let mates = scene.near_mates(kill.victim, kill.tick);
        if let Some((_, distance)) = mates.first() {
            tallies[kill.victim]
                .mate_distances
                .push(f64::from(*distance));
        }
        let near = mates.iter().filter(|(_, distance)| *distance < NEAR);
        tallies[kill.victim].stats.tradeable_deaths += u32::from(near.clone().next().is_some());
        tallies[kill.victim].stats.traded_deaths +=
            u32::from(scene.links.traded_by[index].is_some());
        let avenger = scene.links.traded_by[index];
        match avenger.and_then(|avenger| kills[avenger].killer) {
            Some(avenger) => {
                tallies[avenger].stats.trade_kills += 1;
                tallies[avenger].stats.trade_chances += 1;
            }
            None => {
                for (mate, _) in near {
                    tallies[*mate].stats.trade_chances += 1;
                }
            }
        }
    }
}

fn buy(round: &Round, previous: Option<&Round>, equipment: u32) -> Buy {
    let swapped = previous.is_none_or(|previous| previous.sides != round.sides);
    match equipment {
        _ if swapped && round.score[0] + round.score[1] <= 24 => Buy::Pistol,
        ..ECO_BELOW => Buy::Eco,
        ECO_BELOW..FULL_FROM => Buy::Force,
        _ => Buy::Full,
    }
}

struct Swings {
    kills: Vec<f64>,
    players: Vec<f64>,
    chances: Vec<(u32, f64)>,
    clutches: Vec<Option<u8>>,
}

fn share_out(players: &[usize], amount: f64, all: &mut [f64]) {
    for player in players {
        all[*player] += amount / players.len() as f64;
    }
}

fn swings(scene: &Scene) -> Swings {
    let (facts, round) = (scene.facts, scene.round);
    let count = scene.table.players.len();
    let mut living = [MatchSide::T, MatchSide::Ct].map(|side| scene.alive(side, round.live));
    let worth = |players: &[usize]| -> f64 {
        let cells = players
            .iter()
            .filter_map(|player| scene.table.cell(*player, round.live));
        cells.map(|cell| f64::from(cell.equipment)).sum()
    };
    let (t, ct) = (worth(&living[0]), worth(&living[1]));
    let mut now = Situation {
        t: living[0].len(),
        ct: living[1].len(),
        planted: false,
        money: (t - ct) / (t + ct).max(1.0),
    };
    let mut swings = Swings {
        kills: vec![0.0; facts.kills.len()],
        players: vec![0.0; count],
        chances: vec![(round.live as u32, round_chance(now.t_wins()))],
        clutches: vec![None; count],
    };
    let plant = facts.bomb.planted.as_ref();
    let mut waits = plant.filter(|(tick, ..)| *tick <= round.end);
    let last = facts.kills.len();
    for index in 0..=last {
        let kill = facts.kills.get(index).filter(|kill| kill.tick <= round.end);
        let is_next = |tick: i32| kill.is_none_or(|kill| tick <= kill.tick);
        if let Some((tick, _, _)) = waits.filter(|(tick, ..)| is_next(*tick)) {
            waits = None;
            let before = now.t_wins();
            now.planted = true;
            let change = now.t_wins() - before;
            share_out(&living[0], change, &mut swings.players);
            share_out(&living[1], -change, &mut swings.players);
            swings
                .chances
                .push((*tick as u32, round_chance(now.t_wins())));
        }
        let Some(kill) = kill else {
            break;
        };
        let Some(side) = scene.side(kill.victim) else {
            continue;
        };
        let group = &mut living[side.index()];
        let Some(place) = group.iter().position(|player| *player == kill.victim) else {
            continue;
        };
        group.remove(place);
        let before = now.wins(side);
        (now.t, now.ct) = (living[0].len(), living[1].len());
        let lost = before - now.wins(side);
        swings.kills[index] = round_chance(lost);
        credit(scene, kill, lost, &mut swings.players);
        swings
            .chances
            .push((kill.tick as u32, round_chance(now.t_wins())));
        for (own, other) in [(0, 1), (1, 0)] {
            if let [hero] = living[own][..]
                && !living[other].is_empty()
            {
                swings.clutches[hero].get_or_insert(living[other].len() as u8);
            }
        }
    }
    let rest = 1.0 - now.wins(round.winner);
    let (winners, losers) = (round.winner.index(), round.winner.other().index());
    match facts.bomb.defused {
        Some((_, hero)) if round.reason == RoundEnd::Defused => swings.players[hero] += rest,
        _ => share_out(&living[winners], rest, &mut swings.players),
    }
    share_out(&living[losers], -rest, &mut swings.players);
    let end = if round.winner == MatchSide::T {
        1.0
    } else {
        0.0
    };
    swings.chances.push((round.end as u32, end));
    swings
}

fn round_chance(value: f64) -> f64 {
    (value * 1_000.0).round() / 1_000.0
}

fn credit(scene: &Scene, kill: &Kill, lost: f64, players: &mut [f64]) {
    let Some(killer) = kill.killer else {
        players[kill.victim] -= lost;
        return;
    };
    if scene.frame.team[killer] == scene.frame.team[kill.victim] {
        players[killer] -= lost;
        return;
    }
    players[kill.victim] -= lost;
    let helpers: Vec<_> = scene
        .facts
        .hurts
        .iter()
        .filter(|hurt| hurt.victim == kill.victim && hurt.by != killer && hurt.tick <= kill.tick)
        .collect();
    let damage: u32 = helpers.iter().map(|hurt| hurt.damage).sum();
    let blinded_by = scene.facts.is_blind(kill.victim, kill.tick);
    let flash = blinded_by
        .filter(|blind| blind.ticks >= SEEN_FLASH)
        .map(|blind| blind.by)
        .filter(|by| *by != killer && scene.frame.team[*by] == scene.frame.team[killer]);
    let by_damage = BY_DAMAGE * f64::from(damage) / 100.0;
    let by_flash = if flash.is_some() { BY_FLASH } else { 0.0 };
    let whole = BY_KILL + by_damage + by_flash;
    players[killer] += lost * BY_KILL / whole;
    for hurt in helpers {
        players[hurt.by] += lost * BY_DAMAGE * f64::from(hurt.damage) / 100.0 / whole;
    }
    if let Some(flash) = flash {
        players[flash] += lost * by_flash / whole;
    }
}

fn play(
    scene: &Scene,
    previous: Option<&Round>,
    tallies: &mut [Tally],
) -> (MatchRound, Vec<MatchKill>) {
    let (table, facts, links, round) = (scene.table, scene.facts, scene.links, scene.round);
    let is_played = [MatchSide::T, MatchSide::Ct]
        .iter()
        .all(|side| !scene.alive(*side, round.live).is_empty());
    let swings = swings(scene);
    count_trades(scene, tallies);
    let enemy_kill = |kill: &Kill| {
        kill.killer
            .is_some_and(|killer| scene.frame.team[killer] != scene.frame.team[kill.victim])
    };
    let mut played = Vec::new();
    for (player, tally) in tallies.iter_mut().enumerate() {
        let Some(side) = scene.side(player).filter(|_| is_played) else {
            continue;
        };
        let start = table.cell(player, round.live);
        let Some(start) = start.filter(|cell| cell.side.is_some() && cell.alive) else {
            continue;
        };
        count_shots(scene, player, tally);
        let before = tally.stats.damage;
        count_duels(scene, player, tally);
        count_grenades(scene, player, tally);
        let damage = tally.stats.damage - before;
        let own = facts.kills.iter().enumerate();
        let own: Vec<_> = own
            .filter(|(_, kill)| kill.killer == Some(player) && enemy_kill(kill))
            .collect();
        let death = facts.kills.iter().position(|kill| kill.victim == player);
        let assists = facts.kills.iter().filter(|kill| {
            kill.assister == Some(player)
                && scene.frame.team[kill.victim] != scene.frame.team[player]
        });
        let assists = assists.count() as u32;
        let kills = own.len() as u32;
        let survived = death.is_none_or(|death| facts.kills[death].tick > round.end);
        let kast = kills > 0
            || assists > 0
            || survived
            || death.is_some_and(|death| links.traded_by[death].is_some());
        let clutch = swings.clutches[player];
        let clutch_won = clutch.is_some() && side == round.winner;
        for (index, kill) in &own {
            let weapon = tally.weapon(&kill.weapon);
            weapon.kills += 1;
            weapon.headshots += u32::from(kill.headshot);
            tally.stats.headshots += u32::from(kill.headshot);
            tally.stats.opening_kills += u32::from(links.opening == Some(*index));
        }
        let stats = &mut tally.stats;
        if kills >= 2 {
            stats.multi_kills[(kills.min(5) - 2) as usize] += 1;
        }
        if let Some(death) = death {
            stats.deaths += 1;
            stats.opening_deaths += u32::from(links.opening == Some(death));
            let last = table.cell(player, facts.kills[death].tick - 4);
            tally.lost += last.map_or(0, |cell| u32::from(cell.grenades));
        }
        stats.rounds += 1;
        stats.kills += kills;
        stats.assists += assists;
        stats.clutches += u32::from(clutch.is_some());
        stats.clutches_won += u32::from(clutch_won);
        stats.impact += swings.players[player];
        let planted = facts.bomb.planted.as_ref().and_then(|(_, by, _)| *by);
        stats.bomb_plants += u32::from(planted == Some(player));
        let defused = facts.bomb.defused.map(|(_, by)| by);
        stats.bomb_defuses += u32::from(defused == Some(player));
        tally.contributed += u32::from(kast);
        let half = &mut tally.sides[side.index()];
        half.rounds += 1;
        half.kills += kills;
        half.deaths += u32::from(death.is_some());
        half.impact += swings.players[player];
        tally.side_damage[side.index()] += damage;
        played.push(RoundPlayer {
            player: player as u8,
            equipment: start.equipment,
            buy: buy(round, previous, start.equipment),
            kills,
            damage,
            survived,
            kast,
            impact: round_chance(swings.players[player]),
            clutch,
            clutch_won,
            path: trace::path(table, round, player),
        });
    }
    let kills = facts.kills.iter().enumerate().filter_map(|(index, kill)| {
        let at = table.cell(kill.victim, kill.tick - 2)?.place;
        Some(MatchKill {
            round: scene.number,
            tick: kill.tick as u32,
            killer: kill.killer.map(|killer| killer as u8),
            victim: kill.victim as u8,
            assister: kill.assister.map(|assister| assister as u8),
            flash_assist: kill.flash_assist,
            weapon: weapon_of(&kill.weapon).name.into(),
            headshot: kill.headshot,
            wallbang: kill.wallbang,
            smoke: kill.smoke,
            blind: kill.blind,
            no_scope: kill.no_scope,
            opening: links.opening == Some(index),
            trade: links.trades[index],
            traded: links.traded_by[index].is_some(),
            swing: swings.kills[index],
            place: scene.area(kill.victim, kill.tick - 2),
            from: kill
                .killer
                .and_then(|killer| table.cell(killer, kill.tick))
                .map(|cell| cell.place),
            at,
        })
    });
    let kills = kills.collect();
    let planted = facts.bomb.planted.as_ref();
    let shown = MatchRound {
        number: scene.number,
        start: round.start as u32,
        live: round.live as u32,
        end: round.end as u32,
        winner: round.winner,
        reason: round.reason,
        sides: round.sides,
        score: round.score,
        planted: planted.map(|(tick, ..)| *tick as u32),
        site: planted
            .map(|(_, _, site)| site.clone())
            .filter(|site| !site.is_empty()),
        chances: swings.chances,
        players: played,
    };
    (shown, kills)
}

fn finish(mut tally: Tally) -> (PlayerStats, [SideStats; 2], Vec<WeaponStats>) {
    let mut stats = tally.stats;
    let rounds = f64::from(stats.rounds.max(1));
    stats.adr = round(f64::from(stats.damage) / rounds);
    stats.kast = round(100.0 * f64::from(tally.contributed) / rounds);
    stats.impact = round(100.0 * stats.impact / rounds);
    stats.accuracy = percent([stats.hits, stats.shots]);
    stats.accuracy_spotted = percent(tally.spotted);
    stats.spray_accuracy = percent(tally.sprayed);
    stats.head_accuracy = percent(tally.head);
    stats.counter_strafing = percent(tally.standing);
    stats.crosshair_degrees = median(tally.angles);
    stats.time_to_damage_ms = median(tally.times);
    stats.blind_seconds = round(stats.blind_seconds);
    stats.utility_lost = round(f64::from(tally.lost) / f64::from(stats.deaths.max(1)));
    stats.mate_distance = mean(&tally.mate_distances);
    for (side, damage) in tally.sides.iter_mut().zip(tally.side_damage) {
        let rounds = f64::from(side.rounds.max(1));
        side.adr = round(f64::from(damage) / rounds);
        side.impact = round(100.0 * side.impact / rounds);
    }
    tally
        .weapons
        .sort_by_key(|weapon| std::cmp::Reverse((weapon.kills, weapon.damage)));
    (stats, tally.sides, tally.weapons)
}

fn fingerprint(map: &str, players: &[(u64, String)], kills: &[MatchKill]) -> String {
    let mut ids: Vec<u64> = players.iter().map(|(id, _)| *id).collect();
    ids.sort_unstable();
    let ticks = kills.iter().map(|kill| u64::from(kill.tick));
    let words = ids.into_iter().chain(ticks).flat_map(u64::to_le_bytes);
    let hash = map
        .bytes()
        .chain(words)
        .fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
            (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
        });
    format!("{hash:016x}")
}

fn rank(table: &Table, player: usize) -> (Option<u32>, Option<i32>) {
    let change = table.events.iter().rev().find(|event| {
        event.name == "rank_update"
            && number(event, "rank_type_id") == RANK_PREMIER
            && table.player(event, "user_steamid") == Some(player)
    });
    let new = change
        .map(|event| number(event, "rank_new"))
        .unwrap_or_default();
    if new <= 0.0 {
        return (None, None);
    }
    let old = change
        .map(|event| number(event, "rank_old"))
        .unwrap_or_default();
    let moved = (old > 0.0).then_some((new - old) as i32);
    (Some(new as u32), moved)
}

pub struct Analysis {
    pub report: MatchReport,
    pub order: Vec<usize>,
    pub flights: Vec<Flight>,
    pub rounds: Vec<Round>,
}

pub fn analyze(table: &Table, walls: Option<&Walls>) -> Analysis {
    let frame = find(table);
    let smokes = smokes(table);
    let mut tallies: Vec<Tally> = table.players.iter().map(|_| Tally::default()).collect();
    let (mut rounds, mut kills, mut found) = (Vec::new(), Vec::new(), Vec::new());
    for (index, round) in frame.rounds.iter().enumerate() {
        let facts = Facts::collect(table, &frame, round, walls, &smokes);
        let links = link(&frame, &facts.kills);
        let scene = Scene {
            table,
            frame: &frame,
            round,
            number: index as u32 + 1,
            facts: &facts,
            links: &links,
            walls,
        };
        let previous = index.checked_sub(1).map(|index| &frame.rounds[index]);
        let (shown, deaths) = play(&scene, previous, &mut tallies);
        found.extend(moments::find(&scene, &shown));
        rounds.push(shown);
        kills.extend(deaths);
    }
    let mut order: Vec<usize> = (0..table.players.len())
        .filter(|player| tallies[*player].stats.rounds > 0)
        .collect();
    order.sort_by_key(|player| {
        let stats = &tallies[*player].stats;
        (frame.team[*player], std::cmp::Reverse(stats.damage))
    });
    let place = |player: u8| {
        let known = order.iter().position(|known| *known == usize::from(player));
        known.map(|index| index as u8)
    };
    kills.retain(|kill| place(kill.victim).is_some());
    for kill in &mut kills {
        kill.victim = place(kill.victim).unwrap_or_default();
        kill.killer = kill.killer.and_then(place);
        kill.assister = kill.assister.and_then(place);
    }
    for round in &mut rounds {
        for player in &mut round.players {
            player.player = place(player.player).unwrap_or_default();
        }
        round.players.sort_by_key(|player| player.player);
    }
    let moments: Vec<Moment> = found
        .into_iter()
        .filter_map(|moment: Moment| {
            Some(Moment {
                player: place(moment.player)?,
                other: moment.other.and_then(place),
                ..moment
            })
        })
        .collect();
    let mut tallies: Vec<Option<Tally>> = tallies.into_iter().map(Some).collect();
    let players = order.iter().map(|player| {
        let (id, name) = &table.players[*player];
        let (rank, rank_change) = rank(table, *player);
        let (stats, sides, weapons) = finish(tallies[*player].take().unwrap_or_default());
        MatchPlayer {
            steam_id: id.to_string(),
            name: name.clone(),
            team: frame.team[*player].unwrap_or_default(),
            rank,
            rank_change,
            stats,
            sides,
            weapons,
        }
    });
    let players = players.collect();
    let flights = trace::flights(table, &frame.rounds, &order);
    let grenades = trace::grenades(table, &frame, &flights, &Places::of(table));
    let first = frame.rounds.first().map_or(0, |round| round.live);
    let last = frame.rounds.last().map_or(0, |round| round.end);
    Analysis {
        report: MatchReport {
            version: VERSION,
            id: fingerprint(&table.map, &table.players, &kills),
            map: table.map.clone(),
            server: table.server.clone(),
            seconds: ((last - first) / SECOND) as u32,
            score: frame.rounds.last().map_or([0; 2], |round| round.score),
            players,
            rounds,
            kills,
            moments,
            places: table.areas.clone(),
            grenades,
        },
        order,
        flights,
        rounds: frame.rounds,
    }
}

#[cfg(test)]
mod tests {
    use parser::second_pass::game_events::{EventField, GameEvent};
    use parser::second_pass::variants::Variant;
    use skinwatch_matches::MomentKind;

    use super::*;
    use crate::table::{Cell, STEP};

    const LIVE: i32 = 100;
    const END: i32 = 2_000;

    fn event(name: &str, tick: i32, fields: &[(&str, Variant)]) -> GameEvent {
        let fields = fields.iter().map(|(name, data)| EventField {
            name: (*name).into(),
            data: Some(data.clone()),
        });
        GameEvent {
            name: name.into(),
            fields: fields.collect(),
            tick,
        }
    }

    fn id(player: usize) -> Variant {
        Variant::String((player + 1).to_string())
    }

    fn death(tick: i32, killer: usize, victim: usize) -> [GameEvent; 2] {
        let weapon = ("weapon", Variant::String("ak47".into()));
        let who = [
            ("attacker_steamid", id(killer)),
            ("user_steamid", id(victim)),
        ];
        let hurt = [
            who[0].clone(),
            who[1].clone(),
            weapon.clone(),
            ("dmg_health", Variant::I32(140)),
        ];
        [
            event("player_hurt", tick, &hurt),
            event(
                "player_death",
                tick,
                &[who[0].clone(), who[1].clone(), weapon],
            ),
        ]
    }

    fn table(deaths: &[(i32, usize, usize)], winner: i32) -> Table {
        let ticks: Vec<i32> = (0..=END + 400).step_by(STEP as usize).collect();
        let cells = (0..4).map(|player| {
            let died = deaths.iter().find(|death| death.2 == player);
            let died = died.map_or(i32::MAX, |death| death.0);
            let cell = |tick: &i32| {
                Some(Cell {
                    place: [100.0 * player as f32, 0.0, 0.0],
                    health: 100,
                    alive: *tick < died,
                    side: Some(if player < 2 {
                        MatchSide::T
                    } else {
                        MatchSide::Ct
                    }),
                    equipment: 4_000,
                    ..Cell::default()
                })
            };
            ticks.iter().map(cell).collect()
        });
        let mut events = vec![
            event("round_start", 10, &[]),
            event("round_freeze_end", LIVE, &[]),
        ];
        events.extend(
            deaths
                .iter()
                .flat_map(|(tick, by, of)| death(*tick, *by, *of)),
        );
        events.push(event(
            "round_end",
            END,
            &[
                ("winner", Variant::I32(winner)),
                ("reason", Variant::I32(9)),
            ],
        ));
        Table {
            map: "de_test".into(),
            server: None,
            events,
            players: (1..=4).map(|id| (id, format!("P{id}"))).collect(),
            cells: cells.collect(),
            ticks,
            areas: vec!["Mitte".into()],
            weapons: vec!["AK-47".into()],
            loads: Vec::new(),
            thrown: Vec::new(),
        }
    }

    fn player<'a>(report: &'a MatchReport, id: &str) -> &'a MatchPlayer {
        let found = report.players.iter().find(|player| player.steam_id == id);
        found.unwrap()
    }

    #[test]
    fn one_kill_can_avenge_two_mates() {
        let frame = Frame {
            rounds: Vec::new(),
            team: vec![Some(0), Some(0), Some(0), Some(1)],
        };
        let kills = [(100, 3, 0), (150, 3, 1), (200, 2, 3)].map(|(tick, killer, victim)| Kill {
            tick,
            killer: Some(killer),
            victim,
            assister: None,
            flash_assist: false,
            weapon: "ak47".into(),
            headshot: false,
            wallbang: false,
            smoke: false,
            blind: false,
            no_scope: false,
        });
        let links = link(&frame, &kills);
        assert_eq!(links.traded_by, [Some(2), Some(2), None]);
        assert_eq!(links.trades, [false, false, true]);
    }

    #[test]
    fn a_trade_a_clutch_and_the_damage_are_counted() {
        let table = table(&[(300, 2, 0), (400, 1, 2), (900, 1, 3)], 2);
        let report = analyze(&table, None).report;
        assert_eq!((report.score, report.rounds.len()), ([1, 0], 1));
        let hero = &player(&report, "2").stats;
        assert_eq!((hero.kills, hero.damage), (2, 200));
        assert_eq!((hero.trade_kills, hero.trade_chances), (1, 1));
        assert_eq!((hero.clutches, hero.clutches_won), (1, 1));
        assert_eq!(hero.multi_kills, [1, 0, 0, 0]);
        let first = &player(&report, "1").stats;
        assert_eq!((first.opening_deaths, first.traded_deaths), (1, 1));
        assert_eq!(first.kast, 100.0);
        let loser = &player(&report, "4").stats;
        assert_eq!((loser.kast, loser.clutches), (0.0, 1));
        let kinds: Vec<_> = report.moments.iter().map(|moment| moment.kind).collect();
        for kind in [
            MomentKind::OpeningKill,
            MomentKind::OpeningDeath,
            MomentKind::TradeKill,
            MomentKind::ClutchWon,
        ] {
            assert!(kinds.contains(&kind), "{kind:?} fehlt in {kinds:?}");
        }
    }

    #[test]
    fn impact_is_a_zero_sum_and_ends_with_the_winner() {
        let table = table(&[(300, 2, 0), (400, 1, 2), (900, 1, 3)], 2);
        let report = analyze(&table, None).report;
        let sum: f64 = report
            .players
            .iter()
            .map(|player| player.stats.impact)
            .sum();
        assert!(sum.abs() < 0.1, "{sum}");
        assert!(player(&report, "2").stats.impact > 0.0);
        assert_eq!(report.rounds[0].chances.last(), Some(&(END as u32, 1.0)));
    }

    #[test]
    fn the_same_match_keeps_its_id_and_a_round_against_nobody_does_not_count() {
        let deaths = [(300, 0, 2), (400, 0, 3)];
        let whole = table(&deaths, 2);
        let mut alone = table(&deaths, 2);
        for cells in &mut alone.cells[2..] {
            for cell in cells.iter_mut().flatten() {
                cell.alive = false;
            }
        }
        let [whole, again] = [&whole, &whole].map(|table| analyze(table, None).report);
        assert_eq!(whole.id, again.id);
        let alone = analyze(&alone, None).report;
        assert!(alone.players.is_empty());
        assert_eq!(alone.score, [1, 0]);
    }

    #[test]
    fn late_deaths_after_the_round_still_count_as_surviving() {
        let table = table(&[(300, 0, 2), (400, 0, 3), (END + 100, 1, 0)], 2);
        let report = analyze(&table, None).report;
        let first = report.rounds[0].players.iter();
        assert!(
            first
                .filter(|player| player.kills == 2)
                .all(|player| player.survived)
        );
    }

    #[test]
    fn the_replay_can_be_unpacked_and_holds_every_player() {
        use std::io::Read;
        let mut table = table(&[(300, 2, 0), (400, 1, 2), (900, 1, 3)], 2);
        table.loads = vec![vec![7, 42], vec![9]];
        for cell in table.cells[0].iter_mut().flatten() {
            cell.ammo = 17;
            cell.reserve = 90;
            cell.zoom = 2;
            cell.helmet = true;
            cell.airborne = true;
            cell.duck = 1.0;
            cell.load = 1;
        }
        let analysis = analyze(&table, None);
        let packed = crate::replay::write(&table, &analysis).unwrap();
        let mut plain = Vec::new();
        flate2::read::GzDecoder::new(&packed[..])
            .read_to_end(&mut plain)
            .unwrap();
        assert_eq!(&plain[..4], b"SKR1");
        let length = u32::from_le_bytes(plain[4..8].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&plain[8..8 + length]).unwrap();
        let frames = header["rounds"][0]["frames"].as_u64().unwrap() as usize;
        let extra = 8 + length + frames * 4 * 16;
        assert_eq!(plain.len(), extra + frames * 4 * 5);
        assert_eq!(
            header["extras"],
            serde_json::json!(["ammo", "reserve", "stance", "load"])
        );
        assert_eq!(header["loads"], serde_json::json!([[7, 42], [9]]));
        let place = |player: usize| analysis.order.iter().position(|known| *known == player);
        let (own, other) = (place(0).unwrap(), place(2).unwrap());
        assert_eq!(
            header["hurts"][0],
            serde_json::json!([300, other, own, 140, false])
        );
        let own = &plain[extra + own * frames * 5..][..frames * 5];
        assert_eq!([own[0], own[frames], own[2 * frames]], [17, 90, 0xfe]);
        assert_eq!([own[3 * frames], own[4 * frames]], [1, 0]);
    }
}
