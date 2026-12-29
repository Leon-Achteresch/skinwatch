use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::pros::pros;
use crate::training::values;
use crate::{GrenadeKind, MatchGrenade, MatchReport, MatchSide, RoundEnd, TICKS_PER_SECOND};

const SAME_SPOT: f32 = 48.0;
const SAME_TARGET: f32 = 130.0;
const SAME_TURN: f32 = 6.0;
const MOST_THROWS: usize = 3_000;
const MOST_LINEUPS: usize = 60;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Lineup {
    pub kind: GrenadeKind,
    pub side: MatchSide,
    pub from: [f32; 3],
    pub yaw: f32,
    pub pitch: f32,
    pub jumps: bool,
    pub runs: bool,
    pub to: [f32; 3],
    pub from_place: String,
    pub to_place: String,
    pub thrown: u32,
    pub players: u32,
    pub matches: u32,
    pub second: f64,
    pub won: f64,
    pub enemies: f64,
    pub damage: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProMeasure {
    pub id: String,
    pub low: f64,
    pub middle: f64,
    pub high: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PlaceUse {
    pub place: String,
    pub side: MatchSide,
    pub time: f64,
    pub kills: u32,
    pub deaths: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MapFacts {
    pub map: String,
    pub matches: u32,
    pub rounds: u32,
    pub ct_rounds: f64,
    pub planted: f64,
    pub won_after_plant: f64,
    pub won_after_first_kill: f64,
    pub first_kill_second: f64,
    pub site_a: f64,
    pub grenades_per_round: f64,
    pub places: Vec<PlaceUse>,
    pub lineups: Vec<Lineup>,
}

struct Throw<'a> {
    of: usize,
    report: &'a MatchReport,
    grenade: &'a MatchGrenade,
}

impl Throw<'_> {
    fn side(&self) -> Option<MatchSide> {
        side_of(self.report, self.grenade.round, self.grenade.player)
    }

    fn is_like(&self, other: &Self) -> bool {
        let (one, two) = (self.grenade, other.grenade);
        let turned = (one.yaw - two.yaw + 540.0).rem_euclid(360.0) - 180.0;
        one.kind == two.kind
            && one.jumps == two.jumps
            && self.side() == other.side()
            && away(one.from, two.from) < SAME_SPOT
            && away(one.to, two.to) < SAME_TARGET
            && turned.abs() < SAME_TURN
            && (one.pitch - two.pitch).abs() < SAME_TURN
    }
}

fn away(one: [f32; 3], two: [f32; 3]) -> f32 {
    let squares = one.iter().zip(two).map(|(a, b)| (a - b) * (a - b));
    squares.sum::<f32>().sqrt()
}

pub fn side_of(report: &MatchReport, round: u32, player: u8) -> Option<MatchSide> {
    let round = report.rounds.get((round as usize).checked_sub(1)?)?;
    let team = report.players.get(usize::from(player))?.team;
    round.sides.get(usize::from(team)).copied()
}

pub fn place_at(report: &MatchReport, round: u32, player: u8, tick: u32) -> Option<&str> {
    let round = report.rounds.get((round as usize).checked_sub(1)?)?;
    let known = round.players.iter().find(|known| known.player == player)?;
    let step = known.path.iter().rev().find(|(from, _)| *from <= tick)?;
    report.places.get(usize::from(step.1)).map(String::as_str)
}

fn share(part: usize, whole: usize) -> f64 {
    if whole == 0 {
        return 0.0;
    }
    short(100.0 * part as f64 / whole as f64)
}

fn short(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

fn quantile(sorted: &[f64], at: f64) -> f64 {
    let last = sorted.len().saturating_sub(1);
    let index = (last as f64 * at).round() as usize;
    sorted
        .get(index)
        .copied()
        .map_or(0.0, |value| (value * 100.0).round() / 100.0)
}

pub fn benchmark(reports: &[MatchReport]) -> Vec<ProMeasure> {
    let mut all: Vec<(&str, Vec<(f64, f64)>)> = Vec::new();
    for player in reports.iter().flat_map(|report| &report.players) {
        for (id, value) in values(&player.stats) {
            match all.iter_mut().find(|(known, _)| *known == id) {
                Some((_, known)) => known.push(value),
                None => all.push((id, vec![value])),
            }
        }
    }
    let measures = all.into_iter().map(|(id, mut values)| {
        let weight: f64 = values.iter().map(|(_, weight)| weight).sum();
        let sum: f64 = values.iter().map(|(value, weight)| value * weight).sum();
        let middle = (100.0 * sum / weight).round() / 100.0;
        values.sort_by(|one, two| one.0.total_cmp(&two.0));
        let values: Vec<_> = values.into_iter().map(|(value, _)| value).collect();
        ProMeasure {
            id: id.into(),
            low: quantile(&values, 0.25).min(middle),
            middle,
            high: quantile(&values, 0.75).max(middle),
        }
    });
    measures.collect()
}

pub fn lineups(
    reports: &[&MatchReport],
    fewest_players: u32,
    most_throws: usize,
    wanted: impl Fn(&MatchReport, u8) -> bool,
) -> Vec<Lineup> {
    let throws: Vec<Throw> = reports
        .iter()
        .enumerate()
        .flat_map(|(of, report)| {
            let own = report.grenades.iter();
            own.map(move |grenade| Throw {
                of,
                report,
                grenade,
            })
        })
        .filter(|throw| {
            throw.grenade.kind != GrenadeKind::Decoy && wanted(throw.report, throw.grenade.player)
        })
        .take(most_throws)
        .collect();
    let throws = &throws;
    let like = |center: usize| {
        let all = throws.iter().enumerate();
        all.filter(move |(_, other)| throws[center].is_like(other))
            .map(|(index, _)| index)
    };
    let mut near: Vec<usize> = (0..throws.len()).map(|index| like(index).count()).collect();
    let mut found = Vec::new();
    while let Some(center) = (0..near.len()).max_by_key(|index| (near[*index], usize::MAX - index))
    {
        if near[center] < 2 {
            break;
        }
        let members: Vec<usize> = like(center).filter(|index| near[*index] > 0).collect();
        for member in &members {
            near[*member] = 0;
        }
        for member in &members {
            for other in like(*member) {
                near[other] = near[other].saturating_sub(1);
            }
        }
        let group: Vec<&Throw> = members.iter().map(|index| &throws[*index]).collect();
        found.extend(lineup(&throws[center], &group, fewest_players));
    }
    found.sort_by_key(|lineup| std::cmp::Reverse((lineup.matches, lineup.players, lineup.thrown)));
    found.truncate(MOST_LINEUPS);
    found
}

fn lineup(center: &Throw, group: &[&Throw], fewest_players: u32) -> Option<Lineup> {
    let distinct = |of: &dyn Fn(&Throw) -> String| {
        let mut all: Vec<_> = group.iter().map(|throw| of(throw)).collect();
        all.sort_unstable();
        all.dedup();
        all.len() as u32
    };
    let players = distinct(&|throw| {
        let player = throw.report.players.get(usize::from(throw.grenade.player));
        player.map_or_else(String::new, |player| player.steam_id.clone())
    });
    if players < fewest_players {
        return None;
    }
    let side = center.side()?;
    let mut seconds: Vec<f64> = group
        .iter()
        .filter_map(|throw| {
            let round = throw.report.rounds.get(throw.grenade.round as usize - 1)?;
            Some(
                f64::from(throw.grenade.tick.saturating_sub(round.live))
                    / f64::from(TICKS_PER_SECOND),
            )
        })
        .collect();
    seconds.sort_by(f64::total_cmp);
    let won = group.iter().filter(|throw| {
        let round = throw.report.rounds.get(throw.grenade.round as usize - 1);
        round.is_some_and(|round| round.winner == side)
    });
    let count = group.len() as f64;
    let sum = |of: fn(&MatchGrenade) -> u32| {
        short(
            group
                .iter()
                .map(|throw| f64::from(of(throw.grenade)))
                .sum::<f64>()
                / count,
        )
    };
    let grenade = center.grenade;
    let named = |place: u16| {
        let known = center.report.places.get(usize::from(place));
        known.cloned().unwrap_or_default()
    };
    Some(Lineup {
        kind: grenade.kind,
        side,
        from: grenade.from.map(|axis| axis.round()),
        yaw: short(grenade.yaw.into()) as f32,
        pitch: short(grenade.pitch.into()) as f32,
        jumps: grenade.jumps,
        runs: group.iter().filter(|throw| throw.grenade.runs).count() * 2 > group.len(),
        to: grenade.to.map(|axis| axis.round()),
        from_place: named(grenade.from_place),
        to_place: named(grenade.to_place),
        thrown: group.len() as u32,
        players,
        matches: distinct(&|throw| throw.of.to_string()),
        second: quantile(&seconds, 0.5).round(),
        won: share(won.count(), group.len()),
        enemies: sum(|grenade| grenade.enemies),
        damage: sum(|grenade| grenade.damage),
    })
}

pub fn place_use(
    reports: &[&MatchReport],
    wanted: impl Fn(&MatchReport, u8) -> bool,
) -> Vec<PlaceUse> {
    let mut all: Vec<PlaceUse> = Vec::new();
    let mut add = |place: &str, side: MatchSide, ticks: u32, kills: u32, deaths: u32| {
        let known = all
            .iter()
            .position(|known| known.side == side && known.place == place);
        let index = known.unwrap_or_else(|| {
            all.push(PlaceUse {
                place: place.into(),
                side,
                time: 0.0,
                kills: 0,
                deaths: 0,
            });
            all.len() - 1
        });
        all[index].time += f64::from(ticks);
        all[index].kills += kills;
        all[index].deaths += deaths;
    };
    for report in reports {
        for round in &report.rounds {
            for player in round
                .players
                .iter()
                .filter(|own| wanted(report, own.player))
            {
                let Some(side) = side_of(report, round.number, player.player) else {
                    continue;
                };
                let mut dies = report.kills.iter();
                let dies =
                    dies.find(|kill| kill.round == round.number && kill.victim == player.player);
                let end = dies.map_or(round.end, |kill| kill.tick);
                let ends = player
                    .path
                    .iter()
                    .skip(1)
                    .map(|(tick, _)| *tick)
                    .chain([end]);
                for ((from, place), until) in player.path.iter().zip(ends) {
                    if let Some(place) = report.places.get(usize::from(*place)) {
                        add(place, side, until.saturating_sub(*from), 0, 0);
                    }
                }
            }
        }
        for kill in &report.kills {
            let mut count = |player: u8, kills, deaths| {
                let place = place_at(report, kill.round, player, kill.tick);
                let known = side_of(report, kill.round, player).zip(place);
                if let Some((side, place)) = known.filter(|_| wanted(report, player)) {
                    add(place, side, 0, kills, deaths);
                }
            };
            if let Some(killer) = kill.killer {
                count(killer, 1, 0);
            }
            count(kill.victim, 0, 1);
        }
    }
    for side in [MatchSide::T, MatchSide::Ct] {
        let whole: f64 = all
            .iter()
            .filter(|known| known.side == side)
            .map(|known| known.time)
            .sum();
        for known in all.iter_mut().filter(|known| known.side == side) {
            known.time = short(100.0 * known.time / whole.max(1.0));
        }
    }
    all.sort_by(|one, two| two.time.total_cmp(&one.time));
    all
}

pub fn map_facts(map: &str, reports: &[&MatchReport]) -> MapFacts {
    let rounds: Vec<_> = reports.iter().flat_map(|report| &report.rounds).collect();
    let planted: Vec<_> = rounds
        .iter()
        .filter(|round| round.planted.is_some())
        .collect();
    let mut first_kills = Vec::new();
    let mut first_won = 0;
    for report in reports {
        for kill in report.kills.iter().filter(|kill| kill.opening) {
            let round = report.rounds.get(kill.round as usize - 1);
            let side = kill
                .killer
                .and_then(|killer| side_of(report, kill.round, killer));
            if let Some((round, side)) = round.zip(side) {
                first_won += usize::from(round.winner == side);
                let ticks = kill.tick.saturating_sub(round.live);
                first_kills.push(f64::from(ticks) / f64::from(TICKS_PER_SECOND));
            }
        }
    }
    first_kills.sort_by(f64::total_cmp);
    let on_a = planted
        .iter()
        .filter(|round| round.site.as_deref() == Some("A"));
    let grenades: usize = reports.iter().map(|report| report.grenades.len()).sum();
    MapFacts {
        map: map.into(),
        matches: reports.len() as u32,
        rounds: rounds.len() as u32,
        ct_rounds: share(
            rounds
                .iter()
                .filter(|round| round.winner == MatchSide::Ct)
                .count(),
            rounds.len(),
        ),
        planted: share(planted.len(), rounds.len()),
        won_after_plant: share(
            planted
                .iter()
                .filter(|round| round.winner == MatchSide::T && round.reason != RoundEnd::Defused)
                .count(),
            planted.len(),
        ),
        won_after_first_kill: share(first_won, first_kills.len()),
        first_kill_second: quantile(&first_kills, 0.5).round(),
        site_a: share(on_a.count(), planted.len()),
        grenades_per_round: short(grenades as f64 / rounds.len().max(1) as f64),
        places: place_use(reports, |_, _| true),
        lineups: lineups(reports, 2, usize::MAX, |_, _| true),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MapStudy {
    pub map: String,
    pub matches: u32,
    pub rounds: u32,
    pub places: Vec<PlaceUse>,
    pub lineups: Vec<Lineup>,
    pub pro: Option<MapFacts>,
    pub known: Vec<u32>,
}

fn knows(lineup: &Lineup, grenade: &MatchGrenade) -> bool {
    lineup.kind == grenade.kind
        && away(lineup.from, grenade.from) < 2.0 * SAME_SPOT
        && away(lineup.to, grenade.to) < SAME_TARGET
}

pub fn study(map: &str, own: &[(&MatchReport, u8)]) -> MapStudy {
    let reports: Vec<_> = own.iter().map(|(report, _)| *report).collect();
    let is_mine = |report: &MatchReport, player: u8| {
        let known = own.iter().find(|(known, _)| known.id == report.id);
        known.is_some_and(|(_, me)| *me == player)
    };
    let pro = pros().map(map).cloned();
    let mine: Vec<&MatchGrenade> = own
        .iter()
        .flat_map(|(report, me)| {
            report
                .grenades
                .iter()
                .filter(|grenade| grenade.player == *me)
        })
        .collect();
    let lineups_of_pros = pro.iter().flat_map(|pro| &pro.lineups).enumerate();
    let known = lineups_of_pros
        .filter(|(_, lineup)| mine.iter().any(|grenade| knows(lineup, grenade)))
        .map(|(index, _)| index as u32);
    MapStudy {
        map: map.into(),
        matches: own.len() as u32,
        rounds: reports
            .iter()
            .map(|report| report.rounds.len() as u32)
            .sum(),
        places: place_use(&reports, is_mine),
        lineups: lineups(&reports, 1, MOST_THROWS, is_mine),
        known: known.collect(),
        pro,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn many_equal_throws_become_one_lineup_quickly() {
        let mut report: MatchReport =
            serde_json::from_str(include_str!("../tests/sample.json")).unwrap();
        let throw = report.grenades[0].clone();
        report.grenades = vec![throw; 6_000];
        let mut other = report.grenades[0].clone();
        other.to[0] += 2_000.0;
        report.grenades.splice(..2, [other.clone(), other]);
        let found = lineups(&[&report], 1, MOST_THROWS, |_, _| true);
        let thrown: Vec<_> = found.iter().map(|lineup| lineup.thrown).collect();
        assert_eq!(thrown, [MOST_THROWS as u32 - 2, 2]);
    }
}
