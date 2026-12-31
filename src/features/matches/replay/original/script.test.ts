import { describe, expect, it } from 'vitest'
import { type Clip, type Motion, newPose, type Part, readMotion, type Rig, sample } from './motion'
import { type Deeds, loading, perform, playsOf, soundsIn } from './script'

const CALM: Deeds = { time: 0, drawn: 9, ammo: 30, reserve: 90, shot: null, load: null, stab: null, pin: null, plant: null, isSilenced: true }
const clip = (name: string, duration: number, sync: Clip['sync'] = []): Clip => ({ name, duration, frames: 2, isAdditive: false, speed: 0, cues: [], sync, parts: [] })
const motionOf = (...clips: Clip[]) => ({ clips: new Map(clips.map((each) => [each.name, each])) })
const told = (motion: Pick<Motion, 'clips'>, deeds: Partial<Deeds>) =>
  playsOf(motion, { ...CALM, ...deeds }).map(({ clip: { name }, time, weight }) => `${name}@${time.toFixed(2)}×${weight.toFixed(2)}`)

const RIFLE = motionOf(clip('draw', 1), clip('idle', 0), clip('shoot1', 0.8), clip('reload', 2.4), clip('shoot_empty', 0.8), clip('reload_empty', 3), clip('idle_slide_back', 0))
const NADE = motionOf(clip('draw', 1), clip('idle', 1), clip('pullpin', 1), clip('throwcharge_low', 1), clip('throwcharge_mid', 1), clip('throwcharge_high', 1), clip('throw_overhand', 0.8), clip('throw_underhand', 0.5))
const KNIFE = motionOf(clip('draw', 1), clip('idle1', 2), clip('light_miss1', 1.2), clip('light_miss2', 1.2), clip('heavy_backstab', 1.2))
const PAIR = motionOf(clip('draw', 1), clip('idle', 0), clip('shoot_left1', 0.8), clip('shoot_right1', 0.8), clip('shoot_leftlast', 0.8), clip('shoot_rightlast', 0.8), clip('idle_leftempty', 0), clip('idle_leftrightempty', 0))
const TUBE = clip('reload', 10, [['WPN_RELOAD_INTRO', 0, 0.2], ['WPN_RELOAD_LOOP', 0.2, 0.2], ['WPN_RELOAD_2SHELLS', 0.4, 0.2], ['WPN_RELOAD_1SHELL', 0.6, 0.2], ['WPN_RELOAD_OUTRO', 0.8, 0.2]])

describe('playsOf', () => {
  it('draws, then settles into the resting pose', () => {
    expect(told(RIFLE, { drawn: 0.5 })).toEqual(['draw@0.50×1.00'])
    expect(told(RIFLE, { drawn: 1.05 })).toEqual(['idle@0.00×1.00', 'draw@1.00×0.50'])
    expect(told(RIFLE, { drawn: 2 })).toEqual(['idle@0.00×1.00'])
  })

  it('restarts with every shot and holds the slide back on an empty gun', () => {
    expect(told(RIFLE, { shot: { since: 0.1, left: 12 } })).toEqual(['shoot1@0.10×1.00'])
    expect(told(RIFLE, { shot: { since: 0.1, left: 0 } })).toEqual(['shoot_empty@0.10×1.00'])
    expect(told(RIFLE, { ammo: 0, shot: { since: 5, left: 0 } })).toEqual(['idle_slide_back@0.00×1.00'])
  })

  it('reloads after the last shot and stops when a shot cuts in', () => {
    expect(told(RIFLE, { shot: { since: 0.75, left: 3 }, load: { since: 0.1, shells: 0, wasEmpty: false } })).toEqual(['idle@0.00×1.00', 'shoot1@0.75×0.50', 'reload@0.10×0.50'])
    expect(told(RIFLE, { load: { since: 1, shells: 0, wasEmpty: true } })).toEqual(['reload_empty@1.00×1.00'])
    expect(told(RIFLE, { shot: { since: 0.2, left: 3 }, load: { since: 1, shells: 0, wasEmpty: false } })).toEqual(['shoot1@0.20×1.00'])
    expect(told(RIFLE, { drawn: 0.4, load: { since: 1, shells: 0, wasEmpty: false } })).toEqual(['draw@0.40×1.00'])
  })

  it('pulls the pin, waits with the arm raised and throws as hard as the player did', () => {
    expect(told(NADE, { pin: { since: 0.3, power: 1, thrown: null } })).toEqual(['pullpin@0.30×1.00'])
    expect(told(NADE, { pin: { since: 5, power: 1, thrown: null } })).toEqual(['throwcharge_high@1.00×1.00'])
    expect(told(NADE, { pin: { since: 5, power: 0.5, thrown: null } })).toEqual(['throwcharge_mid@1.00×1.00'])
    expect(told(NADE, { pin: { since: 5, power: 0.5, thrown: 0.1 } })).toEqual(['throw_overhand@0.10×1.00'])
    expect(told(NADE, { pin: { since: 5, power: 0, thrown: 0.1 } })).toEqual(['throw_underhand@0.10×1.00'])
  })

  it('changes between slashes and knows a stab in the back', () => {
    expect(told(KNIFE, { stab: { since: 0.1, kind: 'light_miss', turn: 0 } })).toEqual(['light_miss1@0.10×1.00'])
    expect(told(KNIFE, { stab: { since: 0.1, kind: 'light_miss', turn: 1 } })).toEqual(['light_miss2@0.10×1.00'])
    expect(told(KNIFE, { stab: { since: 0.1, kind: 'heavy_backstab', turn: 1 } })).toEqual(['heavy_backstab@0.10×1.00'])
    expect(told(KNIFE, { time: 5 })).toEqual(['idle1@1.00×1.00'])
  })

  it('fires two pistols in turn until both are empty', () => {
    expect(told(PAIR, { shot: { since: 0, left: 29 } })).toEqual(['shoot_left1@0.00×1.00'])
    expect(told(PAIR, { shot: { since: 0, left: 28 } })).toEqual(['shoot_right1@0.00×1.00'])
    expect(told(PAIR, { shot: { since: 0, left: 1 } })).toEqual(['shoot_leftlast@0.00×1.00'])
    expect(told(PAIR, { ammo: 0 })).toEqual(['idle_leftrightempty@0.00×1.00'])
  })
})

it('loads as many shells as the player did', () => {
  const at = (since: number, shells: number) => Number(loading(TUBE, since, shells).at.toFixed(2))
  expect(loading(TUBE, 0, 4).long).toBeCloseTo(12)
  expect([at(1, 4), at(3, 4), at(5, 4), at(7, 4), at(9, 4), at(11, 4)]).toEqual([1, 3, 3, 5, 7, 9])
  expect([at(1, 1), at(3, 1), at(5, 1)]).toEqual([1, 7, 9])
})

it('reads a pack and blends between its frames', () => {
  const rig: Rig = { name: 'one', bones: ['root'], parents: [-1], rest: [[0, 0, 0, 0, 0, 0, 1]] }
  const head = JSON.stringify({ rigs: [rig], clips: [{ name: 'a', duration: 1, frames: 3, parts: [{ rig: 0, at: 0, scale: 0.01, moves: '3' }] }] })
  const text = new TextEncoder().encode(head.padEnd(Math.ceil(head.length / 4) * 4))
  const values = Int16Array.from([0, 0, 0, 1000, 0, 0, 2000, 0, 0, 0, 0, 0, 32767, 0, 0, 32767, 0, 0, 0, 32767, 0])
  const bytes = new Uint8Array(8 + text.length + values.byteLength)
  new DataView(bytes.buffer).setUint32(0, 0x314d4b53, true)
  new DataView(bytes.buffer).setUint32(4, text.length, true)
  bytes.set(text, 8)
  bytes.set(new Uint8Array(values.buffer), 8 + text.length)
  const motion = readMotion(bytes.buffer)
  const [pose, spare] = [newPose(rig), newPose(rig)]
  const a = motion.clips.get('a')!
  sample(motion, a, 0.25, pose)
  expect(pose[0]).toBeCloseTo(5)
  expect(pose[5]).toBeCloseTo(Math.SQRT1_2)
  perform(motion, [{ clip: a, time: 0, weight: 1 }, { clip: a, time: 1, weight: 0.5 }], pose, spare)
  expect(pose[0]).toBeCloseTo(10)
  expect((a.parts[0] as Part).starts[1]).toBe(9)
})

it('plays the sounds of a movement once, and those of a shell for every shell', () => {
  const heard = (moves: Clip, shells?: number) => {
    const all: string[] = []
    for (let since = 0; since < 14; since += 0.016) for (const name of soundsIn({ clip: moves, time: 0, weight: 1, since, shells }, 0.016)) all.push(`${name}@${since.toFixed(1)}`)
    return all
  }
  const rifle = { ...clip('reload', 2), cues: [[0, 'Sound', 'out'], [0.5, 'Sound', 'in'], [0.5, 'Foot', 'left']] } as Clip
  expect(heard(rifle)).toEqual(['out@0.0', 'in@1.0'])
  expect(heard(rifle, 0)).toEqual(['out@0.0', 'in@1.0'])
  const tube = { ...clip('reload', 10, [['WPN_RELOAD_INTRO', 0, 0.2], ['WPN_RELOAD_LOOP', 0.2, 0.2], ['WPN_RELOAD_OUTRO', 0.4, 0.6]]), cues: [[0.2, 'Sound', 'shell'], [0.5, 'Sound', 'pump']] } as Clip
  expect(heard(tube, 3)).toEqual(['shell@2.0', 'shell@4.0', 'shell@6.0', 'pump@9.0'])
})
