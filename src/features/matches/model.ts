import type { AreaScore } from '@/bindings/AreaScore'
import type { Category } from '@/bindings/Category'
import type { MatchCard } from '@/bindings/MatchCard'
import type { MatchDetails } from '@/bindings/MatchDetails'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchRound } from '@/bindings/MatchRound'
import type { MatchSide } from '@/bindings/MatchSide'

export const TICKS = 64
export const AREAS: Record<Category, string> = {
  aim: 'Zielen',
  positioning: 'Stellung',
  utility: 'Granaten',
  opening: 'Erster Kampf',
  clutch: 'Alleingang',
}
export const SIDE_NAMES: Record<MatchSide, string> = { t: 'T', ct: 'CT' }
export const SIDE_TEXT: Record<MatchSide, string> = { t: 'text-warn', ct: 'text-info' }
export const SIDE_FILL: Record<MatchSide, string> = { t: 'bg-warn', ct: 'bg-info' }
export const BUYS = { pistol: 'Pistolen', eco: 'Sparen', force: 'Halbkauf', full: 'Vollkauf' } as const
export const ENDS = { kills: 'Alle ausgeschaltet', exploded: 'Bombe explodiert', defused: 'Bombe entschärft', time: 'Zeit abgelaufen', other: 'Beendet' } as const
export const GRENADES = { smoke: 'Rauch', flash: 'Blend', he: 'Splitter', fire: 'Feuer', decoy: 'Köder' } as const

export type Outcome = 'won' | 'lost' | 'draw' | null

export const ownScore = ({ score, team }: Pick<MatchCard, 'score' | 'team'>): [number, number] => (team === 1 ? [score[1], score[0]] : score)

export function outcomeOf(card: Pick<MatchCard, 'score' | 'team'>): Outcome {
  if (card.team === null) return null
  const [own, other] = ownScore(card)
  return own === other ? 'draw' : own > other ? 'won' : 'lost'
}

export const placeName = (place: string) => place.replace('Topof', 'TopOf').replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, '$1$3 $2$4')

export const killsOf = (count: number) => `${count} ${count === 1 ? 'Kill' : 'Kills'}`
export const deathsOf = (count: number) => `${count} ${count === 1 ? 'Tod' : 'Tode'}`

export const secondOf = ({ live }: Pick<MatchRound, 'live'>, tick: number) => (tick - live) / TICKS

export function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

const NUMBERS = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 })
export const decimal = (value: number | null | undefined) => (value == null ? '–' : NUMBERS.format(value))
export function signed(value: number) {
  const text = decimal(Math.abs(value))
  return text === '0' ? text : `${value < 0 ? '−' : '+'}${text}`
}
export const measured = (value: number | null | undefined, unit: string) => (value == null ? '–' : `${NUMBERS.format(value)}${unit === '°' ? '' : unit && ' '}${unit}`)

export const toneOf = (score: number | null) => (score === null ? 'text-dim' : score >= 60 ? 'text-accent' : score >= 40 ? 'text-ink' : 'text-warn')

export const overall = (areas: AreaScore[]) => {
  const known = areas.flatMap(({ score }) => (score === null ? [] : [score]))
  return known.length ? known.reduce((sum, score) => sum + score, 0) / known.length : null
}

export const sideOf = (report: MatchReport, round: number, player: number): MatchSide =>
  report.rounds[round - 1]?.sides[report.players[player]!.team] ?? 't'

export interface Scene {
  round: number
  tick: number
  title: string
  text: string
  better: string | null
  good: boolean
  place: string
  player: number
  wrong: string[]
  fromAi: boolean
}

export function scenesOf({ report, lessons, review, card }: MatchDetails, player: number | null): Scene[] {
  const found = report.moments
    .filter((moment) => player === null || moment.player === player)
    .flatMap((moment): Scene[] => {
      const lesson = lessons.find(({ kind }) => kind === moment.kind)
      if (!lesson) return []
      return [{ ...lesson, round: moment.round, tick: moment.tick, text: lesson.why, place: placeName(moment.place), player: moment.player, fromAi: false }]
    })
  const noted = (player === card.me && review ? review.notes : []).flatMap((note): Scene[] => {
    const round = report.rounds[note.round - 1]
    if (!round || card.me === null) return []
    return [{ ...note, tick: round.live + note.second * TICKS, place: '', player: card.me, wrong: [], fromAi: true }]
  })
  return [...found, ...noted].sort((one, two) => one.round - two.round || one.tick - two.tick)
}

export const best = (cards: MatchCard[], of: (stats: NonNullable<MatchCard['stats']>) => number) =>
  cards.reduce<MatchCard | null>((top, card) => (card.stats && !card.reference && (!top || of(card.stats) > of(top.stats!)) ? card : top), null)
