import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import type { MatchKill } from '@/bindings/MatchKill'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchRound } from '@/bindings/MatchRound'
import { type Flight, type Pose, poseAt } from '../decode'
import { Story } from '../stage/story'
import { recordingOf, type Sketch } from '../testing'
import type { Layer } from '../world/moods'
import { Score } from './score'
import { levelAt, type SoundBook } from './voices'

const FROM = 640
const ITEMS: Record<string, string> = { 'AK-47': 'weapon_ak47', 'M4A1-S': 'weapon_m4a1_silencer', Bombe: 'weapon_c4' }
const DRAW = 'ak.draw'
const BOOK = {
  sounds: { 'player.death': { files: [], volume: 1, pitch: 1, up: 60 } }, packs: {},
  guns: { weapon_ak47: { rounds: 30, sounds: { shot: 'ak.single', low: 'low' } }, weapon_m4a1_silencer: { rounds: 20, sounds: { shot: 'm4.single', quiet: 'm4.silenced', low: 'low' } } },
  moves: { weapon_ak47: { draw: { duration: 1, cues: [[0.5, DRAW]] }, reload: { duration: 2, cues: [[0.25, 'ak.out'], [0.75, 'ak.in']] } } },
} as unknown as SoundBook

function heard(sketch: Partial<Sketch>, round: Partial<MatchRound> = {}, { to = FROM + 760, own = 0 as number | null, layer = 'concrete' as Layer, kills = [] as Partial<MatchKill>[] } = {}) {
  const shown = { number: 1, start: FROM, live: FROM, end: FROM + 9_000, winner: 't', reason: 'kills', sides: ['t', 'ct'], planted: null, site: null, ...round }
  const story = new Story(recordingOf(sketch), { players: [{ team: 0 }, { team: 1 }], rounds: [shown], kills } as unknown as MatchReport)
  const score = new Score(story, BOOK, { itemOf: ({ weapon }: Pose) => ITEMS[weapon] ?? null, itemBy: () => null, layerAt: () => layer })
  const all: { sound: string; player: number | null; tick: number; at: Vector3 | null }[] = []
  const loops = new Set<string>()
  for (let tick = FROM; tick <= to; tick += 2) {
    const next = score.next(0, tick, [0, 1].map((player) => poseAt(story.recording, 0, player, tick)), own, new Vector3(), null)
    all.push(...next.notes.map((note) => ({ ...note, tick: tick - FROM })))
    for (const { sound } of next.loops) loops.add(sound)
  }
  return { all, names: all.map(({ sound }) => sound).filter((name) => name !== DRAW), loops: [...loops] }
}

it('plays the shot of the gun, quiet with the silencer on, and the warning of a low magazine', () => {
  expect(heard({ shots: [[FROM + 200, 0]], frameAt: (_, player) => ({ weapon: player ? 0 : 1 }) }).names).toEqual(['m4.silenced'])
  expect(heard({ shots: [[FROM + 200, 0]], frameAt: (_, player, frame) => ({ ammo: player || frame <= 50 ? 7 : 6 }) }).names).toEqual(['ak.single', 'low'])
})

it('hears the hands at the moment the movement tells', () => {
  expect(heard({ reloads: [[FROM + 200, 0]] }).all.map(({ sound, tick }) => [sound, tick])).toEqual([[DRAW, 32], [DRAW, 32], ['ak.out', 232], ['ak.in', 296]])
})

it('steps on what lies under the feet and sneaks in silence', () => {
  const steps = (pace: number, layer: Layer) => new Set(heard({ frameAt: (_, player, frame) => ({ x: player ? 0 : frame * pace }) }, {}, { layer }).names)
  expect(steps(14, 'boards')).toEqual(new Set(['t_wood.stepleft', 'gear.t']))
  expect(steps(14, 'cobbles')).toEqual(new Set(['t_concrete.stepleft', 'gear.t']))
  expect(steps(6, 'boards')).toEqual(new Set())
})

it('tells a hit apart by armour, head, death and who listens', () => {
  const hit = (own: number | null, armor: number, isHead = false, isDead = false) =>
    heard({ hurts: [[FROM + 100, 0, 1, 30, isHead]], frameAt: () => ({ armor }) }, {}, { own, to: FROM + 110, kills: isDead ? [{ round: 1, tick: FROM + 100, victim: 1, headshot: isHead }] : [] }).names
  expect(hit(0, 100)).toEqual(['player.damagebodyarmor.attackerfeedback'])
  expect(hit(1, 0)).toEqual(['player.damagebody.victim'])
  expect(hit(null, 100, true, true)).toEqual(['player.deathheadshotarmor.onlooker'])
  expect(hit(0, 0, false, true)).toEqual(['player.deathbody.attackerfeedback', 'player.death'])
})

it('beeps, warns and blows up like the bomb of the game', () => {
  const planted = FROM + 40
  const { all } = heard({ rounds: [{ from: FROM, frames: 900 }], frameAt: (_, player) => ({ flags: player ? 1 : 9 }) }, { planted, end: planted + 41 * 64, reason: 'exploded', site: 'B' }, { to: planted + 42 * 64 })
  const told = all.filter(({ sound }) => sound !== DRAW)
  const seconds = (name: string) => told.filter(({ sound }) => sound === name).map(({ tick }) => (tick + FROM - planted) / 64)
  expect(told.slice(0, 2).map(({ sound }) => sound)).toEqual(['c4.plant', 'event.bombplanted'])
  expect([seconds('c4.explodewarning'), seconds('c4.explodetriggertrip'), seconds('c4.explode')]).toEqual([[39], [40], [41]])
  expect(seconds('c4.plantsoundb')[0]).toBeCloseTo(1, 1)
  expect(Math.min(...seconds('c4.plantsoundb_10sec'))).toBeGreaterThan(30)
  expect(Math.max(...seconds('c4.plantsoundb_10sec'))).toBeLessThan(39)
  expect(told.at(-1)!.sound).toBe('c4.shockwave.boom')
})

it('lets a bottle fly, burn and go out', () => {
  const flight: Flight = { kind: 'fire', by: 1, path: [[FROM + 100, 0, 0, 60], [FROM + 140, 400, 0, 0]], burst: FROM + 140, until: FROM + 600 }
  const { names, loops } = heard({ grenades: [flight] })
  expect(names).toEqual(['incgrenade.start', 'inferno.fire.ignite', 'inferno.fadeout'])
  expect(loops).toEqual(['incgrenade.throw.loop', 'inferno.loop'])
})

it('follows the volume curves of the game', () => {
  const curve = [[30, 1, 0, 0], [130, 0.5, 0, 0], [230, 0, 0, 0]] as const
  expect([0, 30, 80, 130, 230, 900].map((far) => levelAt(curve, far))).toEqual([1, 1, 0.75, 0.5, 0, 0])
  expect(levelAt([[0, 1, -0.01, -0.01], [100, 0, -0.01, -0.01]], 25)).toBeCloseTo(0.75)
  expect(levelAt(undefined, 500)).toBe(1)
})
