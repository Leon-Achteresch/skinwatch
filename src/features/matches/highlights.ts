import type { MatchDetails } from '@/bindings/MatchDetails'
import type { MatchKill } from '@/bindings/MatchKill'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchRound } from '@/bindings/MatchRound'
import type { MomentKind } from '@/bindings/MomentKind'
import type { RoundPlayer } from '@/bindings/RoundPlayer'
import { clock, decimal, ENDS, killsOf, placeName, secondOf, TICKS } from './model'

const BEFORE_KILL = 5 * TICKS
const AFTER_KILL = 2 * TICKS
const CHAIN = 8 * TICKS
const BEFORE_CLUTCH = 3 * TICKS
const BEFORE_DEATH = 6 * TICKS
const AFTER_DEATH = 2 * TICKS
const BEFORE_FLASH = 4 * TICKS
const AFTER_NOTE = 3 * TICKS
const QUICK_SECONDS = 3
const METERS = 0.01905
const MANY = [0, 0, 15, 35, 60, 90]
const NAMES = ['', '', 'Doppelkill', 'Dreifachkill', 'Vierfachkill', 'Ass']
const NEUTER = new Set(['Messer', 'Zeus x27', 'R8 Revolver', 'Feuer', 'Köder'])
const LOST = 0.6
const LEAST = 20
const MOST = 5
const MOST_PATTERNS = 3
const STRONG = 0.15
const FAR_BEHIND = 0.25
const SLOW = { least: 0.3, before: 30, after: 18, ramp: 14 }

const REASONS: MomentKind[] = [
  'blindedByMate', 'reloadDeath', 'lostAdvantage', 'overpeek', 'untradedAlone', 'openingDeath', 'movingShots', 'slowReaction', 'highCrosshair', 'blindDeath', 'unusedUtility',
]

export interface Clip {
  round: number
  start: number
  end: number
  tick: number
  player: number
  good: boolean
  title: string
  fact: string
  change: number | null
  isWon: boolean
  weapon: string | null
  kills: readonly MatchKill[]
  text: string | null
  better: string | null
  also: readonly string[]
  reason: MomentKind | null
  fromAi: boolean
}

export interface Highlight extends Clip {
  score: number
}

export interface Pattern {
  reason: MomentKind
  title: string
  count: number
  change: number | null
  better: string
  clips: readonly Clip[]
}

const sum = <T>(all: readonly T[], of: (one: T) => number) => all.reduce((total, one) => total + of(one), 0)
const teamOf = (report: MatchReport, player: number) => report.players[player]!.team
const isWonBy = ({ winner, sides }: MatchRound, team: number) => winner === sides[team]
const killsIn = ({ kills }: MatchReport, { number, end }: MatchRound) => kills.filter(({ round, tick }) => round === number && tick <= end)
const whereOf = (kills: readonly MatchKill[]) => placeName(kills[0]?.place ?? '')
const listed = (parts: readonly (string | false)[]) => parts.filter(Boolean).join(', ')
const metersOf = ({ from, at }: MatchKill) => (from ? Math.hypot(from[0] - at[0], from[1] - at[1], from[2] - at[2]) * METERS : null)

function scoreOf(kills: readonly MatchKill[], { buy, clutch, clutchWon }: RoundPlayer, isClutch: boolean, isWon: boolean) {
  const [first, last] = [kills[0], kills.at(-1)]
  const isQuick = kills.length > 1 && (last!.tick - first!.tick) / TICKS <= QUICK_SECONDS
  const shots = sum(kills, ({ swing, headshot, wallbang, smoke, noScope, opening, trade }) =>
    100 * swing + (headshot ? 3 : 0) + (wallbang ? 8 : 0) + (smoke ? 6 : 0) + (noScope ? 8 : 0) + (opening ? 6 : 0) + (trade ? 3 : 0))
  const poor = !kills.length ? 0 : buy === 'eco' ? 12 : buy === 'force' ? 5 : 0
  const alone = isClutch ? (clutch ?? 0) * (clutchWon ? 20 : 5) : 0
  return (shots + MANY[Math.min(kills.length, MANY.length - 1)]! + (isQuick ? 10 : 0) + poor + alone) * (isWon ? 1 : LOST)
}

function clutchText(kills: readonly MatchKill[], { clutch, clutchWon }: RoundPlayer, reason: MatchRound['reason']) {
  const count = kills.length
  return {
    title: `1 gegen ${clutch} ${clutchWon ? 'gewonnen' : 'fast gedreht'}`,
    fact: count ? listed([`${killsOf(count)} allein`, whereOf(kills)]) : reason === 'exploded' || reason === 'defused' ? 'Ohne Kill, über die Bombe' : 'Ohne Kill',
  }
}

function killText(report: MatchReport, kills: readonly MatchKill[]) {
  const [first, last] = [kills[0]!, kills.at(-1)!]
  const { weapon } = first
  if (kills.length > 1) {
    const isSame = kills.every((kill) => kill.weapon === weapon)
    return {
      title: `${NAMES[Math.min(kills.length, NAMES.length - 1)]!} ${whereOf(kills)}`.trim(),
      fact: `${kills.length} Kills in ${decimal((last.tick - first.tick) / TICKS)} Sekunden${isSame ? ` mit ${NEUTER.has(weapon) ? 'dem' : 'der'} ${weapon}` : ''}`,
    }
  }
  const kinds: [boolean, string][] = [
    [first.opening, 'Erster Kill der Runde'], [first.wallbang, 'Durch die Wand'], [first.smoke, 'Durch den Rauch'], [first.noScope, 'Ohne Zielfernrohr'], [first.trade, 'Mitspieler gerächt'],
  ]
  const far = metersOf(first)
  return {
    title: kinds.find(([is]) => is)?.[1] ?? 'Wichtiger Kill',
    fact: listed([weapon, first.headshot && 'Kopfschuss', whereOf(kills), `${far === null ? '' : `${Math.round(far)} m `}gegen ${report.players[first.victim]!.name}`]),
  }
}

function clipsOf(report: MatchReport, player: number): Highlight[] {
  const team = teamOf(report, player)
  return report.rounds.flatMap((round) => {
    const own = round.players.find((each) => each.player === player)
    if (!own) return []
    const kills = killsIn(report, round)
    const mine = kills.filter(({ killer, victim }) => killer === player && teamOf(report, victim) !== team)
    const alone = own.clutch ? kills.findLast(({ victim }) => victim !== player && teamOf(report, victim) === team)?.tick ?? round.live : Infinity
    const late = mine.filter(({ tick }) => tick >= alone)
    const isClutch = own.clutch !== null && (own.clutchWon || late.length >= 2)
    const isWon = isWonBy(round, team)
    const make = (group: readonly MatchKill[], start: number, end: number, isAlone: boolean): Highlight => ({
      ...(isAlone ? clutchText(group, own, round.reason) : killText(report, group)),
      round: round.number, player, isWon, kills: group, good: true, text: null, better: null, also: [], reason: null, fromAi: false,
      start: Math.max(start, round.live), end: Math.min(end, round.end), tick: group[0]?.tick ?? alone,
      change: group.length ? sum(group, ({ swing }) => swing) : null,
      weapon: group[0]?.weapon ?? null,
      score: scoreOf(group, own, isAlone, isWon),
    })
    const groups: MatchKill[][] = []
    for (const kill of isClutch ? mine.filter(({ tick }) => tick < alone) : mine) {
      const last = groups.at(-1)
      if (last && kill.tick - last.at(-1)!.tick <= CHAIN) last.push(kill)
      else groups.push([kill])
    }
    const found = groups.map((group) => make(group, group[0]!.tick - BEFORE_KILL, group.at(-1)!.tick + AFTER_KILL, false))
    return isClutch ? [...found, make(late, alone - BEFORE_CLUTCH, round.end, true)] : found
  })
}

export function highlightsOf(report: MatchReport, player: number | null): Highlight[] {
  const all = player === null ? report.players.flatMap((_, each) => clipsOf(report, each)) : clipsOf(report, player)
  return all.filter(({ score }) => score >= LEAST).sort((one, two) => two.score - one.score).slice(0, MOST)
}

export function bestRound({ rounds }: MatchReport, player: number): RoundPlayer & { number: number } | null {
  const own = rounds.flatMap(({ number, players }) => players.filter((each) => each.player === player).map((each) => ({ ...each, number })))
  return own.sort((one, two) => two.kills - one.kills || two.impact - one.impact)[0] ?? null
}

function isHopeless(report: MatchReport, round: MatchRound, { victim, tick }: MatchKill) {
  const gone = new Set(killsIn(report, round).filter((kill) => kill.tick < tick).map((kill) => kill.victim))
  const left = (isMate: boolean) => round.players.filter(({ player }) => player !== victim && !gone.has(player) && (teamOf(report, player) === teamOf(report, victim)) === isMate).length
  return left(true) === 0 && left(false) >= 2
}

export function mistakesOf({ report, lessons }: Pick<MatchDetails, 'report' | 'lessons'>, player: number): Clip[] {
  const lessonOf = (kind: MomentKind) => lessons.find((lesson) => lesson.kind === kind)
  const own = report.moments.filter((moment) => moment.player === player)
  const deaths = report.kills.flatMap((kill): Clip[] => {
    const round = report.rounds[kill.round - 1]
    if (kill.victim !== player || !round || kill.tick > round.end || isHopeless(report, round, kill)) return []
    const kinds = own.filter((moment) => moment.round === kill.round && moment.tick === kill.tick).map(({ kind }) => kind)
    const [first, ...rest] = REASONS.filter((kind) => kinds.includes(kind)).map(lessonOf).filter((lesson) => lesson !== undefined)
    if (!first) return []
    const by = kill.killer === null || kill.killer === player ? null : report.players[kill.killer]!.name
    return [{
      round: kill.round, player, tick: kill.tick, start: Math.max(kill.tick - BEFORE_DEATH, round.live), end: Math.min(kill.tick + AFTER_DEATH, round.end),
      good: false, title: first.title, fact: listed([by ? `${kill.weapon} von ${by}` : kill.weapon, whereOf([kill])]),
      change: -kill.swing, isWon: isWonBy(round, teamOf(report, player)), weapon: kill.weapon, kills: [kill],
      text: first.why, better: first.better, also: rest.map(({ title }) => title), reason: first.kind, fromAi: false,
    }]
  })
  const flash = lessonOf('teamFlash')
  const flashes = [...new Set(own.flatMap(({ kind, tick }) => (kind === 'teamFlash' ? [tick] : [])))].flatMap((tick): Clip[] => {
    const hit = own.filter((moment) => moment.kind === 'teamFlash' && moment.tick === tick)
    const round = report.rounds[hit[0]!.round - 1]
    if (!flash || !round) return []
    return [{
      round: round.number, player, tick, start: Math.max(tick - BEFORE_FLASH, round.live), end: Math.min(tick + AFTER_NOTE, round.end),
      good: false, title: hit.length === 1 ? flash.title : `${hit.length} ${flash.title}`, fact: placeName(hit[0]!.place), change: null, isWon: isWonBy(round, teamOf(report, player)),
      weapon: 'Blendgranate', kills: [], text: flash.why, better: flash.better, also: [], reason: 'teamFlash', fromAi: false,
    }]
  })
  return [...deaths.sort((one, two) => one.change! - two.change!), ...flashes]
}

export function patternsOf({ report, lessons }: Pick<MatchDetails, 'report' | 'lessons'>, player: number, mistakes: readonly Clip[]): Pattern[] {
  const costly = REASONS.flatMap((reason): Pattern[] => {
    const clips = mistakes.filter((clip) => clip.reason === reason)
    return clips.length < 2 ? [] : [{ reason, title: clips[0]!.title, count: clips.length, change: sum(clips, ({ change }) => change ?? 0), better: clips[0]!.better!, clips }]
  }).sort((one, two) => one.change! - two.change!)
  const missed = report.moments.filter(({ kind, player: by }) => kind === 'missedTrade' && by === player)
  const lesson = lessons.find(({ kind }) => kind === 'missedTrade')
  const clips = missed.flatMap(({ round, tick, place }): Clip[] => {
    const at = report.rounds[round - 1]
    if (!at || !lesson) return []
    return [{
      round, player, tick, start: Math.max(tick - BEFORE_DEATH, at.live), end: Math.min(tick + AFTER_NOTE, at.end), good: false, title: lesson.title, fact: placeName(place), change: null,
      isWon: isWonBy(at, teamOf(report, player)), weapon: null, kills: [], text: lesson.why, better: lesson.better, also: [], reason: 'missedTrade', fromAi: false,
    }]
  })
  const all: Pattern[] = lesson && clips.length > 1 ? [...costly, { reason: 'missedTrade', title: lesson.title, count: clips.length, change: null, better: lesson.better, clips }] : costly
  return all.slice(0, MOST_PATTERNS)
}

export function notesOf({ report, review, card }: MatchDetails): Clip[] {
  return (review?.notes ?? []).flatMap(({ round: number, second, title, text, better, good }): Clip[] => {
    const round = report.rounds[number - 1]
    if (!round || card.me === null) return []
    const tick = round.live + second * TICKS
    return [{
      round: number, player: card.me, tick, start: Math.max(tick - BEFORE_DEATH, round.live), end: Math.min(tick + AFTER_NOTE, round.end), good, title, fact: '', change: null,
      isWon: isWonBy(round, teamOf(report, card.me)), weapon: null, kills: [], text, better, also: [], reason: null, fromAi: true,
    }]
  })
}

const momentOf = ({ kills, tick }: Clip) => kills.at(-1)?.tick ?? tick

export function tempoAt(clip: Clip, tick: number) {
  const moment = momentOf(clip)
  const away = tick < moment ? moment - SLOW.before - tick : tick - moment - SLOW.after
  return SLOW.least + (1 - SLOW.least) * Math.min(1, Math.max(0, away / SLOW.ramp))
}

export const foesOf = ({ good, kills, player }: Clip) => kills.flatMap(({ killer, victim }) => (good ? [victim] : killer === null || killer === player ? [] : [killer]))

export interface Verdict {
  text: string
  tick: number | null
  isTurned: boolean
  own: 'carried' | 'cost' | null
  by: 'me' | 'foe' | null
}

export function verdictOf(report: MatchReport, round: MatchRound, me: number | null): Verdict {
  const chances = round.chances.filter(([tick]) => tick <= round.end).map(([tick, t]): [number, number] => [tick, round.winner === 't' ? t : 1 - t])
  const running = chances.slice(0, -1)
  const behind = running.findLastIndex(([, chance]) => chance <= 0.5)
  const tick = behind < 0 ? null : chances[behind + 1]![0]
  const impact = round.players.find(({ player }) => player === me)?.impact ?? 0
  const own = impact >= STRONG ? 'carried' : impact <= -STRONG ? 'cost' : null
  const isTurned = running.some(([, chance]) => chance <= FAR_BEHIND)
  const lead = me === null ? 'Der Sieger lag' : 'Ihr lagt'
  const where = me === null || isWonBy(round, teamOf(report, me)) ? 'vorn' : 'hinten'
  if (tick === null) return { text: running.length ? `${lead} von Anfang an ${where}` : ENDS[round.reason], tick, isTurned, own, by: null }
  const kill = killsIn(report, round).find((each) => each.tick === tick && each.killer !== null)
  const at = clock(secondOf(round, tick))
  const text = kill
    ? `Gekippt bei ${at}: ${report.players[kill.killer!]!.name} tötet ${report.players[kill.victim]!.name}`
    : tick === round.planted || round.reason === 'exploded' ? 'Gekippt durch die Bombe' : tick === chances.at(-1)![0] && round.reason !== 'kills' ? `Gekippt am Ende: ${ENDS[round.reason]}` : `Gekippt bei ${at}`
  return { text, tick, isTurned, own, by: kill && me !== null ? (kill.killer === me ? 'me' : kill.victim === me ? 'foe' : null) : null }
}

export const percent = (change: number, isSure = true) => {
  const whole = Math.min(99, Math.round(Math.abs(change) * 100))
  return `${isSure ? '' : '≈ '}${change < 0 ? '−' : '+'}${whole} %`
}
