import { describe, expect, it } from 'vitest'
import { parse, poseAt } from './decode'
import { ALIVE, bytesOf, recordingOf } from './testing'

const turn = (degrees: number) => (degrees * 32_768) / 180

describe('a recording', () => {
  it('gives ammo, stance and carried items of a player between two frames', () => {
    const recording = recordingOf({
      frameAt: (_, player, frame) => ({ x: frame * 16, y: player * 100, z: 64, yaw: turn(player ? -90 : 45), weapon: player, ammo: 30 - Math.min(5, frame), reserve: player ? 255 : 90, stance: player ? 8 : 4 + 1, flags: ALIVE + (player ? 0 : 4), load: player, money: 4_150 }),
    })
    const pose = poseAt(recording, 0, 0, 640 + 42)!
    expect(pose.x).toBeCloseTo(168, 0)
    expect(pose.vx).toBeCloseTo(256, 0)
    expect(pose.yaw).toBeCloseTo(45, 1)
    expect(pose).toMatchObject({ weapon: 'AK-47', ammo: 25, reserve: 90, zoom: 1, helmet: true, airborne: false, load: [7, 4, 43], money: 4_150, alive: true })
    expect(poseAt(recording, 0, 1, 660)).toMatchObject({ weapon: 'M4A1-S', reserve: 255, zoom: 0, helmet: false, airborne: true, load: [60, 61] })
  })

  it('from an older version still opens, only without ammo', () => {
    const recording = recordingOf({ isOld: true, frameAt: (_, __, frame) => ({ armor: 50, flags: ALIVE + (frame > 20 ? 2 : 0) }) })
    expect(recording.hurts).toBeUndefined()
    expect(poseAt(recording, 0, 1, 640)).toMatchObject({ ammo: null, reserve: null, load: [], armor: 50, helmet: true, duck: 0 })
    expect(poseAt(recording, 0, 1, 640 + 400)!.duck).toBeCloseTo(1, 1)
  })

  it('does not slide through the map when a player jumps to another place', () => {
    const recording = recordingOf({ frameAt: (_, __, frame) => ({ x: frame < 50 ? 0 : 3_000 }) })
    expect(poseAt(recording, 0, 0, 640 + 49 * 4 + 3)).toMatchObject({ x: 0, vx: 0 })
    expect(poseAt(recording, 0, 0, 640 + 50 * 4)).toMatchObject({ x: 3_000, vx: 0 })
  })

  it('knows no pose for unknown rounds and players', () => {
    const recording = recordingOf()
    expect([poseAt(recording, 4, 0, 640), poseAt(recording, 0, 9, 640)]).toEqual([null, null])
  })

  it('that is broken is refused', () => {
    const bytes = bytesOf()
    expect(() => parse(bytes.slice(0, -9), 2)).toThrow('short recording')
    expect(() => parse(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), 2)).toThrow('unknown recording')
  })
})
