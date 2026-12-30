import type { GrenadeKind } from '@/bindings/GrenadeKind'
import type { Lesson } from '@/bindings/Lesson'
import type { Lineup } from '@/bindings/Lineup'
import type { MapFacts } from '@/bindings/MapFacts'
import type { MatchCard } from '@/bindings/MatchCard'
import type { MatchDetails } from '@/bindings/MatchDetails'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchSide } from '@/bindings/MatchSide'
import type { PlayerStats } from '@/bindings/PlayerStats'
import type { Pros } from '@/bindings/Pros'
import type { Topic } from '@/bindings/Topic'
import type { Training } from '@/bindings/Training'
import type { AppError, Commands, MatchLoading } from './api'

const NAMES = ['Du', 'Nordlicht', 'Bäcker', 'Pixel', 'Moritz B', 'Sturm', 'Kiesel', 'Falke', 'Lampe', 'Otter']
const PLACES = ['', 'Mid', 'BombsiteA', 'BombsiteB', 'Palace', 'Connector']
const ROUNDS = 20
const ROUND_TICKS = 6_000
const DAY = 86_400_000
const DUELS = 4
const BEST_ROUND = 4
const SWING = 0.12
const WEAPONS = ['AK-47', 'M4A1-S', 'AWP', 'Desert Eagle']
const KINDS: GrenadeKind[] = ['smoke', 'flash', 'he', 'fire']

const LESSONS: Lesson[] = [
  { kind: 'untradedAlone', good: false, title: 'Allein gestorben', why: 'Kein Mitspieler war nah genug, um dich zu rächen.', better: 'Warte, bis ein Mitspieler höchstens zwei Sekunden hinter dir ist.', wrong: ['Schneller allein vorlaufen.', 'Die Waffe wegstecken und rennen.'] },
  { kind: 'movingShots', good: false, title: 'Im Laufen geschossen', why: 'Im Laufen streuen die Kugeln stark.', better: 'Tipp kurz die Gegentaste und schieß erst im Stehen.', wrong: ['Weiterlaufen und länger schießen.', 'Beim Schießen springen.'] },
  { kind: 'multiKill', good: true, title: 'Drei Kills in einer Runde', why: 'Du hast die Runde fast allein entschieden.', better: 'Merk dir die Stellung.', wrong: [] },
]

const duelsOf = (round: number) =>
  Array.from({ length: DUELS }, (_, order) => {
    const seed = round * 7 + order
    const killer = round === BEST_ROUND ? 0 : seed % 10
    return { seed, killer, victim: round === BEST_ROUND ? 5 + order : killer < 5 ? 5 + (seed % 5) : seed % 5, tick: 600 + order * 400 }
  })

const chancesOf = (sides: [MatchSide, MatchSide], index: number): [number, number][] => {
  let chance = 0.5
  return [
    [index * ROUND_TICKS + 1_000, chance],
    ...duelsOf(index + 1).map(({ killer, tick }): [number, number] => {
      chance += sides[killer < 5 ? 0 : 1] === 't' ? SWING : -SWING
      return [index * ROUND_TICKS + 1_000 + tick, chance]
    }),
  ]
}

const spot = (seed: number): [number, number, number] => [((seed * 733) % 3_000) - 2_100, ((seed * 419) % 2_600) - 2_000, -160]

function statsOf(kills: number, deaths: number, seed: number): PlayerStats {
  return {
    rounds: ROUNDS, kills, deaths, assists: seed % 7, headshots: Math.round(kills * 0.45), damage: kills * 98, adr: (kills * 98) / ROUNDS, kast: 60 + (seed % 20), impact: (kills - deaths) / 2,
    multiKills: [3, 1, 0, 0], openingKills: seed % 4, openingDeaths: (seed + 2) % 4, tradeKills: 2, tradeChances: 6, tradedDeaths: 3, tradeableDeaths: 7, clutches: 2, clutchesWon: seed % 2,
    shots: 300, hits: 60, accuracy: 20, accuracySpotted: 31, headAccuracy: 19, sprayAccuracy: 34, counterStrafing: 71, crosshairDegrees: 8.4, timeToDamageMs: 610,
    flashes: 9, enemiesFlashed: 5, matesFlashed: 2, blindSeconds: 9.5, flashAssists: 1, heGrenades: 6, heDamage: 48, fires: 5, fireDamage: 36, smokes: 8, utilityLost: 310, mateDistance: 620, bombPlants: 1, bombDefuses: 0,
  }
}

function reportOf(id: string, map: string, lostFrom: number): MatchReport {
  const sidesOf = (index: number): [MatchSide, MatchSide] => (index < 12 ? ['t', 'ct'] : ['ct', 't'])
  const score: [number, number] = [0, 0]
  const rounds = Array.from({ length: ROUNDS }, (_, index) => {
    const team = index % 5 < lostFrom ? 0 : 1
    score[team] += 1
    const live = index * ROUND_TICKS + 1_000
    return {
      number: index + 1, start: index * ROUND_TICKS, live, end: live + 4_500, winner: sidesOf(index)[team], reason: 'kills' as const, sides: sidesOf(index), score: [...score] as [number, number],
      planted: null, site: null, chances: chancesOf(sidesOf(index), index),
      players: NAMES.map((_, player) => ({ player, equipment: 3_000 + ((player * 700 + index * 300) % 2_500), buy: 'full' as const, kills: duelsOf(index + 1).filter(({ killer }) => killer === player).length, damage: 60, survived: player % 3 === 0, kast: true, impact: duelsOf(index + 1).reduce((sum, { killer, victim }) => sum + (killer === player ? SWING : victim === player ? -SWING : 0), 0), clutch: null, clutchWon: false, path: [] })),
    }
  })
  const kills = rounds.flatMap(({ number, live }) =>
    duelsOf(number).map(({ seed, killer, victim, tick }, order) => {
      return {
        round: number, tick: live + tick, killer, victim, assister: null, flashAssist: false, weapon: WEAPONS[seed % 4]!, headshot: seed % 2 === 0, wallbang: false, smoke: false, blind: false, noScope: false,
        opening: order === 0, trade: false, traded: false, swing: SWING, place: PLACES[1 + (seed % 5)]!, from: spot(seed), at: spot(seed + 40),
      }
    }),
  )
  const count = (player: number, who: 'killer' | 'victim') => kills.filter((kill) => kill[who] === player).length
  return {
    version: 1, id, map, server: null, seconds: 2_100, score, rounds, kills, places: PLACES,
    players: NAMES.map((name, player) => {
      const stats = statsOf(count(player, 'killer'), count(player, 'victim'), player + 3)
      const half = { rounds: 10, kills: Math.floor(stats.kills / 2), deaths: Math.floor(stats.deaths / 2), adr: stats.adr, impact: stats.impact }
      return { steamId: String(player + 1), name, team: player < 5 ? 0 : 1, rank: null, rankChange: null, stats, sides: [half, half], weapons: [{ name: 'AK-47', kills: stats.kills, headshots: 2, shots: 200, hits: 40, damage: stats.damage }] }
    }),
    moments: kills.filter(({ killer, victim, round }) => victim === 0 || (killer === 0 && round === BEST_ROUND)).map(({ round, tick, victim }) => ({ kind: LESSONS[victim ? 2 : round % 3 ? 0 : 1]!.kind, player: 0, round, tick, place: 'Mid', value: null, other: null })),
    grenades: rounds.flatMap(({ number, live }) =>
      KINDS.map((kind, order) => ({ round: number, tick: live + 400 + order * 200, player: (number + order) % 10, kind, from: spot(number + order), yaw: 40, pitch: -20, jumps: false, runs: false, to: spot(number + order + 60), fromPlace: 1, toPlace: 2, enemies: 0, mates: 0, damage: 0 })),
    ),
  }
}

const AREAS: MatchCard['areas'] = [
  { category: 'aim', score: 58 },
  { category: 'positioning', score: 41 },
  { category: 'utility', score: 34 },
  { category: 'opening', score: 66 },
  { category: 'clutch', score: 52 },
]

function cardOf(report: MatchReport, playedAt: number): MatchCard {
  return {
    id: report.id, map: report.map, playedAt, addedAt: playedAt, seconds: report.seconds, me: 0, names: NAMES, score: report.score, team: 0, stats: report.players[0]!.stats, rank: 14_250, rankChange: 120,
    areas: AREAS, hasReplay: false, reviewed: false, reference: false, title: null,
  }
}

const TRAINING: Training = {
  matches: 3,
  areas: [
    {
      category: 'aim', label: 'Zielen', score: 58,
      measures: [
        { id: 'crosshair', label: 'Fadenkreuz-Abstand', explained: 'So weit musst du zielen, wenn ein Gegner auftaucht.', unit: '°', value: 8.4, score: 48, usual: 8, pro: 4, lowerIsBetter: true },
        { id: 'time_to_damage', label: 'Zeit bis zum Treffer', explained: 'Vom ersten Blick bis zum ersten Treffer.', unit: 'ms', value: 610, score: 55, usual: 650, pro: 345, lowerIsBetter: true },
      ],
    },
    { category: 'positioning', label: 'Stellung', score: 41, measures: [{ id: 'traded_deaths', label: 'Gerächte Tode', explained: 'Wie oft dich ein Mitspieler rächt.', unit: '%', value: 14, score: 41, usual: 17, pro: 21, lowerIsBetter: false }] },
    { category: 'utility', label: 'Granaten', score: 34, measures: [{ id: 'utility_lost', label: 'Ungenutzte Granaten', explained: 'Wert der Granaten, mit denen du stirbst.', unit: '$', value: 310, score: 34, usual: 300, pro: 250, lowerIsBetter: true }] },
  ],
  focus: [
    { id: 'utility_lost', label: 'Granaten vor dem Tod werfen', value: 310, goal: 250, unit: '$', lowerIsBetter: true, why: 'Jede Granate im Rucksack fehlt deinem Team.', drills: ['Wirf in jeder Runde eine Granate, bevor du den ersten Zweikampf suchst.'], examples: [{ matchId: 'demo-1', round: 3, tick: 14_900, kind: 'unusedUtility' }] },
  ],
}

const TOPICS: Topic[] = [
  { id: 'trading', title: 'Zu zweit statt allein', text: 'Wer allein stirbt, verliert die Runde öfter.', points: ['Bleib so nah, dass du deinen Mitspieler in zwei Sekunden rächen kannst.'] },
  { id: 'economy', title: 'Geld', text: 'Kauft zusammen oder spart zusammen.', points: ['Nach einer Niederlage bekommst du 1400 bis 3400 $.'] },
]

const lineup = (seed: number, kind: GrenadeKind, side: MatchSide): Lineup => ({
  kind, side, from: spot(seed), yaw: 30, pitch: -24, jumps: seed % 2 === 0, runs: false, to: spot(seed + 50), fromPlace: 'Mid', toPlace: 'BombsiteA', thrown: 12, players: 6, matches: 4, second: 14, won: 58, enemies: 0, damage: 0,
})

const factsOf = (map: string): MapFacts => ({
  map, matches: 5, rounds: 110, ctRounds: 52, planted: 55, wonAfterPlant: 74, wonAfterFirstKill: 71, firstKillSecond: 28, siteA: 55, grenadesPerRound: 19.5,
  places: (['t', 'ct'] as const).flatMap((side) => PLACES.slice(1).map((place, index) => ({ place, side, time: 900 - index * 130, kills: 20, deaths: 18 }))),
  lineups: [lineup(3, 'smoke', 't'), lineup(8, 'flash', 't'), lineup(13, 'fire', 'ct')],
})

const MAPS = ['de_mirage', 'de_inferno', 'de_nuke']
const PROS: Pros = { matches: 15, players: 40, events: ['Beispielturnier'], source: 'Beispieldaten', measures: [], maps: MAPS.map(factsOf) }

type MatchCommands =
  | 'list_matches' | 'save_match' | 'get_match' | 'get_replay' | 'remove_match' | 'set_match_player' | 'get_training' | 'save_match_review' | 'study_map' | 'pro_values' | 'match_knowledge' | 'load_steam_matches'
  | 'match_loading' | 'start_match_loading' | 'stop_match_loading'

export function mockMatches({ now, empty, changed }: { now: number; empty: boolean; changed: () => void }): { [K in MatchCommands]: (args: Commands[K]['args']) => Commands[K]['result'] } {
  const missing = () => ({ code: 'not_found', message: 'Dieses Match gibt es nicht mehr.' }) satisfies AppError
  const replays = new Map<string, string>()
  let loading: MatchLoading = { available: true, active: false, loading: false, since: null, lookedAt: null, loaded: 0, problem: null, matches: 60, replays: 15 }
  let games: MatchDetails[] = empty
    ? []
    : MAPS.map((map, index) => {
        const report = reportOf(`demo-${index + 1}`, map, 3 - (index % 2))
        return { card: cardOf(report, now - (index + 1) * DAY), report, training: null, review: null, lessons: LESSONS }
      })
  const find = (id: string) => {
    const game = games.find(({ card }) => card.id === id)
    if (!game) throw missing()
    return game
  }
  const change = (id: string, part: Partial<MatchCard>, review = find(id).review) => {
    games = games.map((game) => (game.card.id === id ? { ...game, card: { ...game.card, ...part }, review } : game))
    changed()
    return find(id).card
  }
  return {
    list_matches: () => games.map(({ card }) => card),
    save_match: ({ match: { report, replay, playedAt, reference, title } }) => {
      const card = { ...cardOf(report, playedAt ?? now), reference, title, me: null, team: null, stats: null, areas: [], hasReplay: !!replay }
      if (replay) replays.set(report.id, replay)
      games = [{ card, report, training: null, review: null, lessons: LESSONS }, ...games.filter((game) => game.card.id !== report.id)]
      changed()
      return card
    },
    get_match: ({ id }) => structuredClone(find(id)),
    get_replay: ({ id }) => {
      const replay = replays.get(id)
      if (!replay) throw missing()
      return replay
    },
    remove_match: ({ id }) => {
      games = games.filter(({ card }) => card.id !== id)
      changed()
      return null
    },
    set_match_player: ({ id, player }) => {
      const chosen = player === null ? undefined : find(id).report.players[player]
      return change(id, { me: player, team: chosen?.team ?? null, stats: chosen?.stats ?? null, areas: chosen ? AREAS : [] })
    },
    get_training: () => (games.length ? TRAINING : { matches: 0, areas: [], focus: [] }),
    save_match_review: ({ id, review }) => change(id, { reviewed: true }, { ...review, at: now }),
    study_map: ({ map }) => ({ map, matches: 1, rounds: ROUNDS, places: factsOf(map).places.map((use) => ({ ...use, time: use.time * 0.8 })), lineups: [], pro: factsOf(map), known: [0] }),
    pro_values: () => PROS,
    match_knowledge: () => TOPICS,
    load_steam_matches: () => ({ found: games.length, loaded: 0, failed: 0 }),
    match_loading: () => loading,
    start_match_loading: ({ access }) => {
      if (!/^\w{4}-\w{5}-\w{4}$/.test(access)) throw { code: 'invalid_access', message: 'Der Zugangscode hat die Form ABCD-12345-EFGH.' } satisfies AppError
      return (loading = { ...loading, active: true, since: now, lookedAt: now })
    },
    stop_match_loading: () => (loading = { ...loading, active: false, since: null, lookedAt: null }),
  }
}
