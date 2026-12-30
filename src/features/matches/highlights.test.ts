import { expect, test } from 'vitest'
import type { Lesson } from '@/bindings/Lesson'
import type { MatchDetails } from '@/bindings/MatchDetails'
import type { MatchKill } from '@/bindings/MatchKill'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchRound } from '@/bindings/MatchRound'
import type { Moment } from '@/bindings/Moment'
import type { RoundPlayer } from '@/bindings/RoundPlayer'
import { bestRound, foesOf, highlightsOf, mistakesOf, notesOf, patternsOf, percent, tempoAt, verdictOf } from './highlights'

const LIVE = 1_000
const END = 9_000
const ME = 0
const NAMES = ['Ich', 'Anna', 'Ben', 'Cem', 'Dora', 'Enno', 'Fee', 'Gus', 'Hatice', 'Ivo']

const lesson = (kind: Lesson['kind'], title: string): Lesson => ({ kind, good: false, title, why: `${title}, darum.`, better: `${title} vermeiden.`, wrong: [] })
const LESSONS = [lesson('untradedAlone', 'Allein gestorben'), lesson('openingDeath', 'Ersten Zweikampf verloren'), lesson('teamFlash', 'Mitspieler geblendet'), lesson('missedTrade', 'Mitspieler nicht gerächt')]

const kill = (second: number, killer: number | null, victim: number, more: Partial<MatchKill> = {}): MatchKill => ({
  round: 1, tick: LIVE + second * 64, killer, victim, assister: null, flashAssist: false, weapon: 'AK-47', headshot: false, wallbang: false, smoke: false, blind: false, noScope: false, opening: false, trade: false, traded: false,
  swing: 0.2, place: 'TopofMid', from: [0, 0, 0], at: [525, 0, 0], ...more,
})

const player = (index: number, more: Partial<RoundPlayer> = {}): RoundPlayer => ({
  player: index, equipment: 4_000, buy: 'full', kills: 0, damage: 0, survived: true, kast: true, impact: 0, clutch: null, clutchWon: false, path: [], ...more,
})

const round = (number: number, me: Partial<RoundPlayer> = {}, more: Partial<MatchRound> = {}): MatchRound => ({
  number, start: 0, live: LIVE, end: END, winner: 't', reason: 'kills', sides: ['t', 'ct'], score: [number, 0], planted: null, site: null, chances: [], players: NAMES.map((_, index) => player(index, index === ME ? me : {})), ...more,
})

const reportOf = (rounds: MatchRound[], kills: MatchKill[], moments: Moment[] = []) =>
  ({ rounds, kills, moments, players: NAMES.map((name, index) => ({ name, team: index < 5 ? 0 : 1 })) }) as unknown as MatchReport

const detailsOf = (report: MatchReport, more: Partial<MatchDetails> = {}) => ({ report, lessons: LESSONS, review: null, card: { me: ME }, ...more }) as unknown as MatchDetails
const moment = (kind: Moment['kind'], second: number, number = 1): Moment => ({ kind, player: ME, round: number, tick: LIVE + second * 64, place: 'TopofMid', value: null, other: null })

test('kills close together become one highlight, a team kill never does', () => {
  const kills = [kill(20, ME, 5, { headshot: true }), kill(22, ME, 6), kill(40, ME, 7), kill(41, ME, 1)]
  const [first, ...rest] = highlightsOf(reportOf([round(1)], kills), ME)
  expect(first).toMatchObject({ title: 'Doppelkill Top Of Mid', fact: '2 Kills in 2 Sekunden mit der AK-47', round: 1, isWon: true, good: true, start: LIVE + 15 * 64, end: LIVE + 24 * 64 })
  expect(first!.change).toBeCloseTo(0.4)
  expect(rest.map(({ title, fact }) => [title, fact])).toEqual([['Wichtiger Kill', 'AK-47, Top Of Mid, 10 m gegen Gus']])
})

test('one against many counts from the moment the last mate died', () => {
  const kills = [kill(10, 5, 1), kill(12, 6, 2), kill(14, 7, 3), kill(16, 5, 4), kill(30, ME, 5), kill(50, ME, 6)]
  const [first] = highlightsOf(reportOf([round(1, { clutch: 2, clutchWon: true })], kills), ME)
  expect(first).toMatchObject({ title: '1 gegen 2 gewonnen', fact: '2 Kills allein, Top Of Mid', start: LIVE + 13 * 64, end: END })
})

test('a lost round makes the same kills worth less', () => {
  const kills = [kill(20, ME, 5), kill(22, ME, 6)]
  const [won] = highlightsOf(reportOf([round(1)], kills), ME)
  const [lost] = highlightsOf(reportOf([round(1, {}, { winner: 'ct' })], kills), ME)
  expect(lost!.score).toBeCloseTo(won!.score * 0.6)
})

test('small things are no highlight, then the best round is named', () => {
  const report = reportOf([round(1), round(2, { kills: 1 })], [kill(20, ME, 5, { round: 2, swing: 0.05 })])
  expect(highlightsOf(report, ME)).toEqual([])
  expect(bestRound(report, ME)).toMatchObject({ number: 2, kills: 1 })
})

test('without an own player the best scenes of everybody are shown', () => {
  const report = reportOf([round(1)], [kill(20, 5, 1), kill(22, 5, 2), kill(30, ME, 5, { opening: true })])
  expect(highlightsOf(report, null).map(({ player: by }) => by)).toEqual([5, ME])
})

test('a death is told once with its most important reason', () => {
  const report = reportOf([round(1)], [kill(20, 5, ME, { swing: 0.35 })], [moment('openingDeath', 20), moment('untradedAlone', 20)])
  expect(mistakesOf(detailsOf(report), ME)).toMatchObject([{ title: 'Allein gestorben', also: ['Ersten Zweikampf verloren'], fact: 'AK-47 von Enno, Top Of Mid', change: -0.35, better: 'Allein gestorben vermeiden.', good: false }])
})

test('a hopeless last death is no mistake', () => {
  const kills = [kill(5, 5, 1), kill(6, 5, 2), kill(7, 5, 3), kill(8, 5, 4), kill(20, 6, ME)]
  expect(mistakesOf(detailsOf(reportOf([round(1)], kills, [moment('untradedAlone', 20)])), ME)).toEqual([])
})

test('one flash that hits two mates is one scene without a price', () => {
  const report = reportOf([round(1)], [], [moment('teamFlash', 20), moment('teamFlash', 20)])
  expect(mistakesOf(detailsOf(report), ME)).toMatchObject([{ title: '2 Mitspieler geblendet', change: null }])
})

test('what happens again and again is added up', () => {
  const rounds = [round(1), round(2), round(3)]
  const kills = rounds.map(({ number }) => kill(20, 5, ME, { round: number, swing: 0.3 }))
  const details = detailsOf(reportOf(rounds, kills, [...rounds.map(({ number }) => moment('untradedAlone', 20, number)), moment('missedTrade', 10), moment('missedTrade', 12)]))
  const patterns = patternsOf(details, ME, mistakesOf(details, ME))
  expect(patterns).toMatchObject([{ title: 'Allein gestorben', count: 3 }, { title: 'Mitspieler nicht gerächt', count: 2, change: null }])
  expect(patterns[0]!.change).toBeCloseTo(-0.9)
})

test('notes of the assistant become scenes', () => {
  const review = { summary: 'Gut', drills: [], author: null, at: 0, notes: [{ round: 1, second: 10, title: 'Zu früh', text: 'Warte.', better: null, good: false }, { round: 9, second: 1, title: 'Fehlt', text: '', better: null, good: true }] }
  expect(notesOf(detailsOf(reportOf([round(1)], []), { review }))).toMatchObject([{ title: 'Zu früh', round: 1, tick: LIVE + 640, fromAi: true, good: false }])
})

test('a round tells when it turned and who did it', () => {
  const kills = [kill(20, 5, 1), kill(30, ME, 5), kill(40, ME, 6)]
  const chances: [number, number][] = [[LIVE, 0.5], [LIVE + 20 * 64, 0.2], [LIVE + 30 * 64, 0.45], [LIVE + 40 * 64, 0.8], [END, 1]]
  const turned = round(1, { impact: 0.6 }, { chances })
  expect(verdictOf(reportOf([turned], kills), turned, ME)).toEqual({ text: 'Gekippt bei 0:40: Ich tötet Fee', tick: LIVE + 40 * 64, isTurned: true, own: 'carried', by: 'me' })
  const clear = round(1, { impact: -0.2 }, { winner: 'ct', chances: [[LIVE, 0.4], [LIVE + 640, 0.2], [END, 0]] })
  expect(verdictOf(reportOf([clear], []), clear, ME)).toEqual({ text: 'Ihr lagt von Anfang an hinten', tick: null, isTurned: false, own: 'cost', by: null })
  expect(verdictOf(reportOf([clear], []), clear, null).text).toBe('Der Sieger lag von Anfang an vorn')
})

test('changes are whole and never reach a hundred', () => {
  expect([percent(0.432), percent(-0.651, false), percent(1.4)]).toEqual(['+43 %', '≈ −65 %', '+99 %'])
})

test('the deciding moment runs slowly, everything around it at full speed', () => {
  const [clip] = highlightsOf(reportOf([round(1)], [kill(20, ME, 5), kill(22, ME, 6)]), ME)
  const moment = LIVE + 22 * 64
  expect(tempoAt(clip!, moment)).toBeCloseTo(0.3)
  expect(tempoAt(clip!, moment - 28)).toBeCloseTo(0.3)
  expect(tempoAt(clip!, moment - 80)).toBe(1)
  expect(tempoAt(clip!, moment + 80)).toBe(1)
  expect(foesOf(clip!)).toEqual([5, 6])
})

test('a mistake points at the one who shot', () => {
  const report = reportOf([round(1, { survived: false })], [kill(20, 5, ME)], [moment('untradedAlone', 20)])
  expect(foesOf(mistakesOf(detailsOf(report), ME)[0]!)).toEqual([5])
})
