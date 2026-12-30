import { expect, test } from 'vitest'
import type { Recording } from '../decode'
import { recoilAt, strayAt } from './recoil'

type Kick = NonNullable<Recording['kicks']>[number]

const SPRAY: Kick[] = [
  [100.3, 1, [0, 0, -19.99, -10.33, -1.1, -0.57]],
  [106.7, 1, [-0.1, -0.05, -33.34, 0.04, -1.36, 0.25]],
  [113.1, 1, [-0.62, 0, -44.1, -2.3, -1.54, -0.08]],
  [119.5, 1, [-1.44, -0.07, -53.26, -2.18, -1.7, -0.06]],
  [125.9, 1, [-2.3, -0.1, -60.76, 6.06, -1.83, 0.4]],
]

const recording = (kicks?: Kick[], flinches: Recording['flinches'] = []) => ({ kicks, flinches, ticksPerSecond: 64 }) as Recording

test('the aim climbs between two shots exactly as the next shot of the demo tells', () => {
  for (const [index, [at]] of SPRAY.slice(1).entries()) {
    const { gun } = recoilAt(recording(SPRAY.slice(0, index + 1)), 1, at)!
    const [, , [pitch, yaw]] = SPRAY[index + 1]!
    expect(Math.hypot(gun[0] / 1.1 - pitch, gun[1] / 1.1 - yaw)).toBeLessThan(0.1)
  }
})

test('the camera follows a part of the aim, jumps with the shot and comes to rest', () => {
  const [, , , , last] = SPRAY
  const at = (after: number) => recoilAt(recording(SPRAY), 1, last![0] + after)!
  expect(at(0).camera[0]).toBeCloseTo(-2.3 * 0.9 - 1.83)
  expect(at(0).gun[0]).toBeCloseTo(-2.3 * 1.1)
  expect(at(40).camera[0]).toBeGreaterThan(-0.4)
  expect(at(120)).toEqual({ camera: [0, 0], gun: [0, 0] })
  expect(recoilAt(recording(SPRAY), 2, 110)).toEqual({ camera: [0, 0], gun: [0, 0] })
})

test('a hit lifts the view of the victim', () => {
  const hit = recoilAt(recording(SPRAY, [[50, 3, -3]]), 3, 50)!
  expect(hit.camera[0]).toBeCloseTo(-2.7)
  expect(recoilAt(recording(SPRAY, [[50, 3, -3]]), 3, 90)!.camera[0]).toBeCloseTo(0)
})

test('a bullet leaves with the stray of its own shot, older recordings know none', () => {
  expect(strayAt(recording(SPRAY), 1, 125)).toEqual([-4.6, -0.2])
  expect(strayAt(recording(SPRAY), 1, 140)).toBeNull()
  expect(strayAt(recording(), 1, 125)).toBeNull()
  expect(recoilAt(recording(), 1, 125)).toBeNull()
  expect(recoilAt(recording([]), 1, 125)).toBeNull()
})
