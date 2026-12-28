interface PatternInfo {
  text: string
  matters: boolean
}

const PATTERNS: [RegExp, PatternInfo][] = [
  [/^(Gamma )?Doppler/, { matters: true, text: 'Hier zählt die Phase. Jede Phase hat eigene Farben und einen eigenen Preis.' }],
  [/^Case Hardened$/, { matters: true, text: 'Je mehr Blau das Muster zeigt, desto teurer. Fast ganz blaue heißen „Blue Gem“.' }],
  [/^Heat Treated$/, { matters: true, text: 'Je mehr Blau das Muster zeigt, desto teurer.' }],
  [
    /^Marble Fade$/,
    { matters: true, text: 'Das Muster verteilt Rot, Blau und Gelb. Fast ohne Gelb heißt es „Fire & Ice“. Teurer ist das vor allem bei Karambit, Bajonett und Gut Knife.' },
  ],
  [/^Fade$/, { matters: true, text: 'Das Muster bestimmt, wie viel Farbe zu sehen ist. Mehr Farbe kostet mehr.' }],
  [/^Crimson Web$/, { matters: true, text: 'Das Muster bestimmt, wo die Netze sitzen. Ganze Netze in der Mitte sind begehrt.' }],
  [/^Slaughter$/, { matters: false, text: 'Das Muster bestimmt die Formen. Sammler suchen Herz oder Diamant, im Preis merkt man das kaum.' }],
]

const ORDINARY: PatternInfo = {
  matters: false,
  text: 'Das Muster verschiebt hier nur das Bild. Für den Preis zählt vor allem der Zustand.',
}

export const patternOf = (title: string): PatternInfo => PATTERNS.find(([finish]) => finish.test(title))?.[1] ?? ORDINARY
