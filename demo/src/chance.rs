use skinwatch_matches::MatchSide;

const ALIVE: f64 = 9.3;
const PLANTED: f64 = 1.1;
const MONEY: f64 = 3.0;
const LAST_DEFUSE: f64 = 0.15;

#[derive(Debug, Clone, Copy)]
pub struct Situation {
    pub t: usize,
    pub ct: usize,
    pub planted: bool,
    pub money: f64,
}

impl Situation {
    pub fn t_wins(self) -> f64 {
        let (t, ct) = (self.t as f64, self.ct as f64);
        match (self.t, self.ct) {
            (0, 0) => return if self.planted { 1.0 } else { 0.0 },
            (_, 0) => return 1.0,
            (0, _) if self.planted => return LAST_DEFUSE,
            (0, _) => return 0.0,
            _ => {}
        }
        let bomb = if self.planted { PLANTED } else { 0.0 };
        let score = ALIVE * (t - ct) / (t + ct + 2.0) + bomb + MONEY * self.money;
        1.0 / (1.0 + (-score).exp())
    }

    pub fn wins(self, side: MatchSide) -> f64 {
        match side {
            MatchSide::T => self.t_wins(),
            MatchSide::Ct => 1.0 - self.t_wins(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn more_players_money_and_the_bomb_help() {
        let even = Situation {
            t: 5,
            ct: 5,
            planted: false,
            money: 0.0,
        };
        assert_eq!(even.t_wins(), 0.5);
        assert!(Situation { ct: 4, ..even }.t_wins() > 0.65);
        assert!(
            Situation {
                planted: true,
                ..even
            }
            .t_wins()
                > 0.7
        );
        assert!(
            Situation {
                money: -0.6,
                ..even
            }
            .t_wins()
                < 0.2
        );
        assert_eq!(Situation { ct: 0, ..even }.t_wins(), 1.0);
        assert_eq!(Situation { t: 0, ..even }.wins(MatchSide::Ct), 1.0);
    }
}
