import { Texture } from 'three'
import { describe, expect, it } from 'vitest'
import { nothingBehind } from '../stage/puffs'
import { type Cell, FIRE, spreadFire } from '../stage/spread'
import type { Cut, Stop } from './fire'
import { shadeAt } from './flames'
import { type Burning, Carpet, edgesOf, type Ground } from './ground'

const stops: Stop[] = [[0, 0, 0, 0], [0.5, 255, 0, 0], [1, 255, 255, 255]]
const sheet = { file: 'a.png', rows: [[[0, 0, 0.5, 1], [0.5, 0, 1, 1]] as Cut[]] }
const each = <T,>(value: T) => ({ core: value, tongue: value, rim: value, floor: value })
const ground: Ground = { plan: { ramps: { t: each(stops), ct: each(stops) }, sheets: each(sheet) }, sheets: each(new Texture()) }
const cells = spreadFire(0, 0, 0, null)
const burning: Burning = { cells, side: 't', time: 3, left: 2, seed: 4, reachAt: (time) => 40 + time * 200, clearTo: () => 1 }

const drawn = (more: Partial<Burning> = {}) => {
  const carpet = new Carpet(ground, nothingBehind(), null)
  carpet.begin()
  carpet.burn({ ...burning, ...more })
  carpet.end()
  const { geometry } = carpet.flames.mesh
  return { count: geometry.instanceCount, places: Array.from(geometry.getAttribute('center').array.slice(0, 60)) }
}

describe('ground fire', () => {
  it('reads colors between the stops of a ramp', () => {
    expect(shadeAt(stops, -1)).toEqual([0, 0, 0])
    expect(shadeAt(stops, 0.5)).toEqual([1, 0, 0])
    expect(shadeAt(stops, 0.75)[1]).toBeCloseTo(0.5 ** 2.2)
    expect(shadeAt(stops, 2)).toEqual([1, 1, 1])
  })

  it('finds the cells at the rim', () => {
    const grid: Cell[] = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y) => ({ x: x * FIRE, y: y * FIRE, z: 0, far: Math.hypot(x, y) * FIRE })))
    expect(edgesOf(grid)).toHaveLength(8)
  })

  it('looks the same whenever the same moment is shown', () => {
    expect(drawn()).toEqual(drawn())
    expect(drawn().count).toBeGreaterThan(120)
    expect(drawn({ time: 3.4 }).places).not.toEqual(drawn().places)
  })

  it('grows from the middle, dies out and hides behind smoke', () => {
    expect(drawn({ time: 0.1 }).count).toBeLessThan(drawn().count / 2)
    expect(drawn({ left: 0 }).count).toBe(0)
    expect(drawn({ clearTo: () => 0 }).count).toBe(0)
  })
})
