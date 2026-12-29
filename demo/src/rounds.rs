use parser::second_pass::game_events::GameEvent;
use parser::second_pass::variants::Variant;
use skinwatch_matches::{MatchSide, RoundEnd};

use crate::table::{Table, field, number, text};

pub const MOST_PLAYERS: usize = 32;
const AFTER_END: i32 = 5 * 64;

#[derive(Debug, Clone)]
pub struct Round {
    pub start: i32,
    pub live: i32,
    pub end: i32,
    pub until: i32,
    pub winner: MatchSide,
    pub reason: RoundEnd,
    pub sides: [MatchSide; 2],
    pub score: [u32; 2],
}

pub struct Frame {
    pub rounds: Vec<Round>,
    pub team: Vec<Option<u8>>,
}

impl Round {
    pub fn side(&self, team: u8) -> MatchSide {
        self.sides[usize::from(team)]
    }
}

fn result(event: &GameEvent) -> Option<(MatchSide, RoundEnd)> {
    let winner = match (field(event, "winner"), number(event, "winner") as u32) {
        (Some(Variant::String(side)), _) if side == "T" => MatchSide::T,
        (Some(Variant::String(side)), _) if side == "CT" => MatchSide::Ct,
        (_, 2) => MatchSide::T,
        (_, 3) => MatchSide::Ct,
        _ => return None,
    };
    let code = number(event, "reason") as u32;
    let reason = match (text(event, "reason"), code) {
        ("bomb_exploded" | "target_bombed", _) | (_, 1) => RoundEnd::Exploded,
        ("bomb_defused", _) | (_, 7) => RoundEnd::Defused,
        ("ct_killed" | "t_killed", _) | (_, 8 | 9) => RoundEnd::Kills,
        ("time_ran_out" | "target_saved", _) | (_, 12) => RoundEnd::Time,
        _ => RoundEnd::Other,
    };
    Some((winner, reason))
}

fn side_at(table: &Table, player: usize, live: i32, end: i32) -> Option<MatchSide> {
    let (first, last) = (table.index(live), table.index(end));
    let cells = table.cells[player].get(first..=last)?;
    cells
        .iter()
        .flatten()
        .find(|cell| cell.alive)
        .and_then(|cell| cell.side)
}

pub fn find(table: &Table) -> Frame {
    let ticks = |name: &'static str| {
        let named = table.events.iter().filter(move |event| event.name == name);
        named.map(|event| event.tick)
    };
    let starts: Vec<i32> = ticks("round_start").collect();
    let begun = ticks("round_announce_match_start")
        .next_back()
        .or_else(|| ticks("begin_new_match").next_back());
    let first = begun.map_or(0, |tick| {
        starts
            .partition_point(|start| *start <= tick)
            .saturating_sub(1)
    });
    let mut team: Vec<Option<u8>> = vec![None; table.players.len()];
    let mut rounds: Vec<Round> = Vec::new();
    let mut score = [0, 0];
    for (index, start) in starts.iter().enumerate().skip(first) {
        let next = starts.get(index + 1).copied().unwrap_or(i32::MAX);
        let ended = table.events.iter().find_map(|event| {
            let fits = event.name == "round_end" && event.tick > *start && event.tick < next;
            fits.then(|| Some((event.tick, result(event)?)))?
        });
        let Some((end, (winner, reason))) = ended else {
            continue;
        };
        let live = ticks("round_freeze_end")
            .find(|tick| (*start..end).contains(tick))
            .unwrap_or(*start);
        let sides: Vec<_> = (0..table.players.len().min(MOST_PLAYERS))
            .map(|player| side_at(table, player, live, end))
            .collect();
        if rounds.is_empty() && !sides.contains(&Some(MatchSide::T)) {
            continue;
        }
        let first_team = if rounds.is_empty() {
            MatchSide::T
        } else {
            let votes = sides.iter().zip(&team).filter_map(|(side, team)| {
                let side = (*side)?;
                Some(if (*team)? == 0 { side } else { side.other() })
            });
            let balance: i32 = votes
                .map(|side| if side == MatchSide::T { 1 } else { -1 })
                .sum();
            match balance {
                0 => rounds
                    .last()
                    .map_or(MatchSide::T, |round: &Round| round.sides[0]),
                balance if balance > 0 => MatchSide::T,
                _ => MatchSide::Ct,
            }
        };
        for (known, side) in team.iter_mut().zip(&sides) {
            if let (None, Some(side)) = (&known, side) {
                *known = Some(u8::from(*side != first_team));
            }
        }
        score[usize::from(winner != first_team)] += 1;
        let last = table.ticks.last().copied().unwrap_or(end);
        rounds.push(Round {
            start: *start,
            live,
            end,
            until: (end + AFTER_END).min(next - 1).min(last).max(end),
            winner,
            reason,
            sides: [first_team, first_team.other()],
            score,
        });
    }
    Frame { rounds, team }
}
