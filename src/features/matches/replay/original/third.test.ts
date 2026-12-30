import { BufferGeometry, Matrix4, MeshBasicMaterial } from 'three'
import { describe, expect, it } from 'vitest'
import { Actor } from './actor'
import { type Clip, type Motion, type Pose, type Rig, STRIDE } from './motion'
import type { Deeds } from './script'
import { beats, heading, reach, Stand } from './third'
import type { Dressed } from './wardrobe'

const rig: Rig = { name: 'arm', bones: ['upper', 'lower', 'hand'], parents: [-1, 0, 1], rest: [] }
const arm = (): Pose => new Float32Array([0, 0, 0, 0, 0, 0, 1, 10, 0, 0, 0, 0, 0, 1, 10, 8, 0, 0, 0, 0, 1])
const placeOf = (pose: Pose, bone: number) => [...pose.subarray(bone * STRIDE, bone * STRIDE + 3)]
const apart = (pose: Pose, one: number, two: number) => Math.hypot(...placeOf(pose, one).map((value, axis) => value - placeOf(pose, two)[axis]!))
const empty = { clips: new Map() } as unknown as Motion

describe('heading', () => {
  it('picks the two neighbouring directions and their share', () => {
    expect(heading(1, 0, 8)).toEqual([0, 1, 0])
    expect(heading(0, 1, 8)).toEqual([2, 3, 0])
    const [from, to, share] = heading(1, -0.4142, 8)
    expect([from, to]).toEqual([7, 0])
    expect(share).toBeCloseTo(0.5, 2)
  })
})

describe('reach', () => {
  it('puts the hand on a target within reach and keeps the bone lengths', () => {
    const pose = arm()
    reach(pose, rig, [0, 1, 2], [6, 3, 9], null, 1)
    placeOf(pose, 2).forEach((value, axis) => expect(value).toBeCloseTo([6, 3, 9][axis]!, 3))
    expect(apart(pose, 0, 1)).toBeCloseTo(10, 3)
    expect(apart(pose, 1, 2)).toBeCloseTo(8, 3)
  })

  it('stretches towards a target that is too far away', () => {
    const pose = arm()
    reach(pose, rig, [0, 1, 2], [0, 0, 40], null, 1)
    expect(placeOf(pose, 2)[2]).toBeCloseTo(17.99, 1)
    expect(apart(pose, 0, 1)).toBeCloseTo(10, 3)
  })

  it('leaves the arm alone without weight', () => {
    const pose = arm()
    reach(pose, rig, [0, 1, 2], [6, 3, 9], null, 0)
    expect([...pose]).toEqual([...arm()])
  })
})

describe('beats', () => {
  it('steps faster when running than when standing and never goes back', () => {
    const still = beats(empty, [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], 64)
    const fast = beats(empty, [0, 4, 8, 12], [0, 0, 0, 0], [0, 0, 0, 0], 64)
    expect(still[3]).toBeCloseTo(3 / 64 / 0.7333, 4)
    expect(fast[3]).toBeGreaterThanOrEqual(still[3]!)
    expect([...fast]).toEqual([...fast].sort((one, two) => one - two))
  })
})

type Places = number[][]

const LIMBS = ['root_motion', 'pelvis', 'spine_0', 'arm_upper_R', 'arm_lower_R', 'hand_R', 'arm_upper_L', 'arm_lower_L', 'hand_L', 'wpnPivot', 'wpn', 'wpnHand_R', 'wpnHand_L']
const STANDING: Places = [[0, 0, 0], [0, 0, 36], [0, 0, 6], [0, -7, 16], [8, 0, 0], [8, 0, 0], [0, 7, 16], [8, 0, 0], [8, 0, 0], [0, 0, 58], [16, 0, 0], [0, -7, 0], [0, 7, 0]]
const limbs: Rig = { name: 'body', bones: LIMBS, parents: [-1, 0, 1, 2, 3, 4, 2, 6, 7, 0, 9, 10, 10], rest: STANDING.map((place) => [...place, 0, 0, 0, 1]) }
const pair: Rig = { name: 'pair', bones: ['weapon', 'weapon_hand_l'], parents: [-1, 0], rest: [[0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 0, 0, 0, 1]] }
const CALM: Deeds = { time: 0, drawn: 9, ammo: 30, reserve: 90, shot: null, load: null, stab: null, pin: null, plant: null, isSilenced: false }
const RESTING = { ahead: 0, left: 0, duck: 0, beat: 0, time: 0, pitch: 0, air: null, landed: null, dead: null, defusing: null, blind: 0, hurt: null, ground: null }

function motionOf(rigs: Rig[], clips: (Partial<Clip> & { name: string; places: Places[] })[]): Motion {
  const values: number[] = []
  const read = clips.map(({ places, ...clip }): Clip => ({
    duration: 0, frames: 1, isAdditive: false, speed: 0, cues: [], sync: [], ...clip,
    parts: places.map((bones, part) => ({
      rig: rigs[part]!, scale: 1, moves: '0'.repeat(bones.length),
      starts: Int32Array.from(bones.flatMap((place) => {
        const at = values.push(...place, 0, 0, 0, 32767) - STRIDE
        return [at, at + 3]
      })),
    })),
  }))
  return { rigs, clips: new Map(read.map((clip) => [clip.name, clip])), values: Int16Array.from(values) }
}

describe('Stand', () => {
  const nothing = LIMBS.map(() => [0, 0, 0])
  const moves = {
    kind: 'pistol' as const, shared: null, set: motionOf([limbs], [{ name: 'idle', places: [STANDING] }]),
    own: motionOf([limbs, pair], [
      { name: 'idle', isAdditive: true, places: [nothing, [[0, 0, 0], [0, 6, 0]]] },
      { name: 'idle_crouch', isAdditive: true, places: [nothing, [[0, 0, 0], [0, 2, 0]]] },
      { name: 'reload', duration: 1, sync: [['WPN_RELOAD_INTRO', 0, 0.25], ['WPN_RELOAD_LOOP', 0.25, 0.25], ['WPN_RELOAD_OUTRO', 0.5, 0.5]], places: [STANDING, [[0, 0, 0], [0, 9, 0]]] },
    ]),
  }
  const sideOf = (duck: number, deeds: Partial<Deeds> = {}) => {
    const stand = new Stand()
    const world = stand.pose(moves, { ...RESTING, duck }, { ...CALM, ...deeds })
    return placeOf(world, stand.names.indexOf('weapon_hand_l'))[1]! - placeOf(world, stand.names.indexOf('wpn'))[1]!
  }

  it('puts the second pistol where the resting pose has it, also halfway into a crouch', () => {
    expect(sideOf(0)).toBeCloseTo(6, 3)
    expect(sideOf(0.5)).toBeCloseTo(4, 3)
    expect(sideOf(1)).toBeCloseTo(2, 3)
  })

  it('keeps loading shell by shell for longer than the clip itself lasts', () => {
    const load = { shells: 4, wasEmpty: false }
    expect(sideOf(0, { load: { ...load, since: 1.4 } })).toBeCloseTo(9, 3)
    expect(sideOf(0, { load: { ...load, since: 1.8 } })).toBeCloseTo(6, 3)
  })
})

describe('Actor', () => {
  const dressed = (): Dressed => ({
    layers: [{ pieces: [{ geometry: new BufferGeometry(), material: new MeshBasicMaterial() }], skeleton: { bones: ['weapon'], parents: [-1], pos: [[0, 0, 0]], rot: [[0, 0, 0, 1]] } as never }],
    isOld: false, dispose: () => {},
  })

  it('shows every weapon a player takes out, however many there were before', () => {
    const actor = new Actor((material) => material, new MeshBasicMaterial(), { ghost: 0, body: 1 })
    const [body, names, world] = [dressed(), ['weapon'], new Float32Array([0, 0, 0, 0, 0, 0, 1])]
    const seen = Array.from({ length: 9 }, () => {
      actor.show(body, dressed(), names, names, world, new Matrix4(), { isUnseen: false, isGhost: false, isSilenced: false, isPlain: false })
      return actor.root.children.filter(({ visible }) => visible).length
    })
    expect(seen).toEqual(Array(9).fill(2))
  })
})
