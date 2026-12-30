import { describe, expect, it } from 'vitest'
import { type Motion, type Pose, type Rig, STRIDE } from './motion'
import { beats, heading, reach } from './third'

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
