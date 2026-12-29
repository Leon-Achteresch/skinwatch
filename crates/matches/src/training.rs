use crate::pros::pros;
use crate::{
    Area, AreaScore, Category, Example, Focus, Measure, Moment, MomentKind, PlayerStats, Training,
};

const MOST_FOCUS: usize = 3;
const MOST_EXAMPLES: usize = 6;
const GOOD_ENOUGH: f64 = 60.0;
const MIDDLE: f64 = 50.0;
const GREAT: f64 = 90.0;

type Value = fn(&PlayerStats) -> Option<(f64, f64)>;

struct Metric {
    id: &'static str,
    category: Category,
    label: &'static str,
    unit: &'static str,
    usual: f64,
    great: f64,
    explained: &'static str,
    why: &'static str,
    drills: &'static [&'static str],
    moments: &'static [MomentKind],
    value: Value,
}

pub struct Played<'a> {
    pub id: &'a str,
    pub stats: &'a PlayerStats,
    pub moments: Vec<&'a Moment>,
}

const CATEGORIES: [(Category, &str); 5] = [
    (Category::Aim, "Zielen"),
    (Category::Positioning, "Stellungsspiel"),
    (Category::Utility, "Granaten"),
    (Category::Opening, "Erster Zweikampf"),
    (Category::Clutch, "Allein gegen mehrere"),
];

fn weighted(value: Option<f64>, weight: u32) -> Option<(f64, f64)> {
    value.map(|value| (value, f64::from(weight.max(1))))
}

fn share(part: u32, whole: u32, percent: f64) -> Option<(f64, f64)> {
    (whole > 0).then(|| {
        let whole = f64::from(whole);
        (percent * f64::from(part) / whole, whole)
    })
}

const METRICS: &[Metric] = &[
    Metric {
        id: "crosshair",
        category: Category::Aim,
        label: "Fadenkreuz-Abstand",
        unit: "°",
        usual: 6.0,
        great: 4.0,
        explained: "So weit musst du die Maus vom ersten Blick auf den Gegner bis zum ersten Treffer drehen.",
        why: "Je näher das Fadenkreuz schon am Gegner ist, desto schneller triffst du.",
        drills: &[
            "10 Minuten Prefire-Karte: Fadenkreuz immer auf Kopfhöhe an der nächsten Ecke",
            "Eine leere Karte ablaufen und an jeder Ecke anhalten: Wäre dort der Kopf?",
        ],
        moments: &[MomentKind::HighCrosshair],
        value: |stats| weighted(stats.crosshair_degrees, stats.kills),
    },
    Metric {
        id: "timeToDamage",
        category: Category::Aim,
        label: "Zeit bis zum Treffer",
        unit: "ms",
        usual: 500.0,
        great: 330.0,
        explained: "Zeit vom ersten Blick auf den Gegner bis zu deinem ersten Treffer.",
        why: "Wer zuerst trifft, gewinnt die meisten Zweikämpfe.",
        drills: &[
            "15 Minuten Deathmatch nur mit einem Gewehr, jeder Kontakt zählt, nicht der Punktestand",
            "Aim-Karte mit kurz auftauchenden Zielen, 3 Runden zu 5 Minuten",
        ],
        moments: &[MomentKind::SlowReaction],
        value: |stats| weighted(stats.time_to_damage_ms, stats.kills),
    },
    Metric {
        id: "counterStrafing",
        category: Category::Aim,
        label: "Stehend geschossen",
        unit: "%",
        usual: 75.0,
        great: 90.0,
        explained: "Anteil deiner Gewehrschüsse mit Gegner im Blick, bei denen du fast stillstandst.",
        why: "Im Laufen sind Gewehre ungenau, auch wenn das Fadenkreuz richtig sitzt.",
        drills: &[
            "5 Minuten an einer Wand: links laufen, Gegentaste, 1 Schuss, dann rechts",
            "10 Minuten Bots: zwischen zwei Schüssen immer einen Schritt zur Seite",
        ],
        moments: &[MomentKind::MovingShots],
        value: |stats| weighted(stats.counter_strafing, stats.shots),
    },
    Metric {
        id: "sprayAccuracy",
        category: Category::Aim,
        label: "Trefferquote im Dauerfeuer",
        unit: "%",
        usual: 27.0,
        great: 40.0,
        explained: "Treffer pro Schuss in Salven ab 3 Schuss mit einem Gewehr.",
        why: "Sauberes Gegenziehen entscheidet Kämpfe auf mittlere Entfernung.",
        drills: &[
            "Rückstoß-Karte: je 10 Magazine AK-47 und M4 auf mittlere Entfernung",
            "Nach 6 bis 8 Kugeln bewusst absetzen und neu ansetzen",
        ],
        moments: &[],
        value: |stats| weighted(stats.spray_accuracy, stats.shots),
    },
    Metric {
        id: "accuracySpotted",
        category: Category::Aim,
        label: "Treffer mit Gegner im Blick",
        unit: "%",
        usual: 26.0,
        great: 37.0,
        explained: "Treffer pro Schuss, solange du einen Gegner siehst.",
        why: "Viele Schüsse daneben kosten Zeit und verraten dich.",
        drills: &[
            "Deathmatch nur mit einzelnen Schüssen, 10 Minuten",
            "Aim-Karte mit seitlich laufenden Bots, 10 Minuten",
        ],
        moments: &[],
        value: |stats| weighted(stats.accuracy_spotted, stats.shots),
    },
    Metric {
        id: "headAccuracy",
        category: Category::Aim,
        label: "Kopftreffer",
        unit: "%",
        usual: 20.0,
        great: 28.0,
        explained: "Anteil deiner Treffer, die den Kopf treffen, ohne Scharfschützengewehre.",
        why: "Ein Kopftreffer mit der AK-47 beendet den Kampf sofort.",
        drills: &[
            "Deathmatch nur mit Kopftreffern, 15 Minuten",
            "Pistolen-Deathmatch mit USP-S oder Glock-18, 10 Minuten",
        ],
        moments: &[MomentKind::HighCrosshair],
        value: |stats| weighted(stats.head_accuracy, stats.hits),
    },
    Metric {
        id: "tradedDeaths",
        category: Category::Positioning,
        label: "Tode, die gerächt wurden",
        unit: "%",
        usual: 17.0,
        great: 30.0,
        explained: "Anteil deiner Tode, nach denen ein Mitspieler den Gegner innerhalb von 5 Sekunden erwischt hat.",
        why: "Ein gerächter Tod hält die Runde ausgeglichen.",
        drills: &[
            "Nächstes Match: vor jedem Vorstoß prüfen, ob ein Mitspieler dich sieht",
            "Mit einem Mitspieler absprechen, wer zuerst geht und wer folgt",
        ],
        moments: &[MomentKind::UntradedAlone],
        value: |stats| share(stats.traded_deaths, stats.deaths, 100.0),
    },
    Metric {
        id: "tradeKills",
        category: Category::Positioning,
        label: "Mitspieler gerächt",
        unit: "%",
        usual: 18.0,
        great: 32.0,
        explained: "Wie oft du den Gegner erwischst, wenn ein Mitspieler in deiner Nähe stirbt.",
        why: "Wer folgt und rächt, gewinnt Runden auch nach einem Fehler im Team.",
        drills: &[
            "Bleib beim Angriff etwa eine Sekunde hinter dem Ersten",
            "Waffe in der Hand halten, wenn ein Mitspieler um die Ecke geht",
        ],
        moments: &[MomentKind::MissedTrade],
        value: |stats| share(stats.trade_kills, stats.trade_chances, 100.0),
    },
    Metric {
        id: "kast",
        category: Category::Positioning,
        label: "Runden mit Beitrag",
        unit: "%",
        usual: 68.0,
        great: 80.0,
        explained: "Runden mit Kill, Assist, Überleben oder gerächtem Tod.",
        why: "Runden ohne jeden Beitrag sind für dein Team wie eine Unterzahl.",
        drills: &[
            "Nach jeder Runde ohne Beitrag ein Satz: Was wollte ich dort?",
            "Auf der CT-Seite nach dem ersten Kontakt die Stellung wechseln",
        ],
        moments: &[MomentKind::Overpeek, MomentKind::LostAdvantage],
        value: |stats| weighted(Some(stats.kast), stats.rounds),
    },
    Metric {
        id: "enemiesFlashed",
        category: Category::Utility,
        label: "Gegner pro Blendgranate",
        unit: "",
        usual: 0.45,
        great: 0.85,
        explained: "Wie viele Gegner du mit einer Blendgranate länger als 1,1 Sekunden blendest.",
        why: "Ein blinder Gegner ist der einfachste Kill im Spiel.",
        drills: &[
            "Pro Karte 3 Blendgranaten lernen, die erst hinter der Ecke aufgehen",
            "10 Minuten allein auf der Karte: dieselbe Blendgranate 20-mal werfen",
        ],
        moments: &[MomentKind::TeamFlash],
        value: |stats| share(stats.enemies_flashed, stats.flashes, 1.0),
    },
    Metric {
        id: "heDamage",
        category: Category::Utility,
        label: "Schaden pro Splittergranate",
        unit: "",
        usual: 7.0,
        great: 14.0,
        explained: "Schaden an Gegnern pro geworfener Splittergranate.",
        why: "Angeschlagene Gegner sterben mit einer Kugel weniger.",
        drills: &["Zwei feste Würfe pro Karte auf Stellen, an denen zu Rundenbeginn Gegner stehen"],
        moments: &[],
        value: |stats| share(stats.he_damage, stats.he_grenades, 1.0),
    },
    Metric {
        id: "utilityLost",
        category: Category::Utility,
        label: "Ungenutzt beim Tod",
        unit: "$",
        usual: 200.0,
        great: 60.0,
        explained: "Durchschnittlicher Wert der Granaten, die du beim Sterben noch hattest.",
        why: "Nicht geworfene Granaten sind verlorenes Geld.",
        drills: &[
            "Regel fürs nächste Match: vor dem ersten Zweikampf mindestens eine Granate werfen",
            "Beim Kauf festlegen, wofür jede Granate ist",
        ],
        moments: &[MomentKind::UnusedUtility],
        value: |stats| weighted(Some(stats.utility_lost), stats.deaths),
    },
    Metric {
        id: "grenadesPerRound",
        category: Category::Utility,
        label: "Granaten pro Runde",
        unit: "",
        usual: 1.5,
        great: 2.4,
        explained: "Geworfene Blend-, Rauch-, Splitter- und Brandgranaten pro Runde.",
        why: "Granaten nehmen Gegnern Sicht und Platz, bevor du kämpfen musst.",
        drills: &["Eine Rauchgranate pro Angriffsziel auf deiner meistgespielten Karte lernen"],
        moments: &[MomentKind::UnusedUtility],
        value: |stats| {
            let thrown = stats.flashes + stats.he_grenades + stats.fires + stats.smokes;
            share(thrown, stats.rounds, 1.0)
        },
    },
    Metric {
        id: "openingDuels",
        category: Category::Opening,
        label: "Gewonnene erste Zweikämpfe",
        unit: "%",
        usual: 50.0,
        great: 65.0,
        explained: "Wie oft du den ersten Kill der Runde holst, wenn du am ersten Zweikampf beteiligt bist.",
        why: "Der erste Kill entscheidet einen großen Teil der Runden.",
        drills: &[
            "Vor dem ersten Kontakt immer eine Blendgranate, von dir oder einem Mitspieler",
            "Prefire-Karte für die 3 häufigsten Winkel deiner Karte",
        ],
        moments: &[MomentKind::OpeningDeath],
        value: |stats| {
            share(
                stats.opening_kills,
                stats.opening_kills + stats.opening_deaths,
                100.0,
            )
        },
    },
    Metric {
        id: "clutches",
        category: Category::Clutch,
        label: "Gewonnene Alleingänge",
        unit: "%",
        usual: 12.0,
        great: 30.0,
        explained: "Runden, die du als Letzter deines Teams noch gewonnen hast.",
        why: "Wer ruhig bleibt und Gegner einzeln nimmt, holt verloren geglaubte Runden.",
        drills: &[
            "Im Alleingang zuerst fragen: Wie viel Zeit ist noch, wo liegt die Bombe?",
            "Retake-Server, 15 Minuten",
        ],
        moments: &[MomentKind::ClutchWon],
        value: |stats| share(stats.clutches_won, stats.clutches, 100.0),
    },
];

pub fn values(stats: &PlayerStats) -> impl Iterator<Item = (&'static str, (f64, f64))> {
    let known = METRICS
        .iter()
        .map(|metric| (metric.id, (metric.value)(stats)));
    known.filter_map(|(id, value)| Some((id, value?)))
}

#[cfg(test)]
pub fn ids() -> impl Iterator<Item = &'static str> {
    METRICS.iter().map(|metric| metric.id)
}

impl Metric {
    fn average(&self, played: &[Played]) -> Option<f64> {
        let values = played
            .iter()
            .filter_map(|played| (self.value)(played.stats));
        let (sum, weight) = values.fold((0.0, 0.0), |(sum, all), (value, weight)| {
            (sum + value * weight, all + weight)
        });
        (weight > 0.0).then(|| sum / weight)
    }

    fn score(&self, value: f64) -> f64 {
        let progress = (value - self.usual) / (self.great - self.usual);
        (MIDDLE + (GREAT - MIDDLE) * progress).clamp(0.0, 100.0)
    }

    fn measure(&self, played: &[Played]) -> Measure {
        let value = self.average(played);
        Measure {
            id: self.id.into(),
            label: self.label.into(),
            explained: self.explained.into(),
            unit: self.unit.into(),
            value,
            score: value.map(|value| self.score(value)),
            usual: self.usual,
            pro: pros().measure(self.id).map(|measure| measure.middle),
            lower_is_better: self.great < self.usual,
        }
    }

    fn examples(&self, played: &[Played]) -> Vec<Example> {
        let found = played.iter().flat_map(|played| {
            let fitting = played
                .moments
                .iter()
                .filter(|moment| self.moments.contains(&moment.kind));
            fitting.map(|moment| Example {
                match_id: played.id.into(),
                round: moment.round,
                tick: moment.tick,
                kind: moment.kind,
            })
        });
        found.take(MOST_EXAMPLES).collect()
    }
}

fn average(scores: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, count) = scores.fold((0.0, 0.0), |(sum, count), score| (sum + score, count + 1.0));
    (count > 0.0).then(|| sum / count)
}

fn areas(played: &[Played]) -> Vec<Area> {
    CATEGORIES
        .iter()
        .map(|(category, label)| {
            let own = METRICS.iter().filter(|metric| metric.category == *category);
            let measures: Vec<_> = own.map(|metric| metric.measure(played)).collect();
            Area {
                category: *category,
                label: (*label).into(),
                score: average(measures.iter().filter_map(|measure| measure.score)),
                measures,
            }
        })
        .collect()
}

pub fn area_scores(stats: &PlayerStats) -> Vec<AreaScore> {
    let played = [Played {
        id: "",
        stats,
        moments: Vec::new(),
    }];
    let areas = areas(&played).into_iter();
    areas
        .map(|area| AreaScore {
            category: area.category,
            score: area.score,
        })
        .collect()
}

pub fn training(played: &[Played]) -> Training {
    let mut weak: Vec<_> = METRICS
        .iter()
        .filter_map(|metric| {
            let value = metric.average(played)?;
            Some((metric, value, metric.score(value)))
        })
        .filter(|(_, _, score)| *score < GOOD_ENOUGH)
        .collect();
    weak.sort_by(|a, b| a.2.total_cmp(&b.2));
    let focus = weak.into_iter().take(MOST_FOCUS);
    Training {
        matches: played.len() as u32,
        areas: areas(played),
        focus: focus
            .map(|(metric, value, _)| Focus {
                id: metric.id.into(),
                label: metric.label.into(),
                value,
                goal: (metric.usual + metric.great) / 2.0,
                unit: metric.unit.into(),
                lower_is_better: metric.great < metric.usual,
                why: metric.why.into(),
                drills: metric.drills.iter().map(|drill| (*drill).into()).collect(),
                examples: metric.examples(played),
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stats() -> PlayerStats {
        PlayerStats {
            rounds: 20,
            kills: 15,
            deaths: 15,
            kast: 82.0,
            shots: 200,
            hits: 50,
            crosshair_degrees: Some(8.0),
            time_to_damage_ms: Some(330.0),
            opening_kills: 1,
            opening_deaths: 3,
            utility_lost: 80.0,
            ..PlayerStats::default()
        }
    }

    #[test]
    fn a_smaller_angle_and_a_shorter_time_score_higher() {
        let stats = stats();
        let played = [Played {
            id: "a",
            stats: &stats,
            moments: Vec::new(),
        }];
        let aim = &areas(&played)[0];
        let score = |id: &str| {
            let found = aim.measures.iter().find(|measure| measure.id == id);
            found.and_then(|measure| measure.score)
        };
        assert_eq!(score("crosshair"), Some(10.0));
        assert_eq!(score("timeToDamage"), Some(90.0));
        assert_eq!(score("sprayAccuracy"), None);
        assert_eq!(aim.score, Some(50.0));
    }

    #[test]
    fn the_weakest_measures_come_first_with_moments_to_watch() {
        let stats = stats();
        let moment = |kind, tick| Moment {
            kind,
            player: 0,
            round: 2,
            tick,
            place: String::new(),
            value: None,
            other: None,
        };
        let own = [
            moment(MomentKind::OpeningDeath, 5),
            moment(MomentKind::HighCrosshair, 9),
        ];
        let played = [Played {
            id: "a",
            stats: &stats,
            moments: own.iter().collect(),
        }];
        let training = training(&played);
        assert!(training.focus.len() <= MOST_FOCUS);
        assert!(
            training
                .focus
                .iter()
                .all(|focus| focus.id != "timeToDamage")
        );
        let crosshair = METRICS.iter().find(|metric| metric.id == "crosshair");
        let examples = crosshair.unwrap().examples(&played);
        assert_eq!(examples.len(), 1);
        assert_eq!((examples[0].round, examples[0].tick), (2, 9));
    }

    #[test]
    fn matches_with_more_chances_count_more() {
        let few = PlayerStats {
            opening_kills: 1,
            ..PlayerStats::default()
        };
        let many = PlayerStats {
            opening_deaths: 3,
            ..PlayerStats::default()
        };
        let played = [&few, &many].map(|stats| Played {
            id: "",
            stats,
            moments: Vec::new(),
        });
        let duels = METRICS.iter().find(|metric| metric.id == "openingDuels");
        assert_eq!(duels.unwrap().average(&played), Some(25.0));
    }
}
