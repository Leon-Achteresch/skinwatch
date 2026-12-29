use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use skinwatch_matches::{
    GrenadeKind, Lineup, MapFacts, MapStudy, MatchCard, MatchDetails, MatchKill, MatchPlayer,
    MatchReport, MatchRound, MatchSide, Moment, MomentKind, PlaceUse, Pros, TICKS_PER_SECOND,
    Topic, Training, lessons, place_at, side_of,
};

use super::tools::{Caller, Kind, Tool, given, number, text};
use crate::routes::Failure;

const USUAL_MATCHES: usize = 20;
const MOST_NAMES: usize = 24;
const USUAL_KILLS: usize = 60;
const USUAL_LINEUPS: usize = 20;
const USUAL_PLACES: usize = 12;
const SEARCHED_MATCHES: usize = 20;
const LEAST_SWING: f64 = 0.01;

fn match_id() -> Value {
    text("id aus matches")
}

fn whose() -> Value {
    text("Name aus dem Match. Ohne Angabe der Nutzer selbst, „all“ für alle")
}

fn map() -> Value {
    text("Karte wie „de_mirage“")
}

fn side() -> Value {
    json!({ "type": "string", "enum": ["t", "ct"] })
}

fn kind() -> Value {
    json!({ "type": "string", "enum": ["smoke", "flash", "he", "fire"] })
}

pub fn tools() -> Vec<Tool> {
    vec![
        (
            "matches",
            "Gespielte Matches",
            "Alle geladenen Matches des Nutzers, die neuesten zuerst, mit Ergebnis, Werten und Noten je Bereich (50 ist üblich, 90 sehr stark). reference true heißt: fremdes Match zum Vergleich, zum Beispiel ein Profi-Spiel.",
            Kind::Reads,
            json!({ "map": map(), "limit": number("Höchstens so viele, sonst 20") }),
            &[],
        ),
        (
            "match_report",
            "Match ansehen",
            "Ein Match im Überblick: Tabelle aller Spieler, jede Runde mit Käufen und Ausgang, Schwächen des Nutzers mit Übungen, Zahl der Schlüsselmomente und deine frühere Auswertung. Damit fängst du an.",
            Kind::Reads,
            json!({ "id": match_id() }),
            &["id"],
        ),
        (
            "match_round",
            "Runde nachlesen",
            "Eine Runde Schritt für Schritt: Käufe, Laufwege aller Spieler als Orte mit Sekunde, Granaten mit Wirkung, Kills mit Waffe, Ort und Siegchance, Bombe und Schlüsselmomente. Sekunden zählen ab Ende der Kaufzeit.",
            Kind::Reads,
            json!({ "id": match_id(), "round": number("Rundennummer ab 1") }),
            &["id", "round"],
        ),
        (
            "match_moments",
            "Schlüsselmomente",
            "Fehler und starke Szenen, die Skinwatch in der Demo erkannt hat, mit Runde, Sekunde, Ort und dem, was besser gewesen wäre.",
            Kind::Reads,
            json!({
                "id": match_id(),
                "player": whose(),
                "good": { "type": "boolean", "description": "true nur starke Szenen, false nur Fehler" },
            }),
            &["id"],
        ),
        (
            "match_players",
            "Spieler vergleichen",
            "Alle Messwerte von Spielern eines Matches nebeneinander: Zielen, Granaten, Rächen, Alleingänge, Waffen, beide Seiten, häufigste Orte und wer wen wie oft getötet hat.",
            Kind::Reads,
            json!({
                "id": match_id(),
                "players": { "type": "array", "maxItems": MOST_NAMES, "items": { "type": "string" }, "description": "Namen aus dem Match. Ohne Angabe alle, dann ohne Waffen und Orte" },
            }),
            &["id"],
        ),
        (
            "match_kills",
            "Kills durchsuchen",
            "Sucht Kills und Tode des Nutzers in einem oder allen Matches, zum Beispiel alle Tode als CT in einem Bereich. Gut, um Muster zu finden: gleiche Orte, gleiche Waffen, gleiche Sekunde.",
            Kind::Reads,
            json!({
                "id": text("Nur dieses Match, sonst die letzten 20 eigenen"),
                "map": map(),
                "only": { "type": "string", "enum": ["kills", "deaths"] },
                "side": side(),
                "place": text("Nur dort, zum Beispiel „Connector“"),
                "weapon": text("Nur mit dieser Waffe"),
                "opening": { "type": "boolean", "description": "Nur der erste Kill der Runde" },
                "limit": number("Höchstens so viele, sonst 60"),
            }),
            &[],
        ),
        (
            "training",
            "Trainingsstand",
            "Wo der Nutzer über seine letzten 20 Matches steht: jeder Messwert mit Erklärung, Note und Profi-Wert, die drei größten Schwächen mit Übungen und Beispielszenen und der Verlauf je Match.",
            Kind::Reads,
            json!({ "map": map() }),
            &[],
        ),
        (
            "compare_with_pros",
            "Mit Profis vergleichen",
            "Stellt den Nutzer auf einer Karte neben echte Profi-Matches, die Skinwatch mit denselben Formeln gerechnet hat: Aufenthalt, Kills und Tode je Ort, Tempo, Rundenausgang und jeder Messwert mit dem üblichen Bereich der Profis.",
            Kind::Reads,
            json!({ "map": map(), "side": side() }),
            &["map"],
        ),
        (
            "grenades",
            "Granaten der Profis",
            "Würfe, die mehrere Profis auf einer Karte vom selben Platz aus geworfen haben: Standort, Ziel, Zeitpunkt, Rundengewinn und Befehl zum Üben auf einem eigenen Server mit sv_cheats 1. known heißt: Der Nutzer wirft das schon. own true zeigt seine eigenen Würfe.",
            Kind::Reads,
            json!({
                "map": map(),
                "kind": kind(),
                "side": side(),
                "target": text("Nur Ziele, deren Ort das enthält"),
                "own": { "type": "boolean", "default": false },
                "onlyNew": { "type": "boolean", "default": false, "description": "Nur Würfe, die der Nutzer noch nicht nutzt" },
                "limit": number("Höchstens so viele, sonst 20"),
            }),
            &["map"],
        ),
        (
            "cs_knowledge",
            "Wissen über CS2",
            "Geprüftes Wissen für deine Auswertung: Geld, Zeiten, Fadenkreuz, Bewegung, Rächen, Granaten, Stellungen, was jeder Schlüsselmoment bedeutet, Kennzahlen aller Karten aus Profi-Matches und die Ortsnamen einer Karte.",
            Kind::Reads,
            json!({ "topic": text("id eines Themas, sonst alle"), "map": map() }),
            &[],
        ),
        (
            "save_match_review",
            "Auswertung speichern",
            "Legt deine Auswertung in der App zum Match. Der Nutzer springt aus jeder Notiz direkt an die Stelle in der 3D-Ansicht. Ersetzt die frühere Auswertung. Schreib einfach und konkret: 3 bis 8 Notizen, die wichtigsten zuerst bedacht, auch gute Szenen.",
            Kind::Writes,
            json!({
                "id": match_id(),
                "summary": text("2 bis 3 Sätze: was gut war und woran er als Nächstes arbeitet"),
                "notes": {
                    "type": "array",
                    "maxItems": 40,
                    "items": {
                        "type": "object",
                        "required": ["round", "second", "title", "text"],
                        "properties": {
                            "round": number("Runde ab 1"),
                            "second": { "type": "number", "minimum": 0, "description": "Sekunde der Runde wie in match_round" },
                            "title": text("Kurz, höchstens 100 Zeichen"),
                            "text": text("Was passiert ist und warum das zählt"),
                            "better": text("Was er stattdessen tun soll"),
                            "good": { "type": "boolean", "default": false, "description": "Starke Szene statt Fehler" },
                        },
                    },
                },
                "drills": { "type": "array", "maxItems": 10, "items": { "type": "string" }, "description": "Übungen für diese Woche" },
            }),
            &["id", "summary", "notes"],
        ),
    ]
}

#[derive(Deserialize)]
struct Listed {
    map: Option<String>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct Opened {
    id: String,
    round: Option<u32>,
    player: Option<String>,
    good: Option<bool>,
    #[serde(default)]
    players: Vec<String>,
}

#[derive(Deserialize)]
struct Searched {
    id: Option<String>,
    map: Option<String>,
    only: Option<String>,
    side: Option<MatchSide>,
    place: Option<String>,
    weapon: Option<String>,
    opening: Option<bool>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Studied {
    map: String,
    side: Option<MatchSide>,
    kind: Option<GrenadeKind>,
    target: Option<String>,
    #[serde(default)]
    own: bool,
    #[serde(default)]
    only_new: bool,
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct Asked {
    topic: Option<String>,
    map: Option<String>,
}

#[derive(Deserialize)]
struct Noted {
    round: u32,
    second: f64,
    title: String,
    text: String,
    better: Option<String>,
    #[serde(default)]
    good: bool,
}

#[derive(Deserialize)]
struct Reviewed {
    id: String,
    summary: String,
    notes: Vec<Noted>,
    #[serde(default)]
    drills: Vec<String>,
}

fn refused(message: &str) -> Failure {
    skinwatch_engine::EngineError::new("invalid_input", message).into()
}

fn typed<T: DeserializeOwned>(value: Value) -> Result<T, Failure> {
    serde_json::from_value(value).map_err(|_| Failure::internal())
}

fn short(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

fn has(text: &str, part: &str) -> bool {
    text.to_lowercase().contains(&part.to_lowercase())
}

fn day(at: i64) -> String {
    chrono::DateTime::from_timestamp_millis(at)
        .map(|time| time.format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

fn second(round: &MatchRound, tick: u32) -> f64 {
    let ticks = f64::from(tick) - f64::from(round.live);
    short(ticks / f64::from(TICKS_PER_SECOND))
}

fn round_of(report: &MatchReport, number: u32) -> Result<&MatchRound, Failure> {
    let index = (number as usize).checked_sub(1);
    let round = index.and_then(|index| report.rounds.get(index));
    round.ok_or_else(|| refused(&format!("Das Match hat {} Runden.", report.rounds.len())))
}

fn name_of(report: &MatchReport, player: u8) -> &str {
    let player = report.players.get(usize::from(player));
    player.map_or("?", |player| &player.name)
}

fn find_player(details: &MatchDetails, wanted: &str) -> Result<u8, Failure> {
    let players = &details.report.players;
    let exact = players.iter().position(|player| player.name == wanted);
    let found = exact.or_else(|| players.iter().position(|player| has(&player.name, wanted)));
    found
        .map(|index| index as u8)
        .ok_or_else(|| refused(&format!("{wanted} spielt in diesem Match nicht mit.")))
}

fn me(details: &MatchDetails) -> Result<u8, Failure> {
    details.card.me.ok_or_else(|| {
        refused("Skinwatch weiß nicht, wer der Nutzer in diesem Match ist. Er soll es in der App unter Matches auswählen, oder nenn einen Namen.")
    })
}

fn shown_card(card: &MatchCard) -> Value {
    let score = match card.team {
        Some(1) => [card.score[1], card.score[0]],
        _ => card.score,
    };
    let stats = card.stats.as_ref().map(|stats| {
        json!({
            "kills": stats.kills, "deaths": stats.deaths, "assists": stats.assists,
            "damagePerRound": short(stats.adr), "kast": short(stats.kast), "impact": short(stats.impact),
        })
    });
    let areas: serde_json::Map<String, Value> = card
        .areas
        .iter()
        .map(|area| {
            let name = json!(area.category).as_str().unwrap_or_default().to_owned();
            (name, json!(area.score.map(f64::round)))
        })
        .collect();
    json!({
        "id": card.id, "map": card.map, "title": card.title, "day": day(card.played_at),
        "score": score, "minutes": card.seconds / 60, "rank": card.rank, "rankChange": card.rank_change,
        "stats": stats, "areas": areas, "reference": card.reference, "reviewed": card.reviewed,
        "userKnown": card.me.is_some(),
    })
}

fn shown_stats(player: &MatchPlayer) -> Value {
    let mut stats = json!(player.stats);
    for value in stats
        .as_object_mut()
        .into_iter()
        .flat_map(|all| all.values_mut())
    {
        if let Some(number) = value.as_f64().filter(|_| value.is_f64()) {
            *value = json!(short(number));
        }
    }
    stats
}

fn shown_moment(report: &MatchReport, moment: &Moment) -> Value {
    let lessons = lessons();
    let lesson = lessons.iter().find(|lesson| lesson.kind == moment.kind);
    let at = report.rounds.get(moment.round as usize - 1);
    json!({
        "round": moment.round,
        "second": at.map(|round| second(round, moment.tick)),
        "player": name_of(report, moment.player),
        "place": moment.place,
        "what": lesson.map(|lesson| &lesson.title),
        "why": lesson.map(|lesson| &lesson.why),
        "better": lesson.map(|lesson| &lesson.better),
        "good": lesson.is_some_and(|lesson| lesson.good),
        "value": moment.value.map(short),
        "other": moment.other.map(|other| name_of(report, other)),
    })
}

fn is_good(kind: MomentKind) -> bool {
    lessons()
        .iter()
        .any(|lesson| lesson.kind == kind && lesson.good)
}

fn report(details: &MatchDetails) -> Value {
    let report = &details.report;
    let players = report.players.iter().enumerate().map(|(index, player)| {
        let stats = &player.stats;
        json!({
            "name": player.name, "team": player.team, "isUser": details.card.me == Some(index as u8),
            "rank": player.rank, "kills": stats.kills, "deaths": stats.deaths, "assists": stats.assists,
            "damagePerRound": short(stats.adr), "kast": short(stats.kast), "impact": short(stats.impact),
            "openingKills": stats.opening_kills, "openingDeaths": stats.opening_deaths,
            "clutchesWon": stats.clutches_won, "clutches": stats.clutches,
        })
    });
    let rounds = report.rounds.iter().map(|round| {
        let buy = |team: u8| {
            let own = round.players.iter().filter(|player| {
                report.players[usize::from(player.player)].team == team
            });
            own.map(|player| player.equipment).sum::<u32>()
        };
        let mine = details.card.me.and_then(|me| {
            round.players.iter().find(|player| player.player == me)
        });
        json!({
            "round": round.number, "winner": round.winner, "winnerTeam": round.sides.iter().position(|side| *side == round.winner),
            "reason": round.reason, "score": round.score, "equipment": [buy(0), buy(1)],
            "planted": round.site,
            "user": mine.map(|mine| json!({
                "side": side_of(report, round.number, mine.player), "buy": mine.buy, "kills": mine.kills,
                "damage": mine.damage, "survived": mine.survived, "impact": short(100.0 * mine.impact),
            })),
        })
    });
    let own = report
        .moments
        .iter()
        .filter(|moment| Some(moment.player) == details.card.me);
    let mut counts = serde_json::Map::new();
    for moment in own {
        let name = json!(moment.kind).as_str().unwrap_or_default().to_owned();
        let count = counts.entry(name).or_insert(json!(0));
        *count = json!(count.as_u64().unwrap_or_default() + 1);
    }
    json!({
        "match": shown_card(&details.card),
        "players": players.collect::<Vec<_>>(),
        "rounds": rounds.collect::<Vec<_>>(),
        "userMoments": counts,
        "focus": details.training.as_ref().map(|training| &training.focus),
        "review": details.review,
        "next": "match_moments für die Szenen, match_round für einzelne Runden, compare_with_pros für den Vergleich, danach save_match_review",
    })
}

fn shown_kill(report: &MatchReport, kill: &MatchKill) -> String {
    let killer = kill
        .killer
        .map_or("Umgebung", |killer| name_of(report, killer));
    let mut how = vec![kill.weapon.clone()];
    let marks = [
        (kill.headshot, "Kopf"),
        (kill.wallbang, "durch Wand"),
        (kill.smoke, "durch Rauch"),
        (kill.blind, "selbst blind"),
        (kill.no_scope, "ohne Zielfernrohr"),
        (kill.opening, "erster Kill"),
        (kill.trade, "Rache"),
        (kill.traded, "wird gerächt"),
    ];
    how.extend(
        marks
            .iter()
            .filter(|(is_set, _)| *is_set)
            .map(|(_, name)| (*name).to_owned()),
    );
    let from = kill
        .killer
        .and_then(|killer| place_at(report, kill.round, killer, kill.tick));
    format!(
        "{killer} ({}) tötet {} ({}), {}",
        from.unwrap_or("?"),
        name_of(report, kill.victim),
        kill.place,
        how.join(", ")
    )
}

fn round(details: &MatchDetails, number: u32) -> Result<Value, Failure> {
    let report = &details.report;
    let round = round_of(report, number)?;
    let mut events: Vec<(f64, String)> = Vec::new();
    for kill in report.kills.iter().filter(|kill| kill.round == number) {
        let chance = |tick: u32| {
            let known = round.chances.iter().rev().find(|(at, _)| *at <= tick);
            known.map(|(_, chance)| 100.0 * chance)
        };
        let mut line = shown_kill(report, kill);
        let both = chance(kill.tick.saturating_sub(1)).zip(chance(kill.tick + 2));
        if let Some((before, after)) =
            both.filter(|(before, after)| (before - after).abs() > LEAST_SWING)
        {
            line = format!("{line}. Siegchance T {before:.0} → {after:.0} %");
        }
        events.push((second(round, kill.tick), line));
    }
    for grenade in report
        .grenades
        .iter()
        .filter(|grenade| grenade.round == number)
    {
        let place = |place: u16| {
            report
                .places
                .get(usize::from(place))
                .map_or("?", String::as_str)
        };
        let kind = match grenade.kind {
            GrenadeKind::Smoke => "Rauch",
            GrenadeKind::Flash => "Blendgranate",
            GrenadeKind::He => "Splittergranate",
            GrenadeKind::Fire => "Brandgranate",
            GrenadeKind::Decoy => "Köder",
        };
        let effect = match grenade.kind {
            GrenadeKind::Flash => format!(
                ", blendet {} Gegner und {} Mitspieler",
                grenade.enemies, grenade.mates
            ),
            GrenadeKind::He | GrenadeKind::Fire => format!(", {} Schaden", grenade.damage),
            _ => String::new(),
        };
        events.push((
            second(round, grenade.tick),
            format!(
                "{} wirft {kind} von {} nach {}{effect}",
                name_of(report, grenade.player),
                place(grenade.from_place),
                place(grenade.to_place)
            ),
        ));
    }
    if let Some(tick) = round.planted {
        let site = round.site.as_deref().unwrap_or("?");
        events.push((second(round, tick), format!("Bombe gelegt auf {site}")));
    }
    events.sort_by(|one, two| one.0.total_cmp(&two.0));
    let players = round.players.iter().map(|player| {
        let known = &report.players[usize::from(player.player)];
        let walked = player.path.iter().map(|(tick, place)| {
            let place = report.places.get(usize::from(*place)).map_or("?", String::as_str);
            format!("{:.0}s {place}", second(round, *tick))
        });
        json!({
            "name": known.name, "team": known.team, "side": round.sides.get(usize::from(known.team)),
            "isUser": details.card.me == Some(player.player), "buy": player.buy, "equipment": player.equipment,
            "kills": player.kills, "damage": player.damage, "survived": player.survived,
            "impact": short(100.0 * player.impact), "aloneAgainst": player.clutch,
            "path": walked.collect::<Vec<_>>().join(" → "),
        })
    });
    let moments = report
        .moments
        .iter()
        .filter(|moment| moment.round == number);
    Ok(json!({
        "map": report.map, "round": number, "winner": round.winner, "reason": round.reason,
        "scoreAfter": round.score, "seconds": second(round, round.end),
        "players": players.collect::<Vec<_>>(),
        "events": events.iter().map(|(at, line)| format!("{at} s: {line}")).collect::<Vec<_>>(),
        "moments": moments.map(|moment| shown_moment(report, moment)).collect::<Vec<_>>(),
    }))
}

fn players(details: &MatchDetails, names: &[String]) -> Result<Value, Failure> {
    let report = &details.report;
    let wanted = match names {
        [] => (0..report.players.len() as u8).collect(),
        names if names.len() > MOST_NAMES => {
            return Err(refused(&format!(
                "Höchstens {MOST_NAMES} Namen auf einmal."
            )));
        }
        names => {
            let found = names.iter().map(|name| find_player(details, name));
            let mut found = found.collect::<Result<Vec<u8>, _>>()?;
            found.sort_unstable();
            found.dedup();
            found
        }
    };
    let shown = wanted.iter().map(|index| {
        let player = &report.players[usize::from(*index)];
        let mut shown = json!({
            "name": player.name, "team": player.team, "isUser": details.card.me == Some(*index),
            "rank": player.rank, "stats": shown_stats(player),
        });
        if !names.is_empty() {
            let places = skinwatch_matches::place_use(&[report], |_, known| known == *index);
            shown["weapons"] = json!(player.weapons);
            shown["asT"] = json!(player.sides[MatchSide::T.index()]);
            shown["asCt"] = json!(player.sides[MatchSide::Ct.index()]);
            shown["places"] = json!(places.iter().take(USUAL_PLACES).collect::<Vec<_>>());
        }
        shown
    });
    let mut duels = Vec::new();
    for one in &wanted {
        for two in 0..report.players.len() as u8 {
            let count = |killer, victim| {
                let kills = report.kills.iter();
                kills
                    .filter(|kill| kill.killer == Some(killer) && kill.victim == victim)
                    .count()
            };
            let (won, lost) = (count(*one, two), count(two, *one));
            let are_enemies =
                report.players[usize::from(*one)].team != report.players[usize::from(two)].team;
            if are_enemies && won + lost > 0 {
                duels.push(json!({
                    "player": name_of(report, *one), "against": name_of(report, two), "won": won, "lost": lost,
                }));
            }
        }
    }
    Ok(json!({ "players": shown.collect::<Vec<_>>(), "duels": duels }))
}

fn kills_in(details: &MatchDetails, wanted: &Searched) -> Vec<Value> {
    let report = &details.report;
    let Some(me) = details.card.me else {
        return Vec::new();
    };
    let shown = report.kills.iter().filter_map(|kill| {
        let is_kill = kill.killer == Some(me);
        let is_death = kill.victim == me;
        let fits = match wanted.only.as_deref() {
            Some("kills") => is_kill,
            Some("deaths") => is_death,
            _ => is_kill || is_death,
        };
        let own = side_of(report, kill.round, me);
        let place = place_at(report, kill.round, me, kill.tick).unwrap_or_default();
        let fits = fits
            && wanted.side.is_none_or(|side| own == Some(side))
            && wanted.place.as_deref().is_none_or(|part| has(place, part))
            && wanted.weapon.as_deref().is_none_or(|part| has(&kill.weapon, part))
            && wanted.opening.is_none_or(|opening| kill.opening == opening);
        let round = report.rounds.get(kill.round as usize - 1).filter(|_| fits)?;
        Some(json!({
            "match": report.id, "map": report.map, "day": day(details.card.played_at), "round": kill.round,
            "second": second(round, kill.tick), "side": own, "place": place,
            "died": is_death, "what": shown_kill(report, kill), "swing": short(100.0 * kill.swing),
        }))
    });
    shown.collect()
}

fn shown_places(places: &[PlaceUse], side: Option<MatchSide>) -> Vec<Value> {
    let fitting = places
        .iter()
        .filter(|place| side.is_none_or(|side| place.side == side));
    let shown = fitting.take(USUAL_PLACES * 2).map(|place| {
        json!({
            "place": place.place, "side": place.side, "timePercent": place.time,
            "kills": place.kills, "deaths": place.deaths,
        })
    });
    shown.collect()
}

fn shown_map(map: &MapFacts) -> Value {
    json!({
        "map": map.map, "matches": map.matches, "rounds": map.rounds,
        "ctRoundsPercent": map.ct_rounds, "plantedPercent": map.planted,
        "wonAfterPlantPercent": map.won_after_plant, "wonAfterFirstKillPercent": map.won_after_first_kill,
        "firstKillSecond": map.first_kill_second, "plantsOnAPercent": map.site_a,
        "grenadesPerRoundBothTeams": map.grenades_per_round,
    })
}

fn shown_training(training: &Training, pros: &Pros) -> Value {
    let areas = training.areas.iter().map(|area| {
        let measures = area.measures.iter().map(|measure| {
            let pro = pros.measure(&measure.id);
            json!({
                "id": measure.id, "name": measure.label, "explained": measure.explained, "unit": measure.unit,
                "value": measure.value.map(short), "score": measure.score.map(f64::round),
                "lowerIsBetter": measure.lower_is_better,
                "pros": pro.map(|pro| json!([pro.low, pro.middle, pro.high])),
            })
        });
        json!({
            "area": area.label, "score": area.score.map(f64::round),
            "measures": measures.collect::<Vec<_>>(),
        })
    });
    json!({
        "matches": training.matches,
        "explained": "score: 50 ist üblich, 90 sehr stark. pros: unteres Viertel, Mitte und oberes Viertel echter Profis",
        "areas": areas.collect::<Vec<_>>(),
        "focus": training.focus,
    })
}

fn shown_lineup(lineup: &Lineup, known: Option<bool>) -> Value {
    let [x, y, z] = lineup.from;
    json!({
        "kind": lineup.kind, "side": lineup.side, "from": lineup.from_place, "target": lineup.to_place,
        "jump": lineup.jumps, "run": lineup.runs, "second": lineup.second,
        "thrown": lineup.thrown, "players": lineup.players, "matches": lineup.matches,
        "roundsWonPercent": lineup.won, "enemiesFlashed": lineup.enemies, "damage": lineup.damage,
        "known": known,
        "practice": format!("setpos {x} {y} {z}; setang {} {} 0", lineup.pitch, lineup.yaw),
    })
}

impl Caller<'_> {
    async fn details(&self, id: &str) -> Result<MatchDetails, Failure> {
        typed(self.ask("get_match", json!({ "id": id })).await?)
    }

    async fn cards(&self) -> Result<Vec<MatchCard>, Failure> {
        typed(self.ask("list_matches", json!({})).await?)
    }

    async fn pros(&self) -> Result<Pros, Failure> {
        typed(self.ask("pro_values", json!({})).await?)
    }

    async fn study(&self, map: &str) -> Result<MapStudy, Failure> {
        typed(self.ask("study_map", json!({ "map": map })).await?)
    }

    async fn matches(&self, wanted: Listed) -> Result<Value, Failure> {
        let cards = self.cards().await?;
        let fitting: Vec<_> = cards
            .iter()
            .filter(|card| wanted.map.as_deref().is_none_or(|map| has(&card.map, map)))
            .collect();
        let shown = fitting.iter().take(wanted.limit.unwrap_or(USUAL_MATCHES));
        Ok(json!({
            "matches": shown.map(|card| shown_card(card)).collect::<Vec<_>>(),
            "all": fitting.len(),
            "hint": fitting.is_empty().then_some("Der Nutzer lädt Matches in der App unter Matches: Demo hineinziehen oder in der Mac-App von Steam holen."),
        }))
    }

    async fn moments(&self, wanted: Opened) -> Result<Value, Failure> {
        let details = self.details(&wanted.id).await?;
        let player = match wanted.player.as_deref() {
            Some("all") => None,
            Some(name) => Some(find_player(&details, name)?),
            None => Some(me(&details)?),
        };
        let fitting = details.report.moments.iter().filter(|moment| {
            player.is_none_or(|player| moment.player == player)
                && wanted.good.is_none_or(|good| is_good(moment.kind) == good)
        });
        let shown = fitting.map(|moment| shown_moment(&details.report, moment));
        Ok(json!({ "map": details.report.map, "moments": shown.collect::<Vec<_>>() }))
    }

    async fn kills(&self, wanted: Searched) -> Result<Value, Failure> {
        let ids = match &wanted.id {
            Some(id) => vec![id.clone()],
            None => {
                let cards = self.cards().await?.into_iter();
                let own = cards.filter(|card| {
                    card.me.is_some()
                        && !card.reference
                        && wanted.map.as_deref().is_none_or(|map| has(&card.map, map))
                });
                own.take(SEARCHED_MATCHES).map(|card| card.id).collect()
            }
        };
        let mut found = Vec::new();
        for id in &ids {
            found.extend(kills_in(&self.details(id).await?, &wanted));
        }
        let mut places: Vec<(String, u32, u32)> = Vec::new();
        for kill in &found {
            let place = kill["place"].as_str().unwrap_or_default();
            let index = places.iter().position(|(known, ..)| known == place);
            let index = index.unwrap_or_else(|| {
                places.push((place.to_owned(), 0, 0));
                places.len() - 1
            });
            let died = kill["died"] == true;
            places[index].1 += u32::from(!died);
            places[index].2 += u32::from(died);
        }
        places.sort_by_key(|(_, kills, deaths)| std::cmp::Reverse(kills + deaths));
        let all = found.len();
        found.truncate(wanted.limit.unwrap_or(USUAL_KILLS));
        Ok(json!({
            "matches": ids.len(), "all": all,
            "byPlace": places.iter().map(|(place, kills, deaths)| json!({ "place": place, "kills": kills, "deaths": deaths })).collect::<Vec<_>>(),
            "found": found,
        }))
    }

    async fn trained(&self, wanted: Listed) -> Result<Value, Failure> {
        let args = json!({ "map": wanted.map });
        let training: Training = typed(self.ask("get_training", args).await?)?;
        let mut shown = shown_training(&training, &self.pros().await?);
        let cards = self.cards().await?;
        let own = cards.iter().filter(|card| {
            !card.reference
                && card.me.is_some()
                && wanted.map.as_deref().is_none_or(|map| card.map == map)
        });
        shown["history"] = own.take(USUAL_MATCHES).map(shown_card).collect();
        Ok(shown)
    }

    async fn compared(&self, wanted: Studied) -> Result<Value, Failure> {
        let study = self.study(&wanted.map).await?;
        let pros = self.pros().await?;
        let Some(pro) = &study.pro else {
            let known: Vec<_> = pros.maps.iter().map(|map| &*map.map).collect();
            let known = known.join(", ");
            return Err(refused(&format!("Profi-Werte gibt es für {known}.")));
        };
        let args = json!({ "map": wanted.map });
        let training: Training = typed(self.ask("get_training", args).await?)?;
        Ok(json!({
            "map": shown_map(pro),
            "source": { "matches": pros.matches, "events": pros.events, "from": pros.source },
            "userMatches": study.matches,
            "userPlaces": shown_places(&study.places, wanted.side),
            "proPlaces": shown_places(&pro.places, wanted.side),
            "measures": shown_training(&training, &pros),
            "knownLineups": study.known.len(),
            "proLineups": pro.lineups.len(),
        }))
    }

    async fn thrown(&self, wanted: Studied) -> Result<Value, Failure> {
        let study = self.study(&wanted.map).await?;
        let all = match (wanted.own, &study.pro) {
            (true, _) => &study.lineups[..],
            (false, Some(pro)) => &pro.lineups[..],
            (false, None) => &[],
        };
        let fitting = all.iter().enumerate().filter(|(index, lineup)| {
            wanted.kind.is_none_or(|kind| lineup.kind == kind)
                && wanted.side.is_none_or(|side| lineup.side == side)
                && wanted
                    .target
                    .as_deref()
                    .is_none_or(|part| has(&lineup.to_place, part))
                && !(wanted.only_new && !wanted.own && study.known.contains(&(*index as u32)))
        });
        let shown = fitting.take(wanted.limit.unwrap_or(USUAL_LINEUPS));
        let shown = shown.map(|(index, lineup)| {
            let known = (!wanted.own).then(|| study.known.contains(&(index as u32)));
            shown_lineup(lineup, known)
        });
        Ok(
            json!({ "map": wanted.map, "userMatches": study.matches, "lineups": shown.collect::<Vec<_>>() }),
        )
    }

    async fn known(&self, wanted: Asked) -> Result<Value, Failure> {
        let topics: Vec<Topic> = typed(self.ask("match_knowledge", json!({})).await?)?;
        let pros = self.pros().await?;
        let fits = |topic: &&Topic| wanted.topic.as_deref().is_none_or(|id| topic.id == id);
        let shown: Vec<_> = topics.iter().filter(fits).collect();
        let maps = pros
            .maps
            .iter()
            .filter(|map| wanted.map.as_deref().is_none_or(|name| map.map == name));
        let maps = maps.map(|map| {
            let mut shown = shown_map(map);
            if wanted.map.is_some() {
                let mut places: Vec<_> = map.places.iter().map(|place| &*place.place).collect();
                places.sort_unstable();
                places.dedup();
                shown["callouts"] = json!(places);
            }
            shown
        });
        Ok(json!({
            "topics": shown,
            "allTopics": topics.iter().map(|topic| &topic.id).collect::<Vec<_>>(),
            "moments": wanted.topic.is_none().then(|| {
                let all = lessons().into_iter();
                all.map(|lesson| json!({ "kind": lesson.kind, "title": lesson.title, "why": lesson.why, "better": lesson.better }))
                    .collect::<Vec<_>>()
            }),
            "maps": maps.collect::<Vec<_>>(),
        }))
    }

    async fn review(&self, wanted: Reviewed) -> Result<Value, Failure> {
        let notes = wanted.notes.into_iter().map(|note| {
            json!({
                "round": note.round, "second": note.second, "title": note.title, "text": note.text,
                "better": note.better, "good": note.good,
            })
        });
        let review = json!({
            "summary": wanted.summary, "notes": notes.collect::<Vec<_>>(), "drills": wanted.drills,
            "author": self.author, "at": 0,
        });
        let args = json!({ "id": wanted.id, "review": review });
        self.ask("save_match_review", args).await?;
        Ok(json!({ "saved": true, "seenIn": "Matches, Auswertung" }))
    }

    pub async fn run_match(&self, name: &str, args: Value) -> Option<Result<Value, Failure>> {
        let work = async {
            match name {
                "matches" => self.matches(given(args)?).await,
                "match_report" => {
                    let wanted: Opened = given(args)?;
                    Ok(report(&self.details(&wanted.id).await?))
                }
                "match_round" => {
                    let wanted: Opened = given(args)?;
                    let details = self.details(&wanted.id).await?;
                    round(&details, wanted.round.unwrap_or_default())
                }
                "match_moments" => self.moments(given(args)?).await,
                "match_players" => {
                    let wanted: Opened = given(args)?;
                    players(&self.details(&wanted.id).await?, &wanted.players)
                }
                "match_kills" => self.kills(given(args)?).await,
                "training" => self.trained(given(args)?).await,
                "compare_with_pros" => self.compared(given(args)?).await,
                "grenades" => self.thrown(given(args)?).await,
                "cs_knowledge" => self.known(given(args)?).await,
                _ => self.review(given(args)?).await,
            }
        };
        let is_ours = tools().iter().any(|(known, ..)| *known == name);
        if is_ours { Some(work.await) } else { None }
    }
}
