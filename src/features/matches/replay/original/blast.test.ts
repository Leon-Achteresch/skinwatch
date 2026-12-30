import { Texture, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { nothingBehind } from '../stage/puffs'
import { Blasts, type Burst, type Powder } from './blast'

const life = { do: 'set', what: 'life', to: 1 } as const
const plan = {
  effect: 'boom',
  ramps: [[[0, 0, 0, 0], [1, 255, 128, 0]], [[0, 0, 0, 0], [1, 255, 255, 255]]],
  systems: {
    boom: { kids: ['fire', 'smoke', 'flash'] },
    fire: { most: 4, count: 4, radius: 30, start: [life], draw: [{ draw: 'sprite', sheet: 'ball', power: 1, isAdded: true, ramp: 2 }] },
    smoke: { most: 3, count: 3, radius: 40, start: [life], draw: [{ draw: 'sprite', sheet: 'ball', power: 1 }] },
    flash: { most: 1, count: 1, radius: 60, start: [{ ...life, to: 0.1 }], draw: [{ draw: 'sprite', sheet: 'ball', power: 1, isAdded: true }] },
  },
  sheets: { ball: { file: 'ball.webp', rows: [[[0, 0, 1, 1]]] } },
} as unknown as Powder['plan']
const burst: Burst = { at: new Vector3(100, 0, 0), size: 1, time: 0.05, seed: 3, light: [0.5, 0.5, 0.5], clear: 1 }

const drawn = (more: Partial<Burst> = {}) => {
  const blasts = new Blasts({ plan, sheets: [new Texture()] }, nothingBehind())
  blasts.begin()
  blasts.burst({ ...burst, ...more })
  blasts.end()
  const { geometry } = blasts.flames.mesh
  const all = (name: string, size: number) => Array.from({ length: geometry.instanceCount }, (_, at) => Array.from(geometry.getAttribute(name).array.slice(at * size, at * size + size)))
  return { count: geometry.instanceCount, sizes: all('shape', 4).map(([size]) => size), kinds: all('kind', 4), tones: all('head', 4) }
}

describe('explosion', () => {
  it('shows fire, smoke and flash and lets each end in its own time', () => {
    expect(drawn().count).toBe(8)
    expect(drawn({ time: 0.5 }).count).toBe(7)
    expect(drawn({ time: 1.2 }).count).toBe(0)
  })

  it('looks the same whenever the same moment is shown', () => {
    expect(drawn()).toEqual(drawn())
  })

  it('grows with its size and hides behind smoke', () => {
    expect(drawn({ size: 3 }).sizes[0]).toBeCloseTo(drawn().sizes[0]! * 3)
    expect(drawn({ clear: 0 }).count).toBe(0)
  })

  it('reads the fire from the row of its ramp and keeps the smoke in the light of the place', () => {
    const { kinds, tones } = drawn({ time: 0.5 })
    expect(kinds.filter(([, , , ramp]) => ramp === 0.75)).toHaveLength(4)
    expect(tones.at(-1)![0]).toBeCloseTo(0.5)
  })
})
