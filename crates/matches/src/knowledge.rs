use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Topic {
    pub id: String,
    pub title: String,
    pub text: String,
    pub points: Vec<String>,
}

type Text = (
    &'static str,
    &'static str,
    &'static str,
    &'static [&'static str],
);

const TOPICS: &[Text] = &[
    (
        "economy",
        "Geld und Käufe",
        "Wer sein Geld gemeinsam plant, kauft öfter voll als der Gegner. Alle Werte gelten für Wettkampf und Premier.",
        &[
            "Rundensieg: 3250 $ durch Kills oder Zeit, 3500 $ durch Explosion oder Entschärfen",
            "Niederlagen in Folge: 1400, 1900, 2400, 2900, dann 3400 $. Nach der verlorenen Pistolenrunde gibt es schon 1900 $",
            "Bombe gelegt und trotzdem verloren: 600 $ extra für jeden T. Legen oder Entschärfen: 300 $ für dich",
            "Start mit 800 $, höchstens 16000 $. Wer die Zeit als T ablaufen lässt und überlebt, bekommt kein Verlustgeld",
            "Ein Vollkauf mit Gewehr, Weste, Helm und Granaten kostet rund 5000 $. Rechne vor dem Kauf, was nach einer Niederlage übrig ist",
        ],
    ),
    (
        "time",
        "Uhr und Bombe",
        "Die Zeit arbeitet bis zum Legen für die CTs, danach für die Ts.",
        &[
            "Eine Runde dauert 1:55, die Bombe 40 Sekunden",
            "Entschärfen: 10 Sekunden ohne Zange, 5 Sekunden mit Zange",
            "Rauch steht rund 20 Sekunden, Feuer rund 7 Sekunden",
            "Als CT in Überzahl nicht suchen, sondern halten. Als T nach dem Legen nicht einzeln in Zweikämpfe gehen",
        ],
    ),
    (
        "crosshair",
        "Fadenkreuz führen",
        "Der beste Schuss ist der, für den du die Maus kaum bewegst.",
        &[
            "Kopfhöhe halten, auch auf Treppen und Rampen",
            "An der Kante entlang führen, mit so viel Abstand, wie der Gegner in deiner Reaktionszeit läuft",
            "Vor der Ecke entscheiden: Prefire oder warten",
            "Miss dich am Fadenkreuz-Abstand: Profis brauchen vom ersten Blick bis zum Treffer nur wenige Grad",
        ],
    ),
    (
        "movement",
        "Bewegung und Schießen",
        "Gewehre treffen erst genau, wenn du fast stehst.",
        &[
            "Gegentaste tippen, dann schießen. Langsamer als etwa ein Drittel des Lauftempos reicht",
            "Nah: Dauerfeuer. Mittel: Salven mit 3 bis 5 Schuss. Weit: einzeln tippen",
            "Winkel in Scheiben anschneiden, damit dich immer nur ein Gegner sieht",
            "Nach einem Kill die Stellung wechseln, der nächste Gegner zielt schon dorthin",
        ],
    ),
    (
        "trading",
        "Rächen und Abstand",
        "Ein Tod ist nur dann teuer, wenn der Gegner überlebt.",
        &[
            "Der Zweite folgt etwa eine Sekunde hinter dem Ersten, nicht in derselben Linie",
            "Wer nicht gerächt werden kann, sucht eine Ecke mit Rückweg",
            "Skinwatch zählt einen Tod als gerächt, wenn der Gegner innerhalb von 5 Sekunden fällt",
        ],
    ),
    (
        "utility",
        "Granaten",
        "Eine Granate soll eine Frage beantworten: Wen blendet, bremst oder versteckt sie?",
        &[
            "Rauch trennt Verteidiger voneinander, er ist kein Eingang",
            "Blendgranaten gehören hinter die Ecke und kurz vor den Vorstoß",
            "Feuer räumt feste Ecken und verzögert das Legen und Entschärfen",
            "Splittergranaten auf Stellen, an denen zu Rundenbeginn immer jemand läuft",
            "Wer mit vollen Taschen stirbt, hat dem Team Geld verbrannt",
        ],
    ),
    (
        "openings",
        "Erster Zweikampf",
        "Der erste Kill der Runde ist der wichtigste. Wie oft er die Runde entscheidet, steht bei jeder Karte in den Profi-Werten.",
        &[
            "Als T nur mit Blendgranate und Mitspieler in den ersten Zweikampf",
            "Als CT einmal schießen und weg, statt zweimal am selben Ort zu stehen",
            "Nach dem ersten Kill zurück in eine sichere Stellung",
        ],
    ),
    (
        "clutches",
        "Allein gegen mehrere",
        "Mach aus einem Kampf gegen mehrere mehrere Kämpfe gegen einen.",
        &[
            "Zuerst: Wie viel Zeit ist noch, wo liegt die Bombe, wer hat eine Zange?",
            "Leise umstellen, dann den angeschlagenen Gegner zuerst",
            "Als CT die Bombe kurz antippen, um einen Gegner herauszulocken",
            "Gegen drei oder mehr bei vollem Kauf lieber die Waffe retten",
        ],
    ),
    (
        "positions",
        "Stellungen auf der CT-Seite",
        "Eine Stellung ist gut, wenn du Zeit gewinnst und wieder wegkommst.",
        &[
            "Zwei verschiedene Winkel nebeneinander sind besser als zwei gleiche",
            "Wechsle die Stellung nach jeder Runde, in der du dort gesehen wurdest",
            "Beim Angriff auf die andere Seite: erst Information, dann drehen",
            "Mehr als 1000 Einheiten Abstand heißt: Niemand kann dich rechtzeitig rächen",
        ],
    ),
    (
        "review",
        "Eigene Demos ansehen",
        "Zehn Minuten mit einer Frage bringen mehr als die ganze Demo.",
        &[
            "Nur die eigenen Tode ansehen, jeweils 10 Sekunden davor",
            "Bei jedem Tod fragen: Was wusste ich, und was hätte ich wissen können?",
            "Danach dieselbe Runde aus der Sicht des Gegners ansehen",
            "Ein Vorsatz fürs nächste Match, nicht fünf",
        ],
    ),
];

pub fn knowledge() -> Vec<Topic> {
    let shown = TOPICS.iter().map(|(id, title, text, points)| Topic {
        id: (*id).into(),
        title: (*title).into(),
        text: (*text).into(),
        points: points.iter().map(|point| (*point).into()).collect(),
    });
    shown.collect()
}
