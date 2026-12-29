use crate::MatchReport;

const MOST_PLAYERS: usize = 24;
const MOST_ROUNDS: usize = 100;
const MOST_EVENTS: usize = 6_000;
const MOST_PLACES: usize = 300;
const LONGEST: usize = 128;

impl MatchReport {
    pub fn is_sound(&self) -> bool {
        let players = self.players.len();
        let rounds = self.rounds.len();
        let is_player = |player: u8| usize::from(player) < players;
        let is_round = |round: u32| (1..=rounds).contains(&(round as usize));
        let is_place = |place: u16| usize::from(place) < self.places.len();
        let is_short = |text: &str| text.len() <= LONGEST;
        let fits = (1..=MOST_PLAYERS).contains(&players)
            && (1..=MOST_ROUNDS).contains(&rounds)
            && self.places.len() <= MOST_PLACES
            && self.kills.len() <= MOST_EVENTS
            && self.moments.len() <= MOST_EVENTS
            && self.grenades.len() <= MOST_EVENTS
            && !self.map.is_empty()
            && is_short(&self.map)
            && self
                .map
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_');
        fits && self.server.as_deref().is_none_or(is_short)
            && self.places.iter().all(|place| is_short(place))
            && self.players.iter().all(|player| {
                player.team < 2
                    && is_short(&player.name)
                    && player.weapons.len() <= LONGEST
                    && player.weapons.iter().all(|weapon| is_short(&weapon.name))
                    && player.steam_id.len() <= 20
                    && player.steam_id.bytes().all(|byte| byte.is_ascii_digit())
            })
            && self.rounds.iter().enumerate().all(|(index, round)| {
                round.number as usize == index + 1
                    && round.live <= round.end
                    && round.sides[0] != round.sides[1]
                    && round.players.len() <= MOST_PLAYERS
                    && round.chances.len() <= MOST_EVENTS
                    && round.site.as_deref().is_none_or(is_short)
                    && round.players.iter().all(|player| {
                        is_player(player.player)
                            && player.path.len() <= MOST_EVENTS
                            && player.path.iter().all(|(_, place)| is_place(*place))
                    })
            })
            && self.kills.iter().all(|kill| {
                is_round(kill.round)
                    && is_player(kill.victim)
                    && kill.killer.is_none_or(is_player)
                    && kill.assister.is_none_or(is_player)
                    && is_short(&kill.weapon)
                    && is_short(&kill.place)
            })
            && self.moments.iter().all(|moment| {
                is_round(moment.round)
                    && is_player(moment.player)
                    && moment.other.is_none_or(is_player)
                    && is_short(&moment.place)
            })
            && self.grenades.iter().all(|grenade| {
                is_round(grenade.round)
                    && is_player(grenade.player)
                    && is_place(grenade.from_place)
                    && is_place(grenade.to_place)
            })
    }
}
