use crate::{Lesson, MomentKind};

type Text = (
    MomentKind,
    bool,
    &'static str,
    &'static str,
    &'static str,
    &'static [&'static str],
);

const LESSONS: &[Text] = &[
    (
        MomentKind::UntradedAlone,
        false,
        "Allein gestorben",
        "Kein Mitspieler war nah genug, um dich zu rächen. Der Gegner kommt ohne Preis davon.",
        "Warte auf einen Mitspieler oder spiel eine Ecke, aus der du nach dem ersten Schuss wieder wegkommst.",
        &[
            "Weiter allein vorgehen, bevor der Gegner sich umstellt",
            "Stehen bleiben und auf Geräusche warten",
        ],
    ),
    (
        MomentKind::Overpeek,
        false,
        "Mehrere Gegner auf einmal gesehen",
        "Du standest gegen mehrere Gegner gleichzeitig offen. So gewinnst du höchstens einen Zweikampf.",
        "Schneide den Winkel langsam an, damit dich immer nur ein Gegner sehen kann.",
        &[
            "Schneller herausspringen, um alle zu überraschen",
            "In der Mitte stehen bleiben und sprühen",
        ],
    ),
    (
        MomentKind::UnusedUtility,
        false,
        "Mit vollen Taschen gestorben",
        "Du hattest noch Granaten im Wert von mindestens 500 $. Sie haben deinem Team nichts gebracht.",
        "Wirf Blend- und Rauchgranaten, bevor du in den Zweikampf gehst.",
        &[
            "Granaten für die nächste Runde aufheben",
            "Erst kämpfen und danach werfen",
        ],
    ),
    (
        MomentKind::BlindedByMate,
        false,
        "Vom eigenen Team geblendet",
        "Du warst durch eine Blendgranate deines Teams blind, als du gestorben bist.",
        "Dreh dich weg, wenn ein Mitspieler wirft, und sprecht Blendgranaten vorher ab.",
        &[
            "Trotzdem weiter herausgehen",
            "Blind in Richtung Gegner sprühen",
        ],
    ),
    (
        MomentKind::BlindDeath,
        false,
        "Blind gestorben",
        "Der Gegner hat dich geblendet und sofort nachgesetzt.",
        "Dreh dich beim Wurfgeräusch weg oder geh hinter die Deckung, bis du wieder siehst.",
        &["Den Winkel weiter halten", "Nach vorn laufen"],
    ),
    (
        MomentKind::MovingShots,
        false,
        "Im Laufen geschossen",
        "Du warst beim Schießen noch zu schnell. Mit Gewehren fliegen die Kugeln dann fast zufällig.",
        "Tippe kurz die Gegentaste an, bis du stehst, und schieß erst dann.",
        &[
            "Weiterlaufen und länger sprühen",
            "Beim Schießen zusätzlich springen",
        ],
    ),
    (
        MomentKind::SlowReaction,
        false,
        "Gegner gesehen, aber zu spät geschossen",
        "Du hattest den Gegner schon im Bild, bevor er dich getroffen hat, und hast nicht rechtzeitig geschossen.",
        "Rechne vor jeder Ecke mit einem Gegner und halte das Fadenkreuz dorthin, wo er auftaucht.",
        &["Erst in Ruhe nachladen", "Zuerst die Waffe wechseln"],
    ),
    (
        MomentKind::HighCrosshair,
        false,
        "Fadenkreuz nicht auf Kopfhöhe",
        "Als der Gegner auftauchte, musstest du weit nach oben oder unten ziehen. Das kostet dich den ersten Schuss.",
        "Lass das Fadenkreuz beim Laufen auf Kopfhöhe und zieh es an den Kanten entlang.",
        &[
            "Auf den Boden zielen, um Rückstoß auszugleichen",
            "Erst beim Kontakt zielen",
        ],
    ),
    (
        MomentKind::LostAdvantage,
        false,
        "Überzahl verschenkt",
        "Dein Team war in Überzahl, und du bist ohne Not in einen Zweikampf gegangen.",
        "In Überzahl muss der Gegner kommen. Haltet zusammen und lasst die Zeit für euch arbeiten.",
        &[
            "Den nächsten Kill allein suchen",
            "Sofort die andere Seite angreifen",
        ],
    ),
    (
        MomentKind::ReloadDeath,
        false,
        "Beim Nachladen gestorben",
        "Du hast nachgeladen, während ein Gegner in der Nähe war.",
        "Geh erst in Deckung oder wechsle zur Pistole. Unter 10 Kugeln nachladen reicht meistens.",
        &[
            "Nach jedem Kill sofort nachladen",
            "Beim Nachladen weiter offen stehen",
        ],
    ),
    (
        MomentKind::MissedTrade,
        false,
        "Mitspieler nicht gerächt",
        "Ein Mitspieler ist neben dir gestorben, und der Gegner ist davongekommen.",
        "Folge mit kurzem Abstand und geh sofort in den Kampf, wenn dein Mitspieler getroffen wird.",
        &[
            "Zurückziehen und abwarten",
            "Zuerst eine Granate herausholen",
        ],
    ),
    (
        MomentKind::TeamFlash,
        false,
        "Mitspieler geblendet",
        "Deine Blendgranate hat einen Mitspieler länger als 1,5 Sekunden blind gemacht.",
        "Wirf so, dass sie hinter der Ecke aufgeht, und sag den Wurf vorher an.",
        &[
            "Näher am eigenen Team werfen",
            "Zwei Blendgranaten direkt hintereinander werfen",
        ],
    ),
    (
        MomentKind::OpeningDeath,
        false,
        "Ersten Zweikampf verloren",
        "Du bist als Erster gestorben. Dein Team spielt den Rest der Runde in Unterzahl.",
        "Geh als Erster nur mit Blendgranate und einem Mitspieler direkt hinter dir.",
        &[
            "Früher und allein nach vorn gehen",
            "Denselben Winkel noch einmal offen ansehen",
        ],
    ),
    (
        MomentKind::MultiKill,
        true,
        "Mehrere Gegner ausgeschaltet",
        "Mindestens 3 Kills in einer Runde.",
        "Schau dir an, wie du dich zwischen den Kills bewegt hast. Das kannst du wiederholen.",
        &[],
    ),
    (
        MomentKind::ClutchWon,
        true,
        "Allein die Runde gewonnen",
        "Du warst der Letzte in deinem Team und hast die Runde trotzdem geholt.",
        "Merk dir, wie du die Gegner einzeln genommen hast.",
        &[],
    ),
    (
        MomentKind::OpeningKill,
        true,
        "Ersten Zweikampf gewonnen",
        "Dein Kill hat dem Team die Überzahl gebracht.",
        "Danach zurückziehen und die Überzahl halten.",
        &[],
    ),
    (
        MomentKind::TradeKill,
        true,
        "Mitspieler gerächt",
        "Du hast den Gegner erwischt, der gerade deinen Mitspieler getötet hatte.",
        "Genau dieser Abstand zum Mitspieler ist richtig.",
        &[],
    ),
    (
        MomentKind::FlashKill,
        true,
        "Blendgranate mit Wirkung",
        "Ein Gegner, den du geblendet hast, ist kurz darauf gestorben.",
        "Merk dir den Wurf und die Absprache.",
        &[],
    ),
];

pub fn lessons() -> Vec<Lesson> {
    LESSONS
        .iter()
        .map(|(kind, good, title, why, better, wrong)| Lesson {
            kind: *kind,
            good: *good,
            title: (*title).into(),
            why: (*why).into(),
            better: (*better).into(),
            wrong: wrong.iter().map(|text| (*text).into()).collect(),
        })
        .collect()
}
