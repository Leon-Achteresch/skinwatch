import { describe, expect, it } from 'vitest'
import { crosshairAt, glovesAt, parse, poseAt, wornBy } from './decode'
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

  it('knows the skin, gloves and crosshair of a player at every moment', () => {
    const [vulcan, fade] = [{ weapon: 'AK-47', item: 7, paint: 302, seed: 5, wear: 0.02 }, { weapon: 'Karambit', item: 507, paint: 38, seed: 9, wear: 0.01 }]
    const recording = recordingOf({
      weapons: ['AK-47', 'Messer'],
      frameAt: (_, player, frame) => ({ weapon: player && frame > 100 ? 1 : 0 }),
      skins: [vulcan, fade],
      worn: [[640, 1, 0, 0], [840, 1, 0, null], [1_044, 1, 1, 1]],
      gloves: [[640, 0, 1], [900, 0, null]],
      crosshairs: [[640, 1, 'CSGO-a'], [900, 1, 'CSGO-b']],
    })
    const skins = [700, 860, 1_100].map((tick) => poseAt(recording, 0, 1, tick)!.skin)
    expect(skins).toEqual([vulcan, null, fade])
    expect(poseAt(recording, 0, 0, 700)!.skin).toBeNull()
    expect([600, 899, 900].map((tick) => crosshairAt(recording, 1, tick))).toEqual(['CSGO-a', 'CSGO-a', 'CSGO-b'])
    expect(crosshairAt(recording, 0, 900)).toBeNull()
    expect([700, 950].map((tick) => glovesAt(recording, 0, tick))).toEqual([fade, null])
    expect([wornBy(recording, 0), wornBy(recording, 1)]).toEqual([[fade], [vulcan, fade]])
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
