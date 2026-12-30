import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { MatchKill } from '@/bindings/MatchKill'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchRound } from '@/bindings/MatchRound'
import { type Flight, poseAt, type Recording } from '../decode'
import { ALIVE, recordingOf, type Sketch } from '../testing'
import { newDyes } from '../world/shading'
import { ARM, bodyOf, BONES, dye, FORE } from './body'
import { bouncesOf, Cues } from './cues'
import { beepAt, beepSince, isTraced } from './effects'
import { fallen, simulate } from './fall'
import { factsOf, GUN_NAMES, heldOf, isKnown, isPaintable, modelOf } from './guns'
import { Pace } from './pace'
import { standing } from './posture'
import { loft } from './sculpt'
import { familyOf } from './steel'
import { ordersFor } from './sound'
import { overview } from './stage'
import { lastBefore, Story } from './story'
import { waveOf } from './synth'

const FROM = 640
const kill = (part: Partial<MatchKill>) => ({ round: 1, tick: FROM + 400, killer: 0, victim: 1, assister: null, weapon: 'AK-47', headshot: true, ...part }) as MatchKill
const round = (part: Partial<MatchRound>) => ({ number: 1, start: FROM, live: FROM, end: FROM + 700, winner: 't', reason: 'kills', sides: ['t', 'ct'], planted: null, ...part }) as MatchRound

const storyOf = (sketch: Partial<Sketch>, rounds = [round({})], kills = [kill({})]) =>
  new Story(recordingOf(sketch), { players: [{ team: 0, name: 'eins' }, { team: 1, name: 'zwei' }], rounds, kills } as unknown as MatchReport)

const poses = (recording: Recording, tick: number) => [0, 1].map((player) => poseAt(recording, 0, player, tick))

const heard = (story: Story, from: number, to: number, ear = new Vector3()) => {
  const cues = new Cues(story)
  const all = []
  for (let tick = from; tick <= to; tick += 2) all.push(...cues.next(0, tick, poses(story.recording, tick), ear, null).map((cue) => ({ ...cue, tick })))
  return all
}

describe('the story of a round', () => {
  it('finds the last event before a moment', () => {
    expect([5, 10, 25, 40].map((tick) => lastBefore([10, 20, 30], tick))).toEqual([-1, 0, 1, 2])
  })

  it('knows how long a player lived', () => {
    const story = storyOf({ frameAt: (_, player, frame) => ({ flags: player && frame > 100 ? 0 : ALIVE }) })
    expect(story.spanOf(0, 0)).toEqual([FROM, Infinity])
    expect(story.spanOf(0, 1)).toEqual([FROM, FROM + 400])
  })

  it('follows the bomb from hand to ground to the place it was planted', () => {
    const frameAt: Sketch['frameAt'] = (_, player, frame) => ({ x: player * 500 + frame, flags: ALIVE + ((player === 0 && frame < 20) || (player === 1 && frame >= 40 && frame < 100) ? 8 : 0) })
    const story = storyOf({ frameAt }, [round({ planted: FROM + 400, reason: 'exploded' })])
    expect(story.bombIn(0, FROM + 40)).toEqual({ kind: 'carried', player: 0 })
    expect(story.bombIn(0, FROM + 120)).toMatchObject({ kind: 'dropped' })
    expect(story.bombIn(0, FROM + 300)).toEqual({ kind: 'carried', player: 1 })
    expect(story.bombIn(0, FROM + 460)).toMatchObject({ kind: 'planted', since: 60, isOver: false })
    expect(story.bombIn(0, FROM + 720)).toMatchObject({ isOver: true })
  })

  it('tells who defuses since when and whether the kit helps', () => {
    const story = storyOf({ frameAt: (_, player, frame) => ({ flags: ALIVE + (player === 1 && frame >= 50 ? 16 + 32 : 0) }) })
    expect(story.defusingIn(0, FROM + 100)).toBeNull()
    expect(story.defusingIn(0, FROM + 260)).toEqual({ player: 1, since: 60, hasKit: true })
  })

  it('does not let a dead player defuse on', () => {
    const story = storyOf({ frameAt: (_, player, frame) => ({ flags: player ? ALIVE + (frame >= 60 ? 16 : 0) : 16 + (frame < 40 ? ALIVE : 0) }) })
    expect(story.defusingIn(0, FROM + 100)).toMatchObject({ player: 0 })
    expect(story.defusingIn(0, FROM + 200)).toBeNull()
    expect(story.defusingIn(0, FROM + 280)).toEqual({ player: 1, since: 40, hasKit: false })
  })

  it('has no pose for a missing player and the first one for a late player', () => {
    const story = storyOf({ frameAt: (_, player, frame) => ({ x: frame * 2, flags: !player && frame >= 3 ? ALIVE : 0 }) })
    expect(story.poseOf(0, 1, FROM + 100)).toBeNull()
    expect(story.poseOf(0, 0, FROM)).toMatchObject({ alive: true, x: 6 })
  })

  it('knows what a player holds in the next seconds, but not later or after death', () => {
    const frameAt: Sketch['frameAt'] = (_, player, frame) => ({ weapon: frame >= 60 ? 1 : 0, flags: player && frame >= 40 ? 0 : ALIVE })
    const story = storyOf({ frameAt, rounds: [{ from: FROM, frames: 300 }] })
    const held = (player: number, tick: number) => [...new Set(story.soon(0, player, tick).map(({ weapon }) => weapon))]
    expect(held(0, FROM)).toEqual(['AK-47', 'M4A1-S'])
    expect(held(0, FROM + 60 * 4)).toEqual(['M4A1-S'])
    expect(held(1, FROM)).toEqual(['AK-47'])
    expect(held(1, FROM + 400)).toEqual([])
    const late = storyOf({ frameAt: (_, __, frame) => ({ weapon: frame >= 140 ? 1 : 0 }), rounds: [{ from: FROM, frames: 300 }] })
    expect(late.soon(0, 0, FROM).map(({ weapon }) => weapon)).not.toContain('M4A1-S')
  })

  it('counts a spray and forgets it after a break', () => {
    const story = storyOf({ shots: [700, 706, 713, 719, 800].map((tick) => [tick, 0]) })
    expect([700, 720, 800].map((tick) => story.spray(0, tick, 6.4))).toEqual([0, 3, 0])
  })
})

describe('sounds', () => {
  it('come once per event, in order, with the weapon that was fired', () => {
    const story = storyOf({ shots: [[660, 0], [667, 0]], reloads: [[680, 0]] })
    const own = heard(story, FROM, FROM + 260).filter(({ player }) => player === 0)
    expect(own.map(({ sound }) => sound)).toEqual(['shot', 'shot', 'magOut', 'magIn', 'rack'])
    expect(own[0]!.weapon).toBe('AK-47')
  })

  it('stay silent after a jump and tell nothing twice', () => {
    const story = storyOf({ shots: [[700, 0]] })
    const cues = new Cues(story)
    const at = (tick: number) => cues.next(0, tick, poses(story.recording, tick), new Vector3(), null).length
    expect([at(698), at(702), at(702), at(690), at(695), at(1_200)]).toEqual([0, 1, 0, 0, 0, 0])
  })

  it('of steps are heard only when a player runs', () => {
    const walk = (pace: number) => heard(storyOf({ frameAt: (_, player, frame) => ({ x: player ? 0 : frame * pace }) }), FROM + 40, FROM + 340).filter(({ sound }) => sound === 'step').length
    expect(walk(15)).toBeGreaterThan(8)
    expect(walk(6)).toBe(0)
  })

  it('of the bomb get faster until it explodes', () => {
    const gaps = Array.from({ length: 30 }, (_, index) => beepAt(index + 1) - beepAt(index))
    expect(gaps.every((gap, index) => index === 0 || gap <= gaps[index - 1]!)).toBe(true)
    expect(beepSince(beepAt(4) + 3)).toBeCloseTo(3)
    const frameAt: Sketch['frameAt'] = (_, player) => ({ flags: ALIVE + (player ? 0 : 8) })
    const all = heard(storyOf({ frameAt }, [round({ planted: FROM + 100, end: FROM + 600, reason: 'exploded' })], []), FROM, FROM + 700).filter(({ player }) => player === null)
    expect(all[0]!.sound).toBe('armed')
    expect(all.filter(({ sound }) => sound === 'beep').length).toBeGreaterThan(5)
    expect(all.at(-1)!.sound).toBe('blast')
  })

  it('of a grenade follow its bounces', () => {
    const path: Flight['path'] = [[700, 0, 0, 60], [708, 80, 0, 70], [716, 160, 0, 40], [724, 240, 0, 5], [732, 260, 0, 30], [740, 280, 0, 6]]
    const flight: Flight = { kind: 'he', by: 0, path, burst: 760, until: null }
    expect(bouncesOf(flight).map(([tick]) => tick)).toEqual([724])
    expect(heard(storyOf({ grenades: [flight] }), 690, 780).map(({ sound }) => sound)).toEqual(['throw', 'bounce', 'he'])
  })

  it('are never broken or too loud', () => {
    for (const order of structuredClone(ordersFor(GUN_NAMES))) {
      const wave = waveOf(order, 8_000)
      const loudest = wave.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
      expect(loudest).toBeGreaterThan(0.8)
      expect(loudest).toBeLessThanOrEqual(1)
      expect(Math.abs(wave.at(-1)!)).toBeLessThan(0.02)
    }
  })
})

describe('a player', () => {
  it('stands on the feet and falls to the ground when hit', () => {
    const recording = recordingOf({ frameAt: () => ({ z: 100 }) })
    const pose = poseAt(recording, 0, 0, 700)!
    const doing = { facts: factsOf('AK-47'), sinceShot: Infinity, reload: null, throwing: null, stab: null }
    const upright = standing(pose, doing, null)
    expect(upright.at.head.z - 100).toBeGreaterThan(55)
    const fall = simulate(upright, 700, new Vector3(), new Vector3(1, 0, 0), true, 100, null)
    const lying = fallen(fall, 900)
    expect(lying.at.head.z - 100).toBeLessThan(20)
    expect(lying.at.head.z).toBeGreaterThan(99)
    const edge = simulate(upright, 700, new Vector3(), new Vector3(1, 0, 0), true, fall.gun.from.z - 0.4, null)
    expect(fallen(edge, 900).gun.elements.every(Number.isFinite)).toBe(true)
  })

  it('keeps the head on the neck and the gun within reach however steep the look is', () => {
    const recording = recordingOf({ frameAt: () => ({ z: 100 }) })
    const pose = poseAt(recording, 0, 0, 700)!
    for (const weapon of ['AK-47', 'Desert Eagle', 'Messer', 'Rauchgranate']) for (const pitch of [-89, -45, 0, 45, 89]) for (const throwing of [null, 0.5, 1]) {
      const { at } = standing({ ...pose, pitch, weapon }, { facts: factsOf(weapon), sinceShot: 0, reload: null, throwing, stab: null }, null)
      expect(at.head.distanceTo(at.neck)).toBeCloseTo(Math.hypot(2, 5.8))
      expect(at.head.z).toBeGreaterThan(at.neck.z)
      expect(at.wristR.distanceTo(at.shoulderR)).toBeLessThan(ARM + FORE)
    }
  })

  it('wears the colours of the real gloves and else those of the side', () => {
    const dyes = newDyes()
    const seen = () => dyes.uDyes.value.map((color) => `#${color.getHexString()}`)
    dye(dyes, 'ct', { name: 'Sport Gloves', colors: ['#b9615d', '#be927a'], wear: 0, seed: 1 })
    expect(seen()).toEqual(['#b9615d', '#be927a', '#b9615d', '#b9615d'])
    dye(dyes, 't', null)
    const [glove, , patch] = seen()
    expect([glove, patch]).toEqual(['#372f27', '#372f27'])
  })
})

describe('the picture', () => {
  it('gets coarser only while that makes it faster', () => {
    const seen: number[] = []
    const pace = new Pace(() => seen.push(+(pace.look.share + (pace.look.hasExtras ? 1 : 0)).toFixed(2)))
    const run = (ms: number, frames = 50) => Array.from({ length: frames }, () => pace.note(ms))
    run(12)
    run(16, 45)
    run(140, 5)
    run(250, 200)
    expect(seen).toEqual([])
    run(40)
    run(30)
    run(29.5, 100)
    expect(seen).toEqual([1.85, 1.72, 0.72, 1.85])
    run(60, 200)
    expect(seen).toHaveLength(4)
  })
})

it.each([1.9, 1, 0.46])('the view from above shows everyone at a width of %s', (aspect) => {
  const seen = [[1_300, -160], [1_240, -300], [-1_800, -2_000], [-1_650, -1_800], [900, 900]].map(([x, y]) => ({ x, y, z: -160 }) as NonNullable<ReturnType<typeof poseAt>>)
  const { middle, eye } = overview(seen, 42, aspect)
  const camera = new PerspectiveCamera(42, aspect, 1, 50_000)
  camera.up.set(0, 0, 1)
  camera.position.copy(eye)
  camera.lookAt(middle)
  camera.updateMatrixWorld()
  const places = seen.map(({ x, y, z }) => new Vector3(x, y, z).project(camera))
  for (const { x, y } of places) {
    expect(Math.abs(x)).toBeLessThanOrEqual(0.801)
    expect(y).toBeLessThanOrEqual(0.661)
    expect(y).toBeGreaterThanOrEqual(-0.721)
  }
})

describe('figures', () => {
  it('lofts a tube whose sides face outward in both directions', () => {
    for (const ends of [[0, 4], [4, 0]]) {
      const spots = loft(ends.map((x) => ({ at: [x, 0, 0], half: [1, 1], paint: [0xffffff, 1, 0] })), { sides: 8 }).getAttribute('position')
      expect(spots.count).toBe(32 * 3)
      for (let at = 0; at < 16 * 3; at += 3) {
        const [a, b, c] = [0, 1, 2].map((corner) => new Vector3().fromBufferAttribute(spots, at + corner)) as [Vector3, Vector3, Vector3]
        const out = b.clone().sub(a).cross(c.clone().sub(a))
        expect(out.dot(a.clone().add(b).add(c).setX(0))).toBeGreaterThan(0)
      }
    }
  })

  it('keeps every outfit light and bound to real bones', () => {
    for (const side of ['t', 'ct'] as const) for (const helmet of [false, true]) {
      const body = bodyOf({ side, helmet, isMe: false })
      const [bones, weights] = [body.getAttribute('skinIndex'), body.getAttribute('skinWeight')]
      expect(body.getAttribute('position').count / 3).toBeLessThan(6600)
      for (let vertex = 0; vertex < bones.count; vertex += 7) {
        expect(Math.max(bones.getX(vertex), bones.getY(vertex))).toBeLessThan(BONES.length)
        expect(weights.getX(vertex) + weights.getY(vertex)).toBeCloseTo(1)
      }
    }
  })
})

describe('weapons', () => {
  const KNIVES = ['Bayonet', 'M9 Bayonet', 'Karambit', 'Butterfly Knife', 'Flip Knife', 'Gut Knife', 'Huntsman Knife', 'Falchion Knife', 'Bowie Knife', 'Shadow Daggers', 'Navaja Knife', 'Stiletto Knife', 'Talon Knife', 'Ursus Knife', 'Nomad Knife', 'Skeleton Knife', 'Survival Knife', 'Paracord Knife', 'Classic Knife', 'Kukri Knife']
  const partsOf = (name: string) => Object.values(modelOf(name)).filter((part) => part !== null)

  it('know every kind of knife and hold it like one', () => {
    for (const name of [...KNIVES, 'Messer']) expect([name, isKnown(name), factsOf(name).hold]).toEqual([name, true, 'knife'])
  })

  it('show the real knife of a player but never change a gun', () => {
    const skin = { weapon: 'Karambit', item: 507, paint: 38, seed: 1, wear: 0.1 }
    expect(heldOf({ weapon: 'Messer', skin })).toBe('Karambit')
    expect(heldOf({ weapon: 'Messer', skin: { ...skin, weapon: 'Neues Messer' } })).toBe('Messer')
    expect(heldOf({ weapon: 'Messer', skin: null })).toBe('Messer')
    expect(heldOf({ weapon: 'AK-47', skin })).toBe('AK-47')
  })

  it('stay small enough to draw and are built the same way in every part', () => {
    for (const name of GUN_NAMES) {
      const parts = partsOf(name)
      const triangles = parts.reduce((sum, part) => sum + part.getAttribute('position').count / 3, 0)
      expect([name, triangles > 0 && triangles <= 12_000]).toEqual([name, true])
      for (const part of parts) expect([name, Object.keys(part.attributes).sort()]).toEqual([name, ['color', 'finish', 'normal', 'paint', 'position']])
    }
  })

  it('have places for the paint of a skin', () => {
    for (const name of GUN_NAMES.filter(isPaintable)) {
      const painted = partsOf(name).some((part) => (part.getAttribute('paint').array as Float32Array).some((zone) => zone > 0))
      expect([name, painted]).toEqual([name, true])
    }
  })

  it('choose the pattern of a skin from its name and else from its number', () => {
    expect(familyOf('AK-47 | Redline (Field-Tested)', 3, false)).toBe('stripes')
    expect(familyOf('Karambit | Doppler (Factory New)', 3, true)).toBe('swirl')
    expect(familyOf('Bayonet', 3, true)).toBe('fade')
    expect(familyOf('M4A4 | X', 8, false)).toBe(familyOf('M4A4 | X', 2, false))
  })
})

describe('isTraced', () => {
  it('shows every third bullet of rifles, every bullet of the slow guns and none with a silencer', () => {
    const seen = (weapon: string) => [0, 1, 2, 3].filter((order) => isTraced(factsOf(weapon), order)).join('')
    expect(['AK-47', 'FAMAS', 'MP9', 'UMP-45'].map(seen)).toEqual(['03', '03', '03', '03'])
    expect(['AWP', 'Glock-18', 'Nova', 'Negev', 'SCAR-20'].map(seen)).toEqual(['0123', '0123', '0123', '0123', '0123'])
    expect(['MP5-SD', 'USP-S'].map(seen)).toEqual(['', ''])
  })
})
