import type { Point3, Rays } from '../world/rays'

const VOLUME = 6_900_000
const FARTHEST = 232
const RISE = 22
const FLAT = 1.35
const DEEPEST = 200
const WINDING = 0.42
const TOUCH = 3
const BEYOND = 120
const SELF = 0.011
const AT_ONCE = 80
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const

export interface Puff {
  x: number
  y: number
  z: number
  far: number
  index: number
}

export interface Light {
  red: number
  green: number
  blue: number
  sun: number
}

export type LightAt = (x: number, y: number, z: number) => Light

export interface Filling {
  data: Float32Array
  tint: Point3
}

export function finish<T>(work: Generator<void, T>): T {
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

const brightOf = (red: number, green: number, blue: number) => red * 0.3 + green * 0.55 + blue * 0.15

const EMPTY = 0
const FOUND = 1
const FILLED = 2

export class Cloud {
  readonly puffs: Puff[] = []
  readonly side: number
  readonly low: Point3
  readonly fars: Float32Array
  readonly reach: number
  readonly bounds: { low: Point3; high: Point3 }
  private readonly state: Uint8Array

  constructor(x: number, y: number, z: number, readonly size: number, rays: Rays | null) {
    const half = Math.ceil(FARTHEST / size) + 2
    const side = (this.side = half * 2 + 1)
    const start = z + RISE
    this.low = [x - half * size, y - half * size, start - half * size]
    const fars = (this.fars = new Float32Array(side ** 3).fill(NaN))
    const state = (this.state = new Uint8Array(side ** 3))
    const middle = half + side * (half + side * half)
    const open: Puff[] = [{ x, y, z: start, far: 0, index: middle }]
    const walls: [index: number, far: number, free: number][] = []
    const most = VOLUME / size ** 3
    fars[middle] = 0
    state[middle] = FOUND
    while (open.length && this.puffs.length < most) {
      let nearest = 0
      for (let index = 1; index < open.length; index++) if (open[index]!.far < open[nearest]!.far) nearest = index
      const puff = open[nearest]!
      open[nearest] = open.at(-1)!
      open.pop()
      state[puff.index] = FILLED
      this.puffs.push(puff)
      for (const [dx, dy, dz] of SIDES) {
        const index = puff.index + dx + side * (dy + side * dz)
        if (state[index] !== EMPTY) continue
        const free = rays ? rays.far(puff.x, puff.y, puff.z, dx, dy, dz, size * 0.94) : Infinity
        if (free !== Infinity) {
          walls.push([index, puff.far, free])
          continue
        }
        const next = { x: puff.x + dx * size, y: puff.y + dy * size, z: puff.z + dz * size, index }
        const far = Math.max(Math.hypot(next.x - x, next.y - y, (next.z - start) * FLAT), puff.far + size * WINDING)
        if (far > FARTHEST || next.z < start - DEEPEST) continue
        state[index] = FOUND
        fars[index] = far
        open.push({ ...next, far })
      }
    }
    this.reach = this.puffs.at(-1)!.far + size * 0.5
    for (const [index, far, free] of walls) {
      if (state[index] !== EMPTY) continue
      const wanted = far + ((this.reach - far) * size) / (free + TOUCH)
      fars[index] = Number.isNaN(fars[index]!) ? wanted : Math.min(fars[index]!, wanted)
    }
    const [low, high]: [Point3, Point3] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
    for (const { x: px, y: py, z: pz } of this.puffs) {
      for (const [axis, value] of [px, py, pz].entries()) {
        low[axis] = Math.min(low[axis]!, value - size * 1.4)
        high[axis] = Math.max(high[axis]!, value + size * 1.4)
      }
    }
    this.bounds = { low, high }
  }

  private spread(values: Float32Array, step: number, rest: number) {
    const { side } = this
    const steps = SIDES.map(([dx, dy, dz]) => dx + side * (dy + side * dz))
    for (let ring = 0; ring < 2; ring++) {
      const before = values.slice()
      for (let k = 1; k < side - 1; k++) for (let j = 1; j < side - 1; j++) for (let i = 1; i < side - 1; i++) {
        const index = i + side * (j + side * k)
        if (!Number.isNaN(before[index]!)) continue
        let [sum, count] = [0, 0]
        for (const way of steps) {
          const near = before[index + way]!
          if (Number.isNaN(near)) continue
          sum += near
          count++
        }
        if (count) values[index] = sum / count + step
      }
    }
    for (let index = 0; index < values.length; index++) if (Number.isNaN(values[index]!)) values[index] = rest
    return values
  }

  *filling(lightAt: LightAt, [sx, sy, sz]: Point3): Generator<void, Filling> {
    const { size, side } = this
    const [ambient, sunny] = [new Float32Array(side ** 3).fill(NaN), new Float32Array(side ** 3).fill(NaN)]
    const sum: Point3 = [0, 0, 0]
    for (const [count, { x, y, z, index }] of this.puffs.entries()) {
      if (count % AT_ONCE === AT_ONCE - 1) yield
      const light = lightAt(x, y, z)
      for (const [axis, part] of [light.red, light.green, light.blue].entries()) sum[axis]! += part
      let thick = 0
      if (light.sun > 0) for (let step = 1; step < 7; step++) if (this.farAt(x + sx * step * size, y + sy * step * size, z + sz * step * size) <= this.reach) thick += size
      ambient[index] = brightOf(light.red, light.green, light.blue)
      sunny[index] = light.sun * Math.exp(-thick * SELF)
    }
    const all: Float32Array[] = []
    for (const [values, step, rest] of [[this.fars.slice(), size, this.reach + BEYOND], [ambient, 0, 0], [sunny, 0, 0]] as const) {
      yield
      all.push(this.spread(values, step, rest))
    }
    yield
    const out = new Float32Array(side ** 3 * 4)
    for (let index = 0; index < side ** 3; index++) for (const [channel, values] of all.entries()) out[index * 4 + channel] = values[index]!
    const bright = brightOf(...sum) || 1
    return { data: out, tint: [sum[0] / bright, sum[1] / bright, sum[2] / bright] }
  }

  farAt(x: number, y: number, z: number): number {
    const { side, size, low, state, fars } = this
    const [i, j, k] = [Math.round((x - low[0]) / size), Math.round((y - low[1]) / size), Math.round((z - low[2]) / size)]
    if (i < 0 || j < 0 || k < 0 || i >= side || j >= side || k >= side) return Infinity
    const index = i + side * (j + side * k)
    return state[index] === FILLED ? fars[index]! : Infinity
  }

  thickness(eye: { x: number; y: number; z: number }, way: { x: number; y: number; z: number }, long: number, reach: number): number {
    const { low, high } = this.bounds
    let [from, to] = [0, long]
    for (const [axis, start, step] of [[0, eye.x, way.x], [1, eye.y, way.y], [2, eye.z, way.z]] as const) {
      const [one, two] = [(low[axis] - start) / step, (high[axis] - start) / step]
      if (Number.isNaN(one) || Number.isNaN(two)) continue
      from = Math.max(from, Math.min(one, two))
      to = Math.min(to, Math.max(one, two))
    }
    let thick = 0
    for (let at = from + this.size / 2; at < to; at += this.size) if (this.farAt(eye.x + way.x * at, eye.y + way.y * at, eye.z + way.z * at) <= reach) thick += this.size
    return thick
  }
}
