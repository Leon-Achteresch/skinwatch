import { describe, expect, it } from 'vitest'
import { layOut, parseWalls, WorldBuilder } from './build'
import { lighten, QUICK, shine } from './light'
import { mend } from './mend'
import { BAKED_OUTER, LAYERS, moodOf } from './moods'
import { packWorld, unpackWorld } from './pack'
import { buildRays, type Point3, Rays } from './rays'
import { paintSurfaces, SURFACE_PIXELS } from './surfaces'

type Box = readonly [low: Point3, high: Point3, isRoom?: boolean]

function meshOf(boxes: readonly Box[]): ArrayBuffer {
  const places: number[] = []
  const corners: number[] = []
  for (const [low, high, isRoom] of boxes) {
    const base = places.length / 3
    for (let corner = 0; corner < 8; corner++) places.push(corner & 1 ? high[0] : low[0], corner & 2 ? high[1] : low[1], corner & 4 ? high[2] : low[2])
    for (const [a, b, c, d] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] as const) {
      const sides = isRoom ? [[a, c, b], [a, d, c]] : [[a, b, c], [a, c, d]]
      corners.push(...sides.flat().map((corner) => base + corner))
    }
  }
  const buffer = new ArrayBuffer(16 + places.length * 4 + corners.length * 4)
  const head = new DataView(buffer)
  head.setUint32(0, 0x41574d48)
  head.setUint32(8, places.length / 3, true)
  head.setUint32(12, corners.length / 3, true)
  new Float32Array(buffer, 16, places.length).set(places)
  new Uint32Array(buffer, 16 + places.length * 4).set(corners)
  return buffer
}

const YARD: Box[] = [[[-400, -400, -16], [400, 400, 0]], [[-60, -60, 0], [60, 60, 96]], [[200, 200, 0], [240, 240, 40]]]

const bake = async (boxes: readonly Box[], care = { ...QUICK, edge: 60, passes: 2 }) => {
  const mood = moodOf('de_mirage')
  const builder = new WorldBuilder(meshOf(boxes), mood)
  return lighten(builder, care, async (points, normals) => shine(builder.eye, mood, care.passes, points, normals))
}

it.each(['de_ancient', 'ar_shoots'])('%s keeps its walls at night and gets darker', (map) => {
  const [day, night] = [moodOf(map), moodOf(`${map}_night`)]
  expect(night.walls).toBe(day.walls)
  for (const part of ['sunlight', 'zenith', 'horizon'] as const) {
    for (const axis of [0, 1, 2] as const) expect(night[part][axis]).toBeLessThan(day[part][axis])
  }
})

it('paints every layer without a seam at the tile edge', () => {
  const { color, detail } = paintSurfaces()
  expect(detail.length).toBe(color.length)
  const size = SURFACE_PIXELS
  expect(color.length).toBe(size * size * 4 * LAYERS.length)
  for (const [layer, name] of LAYERS.entries()) {
    const at = (data: Uint8Array, x: number, y: number, part: number) => data[((layer * size + y) * size + x) * 4 + part]!
    const jump = (from: number, isRow: boolean) => {
      let sum = 0
      for (let step = 0; step < size; step++) for (const part of [0, 1, 2]) sum += Math.abs(isRow ? at(color, step, from, part) - at(color, step, (from + 1) % size, part) : at(color, from, step, part) - at(color, (from + 1) % size, step, part))
      return sum
    }
    for (const isRow of [true, false]) {
      let most = 0
      for (let from = 0; from < size - 1; from++) most = Math.max(most, jump(from, isRow))
      expect(jump(size - 1, isRow), name).toBeLessThanOrEqual(most * 1.1 + size)
    }
  }
})

it.each(['de_inferno', 'de_mirage', 'de_dust2', 'de_nuke', 'de_overpass', 'de_ancient', 'de_anubis', 'de_train', 'de_vertigo', 'de_cache'])('%s keeps inside colours apart from the outside colours of the baked files', (map) => {
  const mood = moodOf(map)
  for (const [, tint] of [...mood.inner, ...mood.floors]) expect(BAKED_OUTER.has(tint)).toBe(false)
  expect(new Set(mood.walls.map(([, tint]) => tint)).size).toBeGreaterThan(5)
})

describe('rays', () => {
  it('meet the same surface as a plain search through all triangles', () => {
    let seed = 7
    const random = () => ((seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647) * 2 - 1
    const places = Float32Array.from({ length: 300 * 9 }, (_, index) => random() * 90 + ((index / 9) | 0) % 17 * 20)
    const corners = Uint32Array.from({ length: 900 }, (_, index) => index)
    const rays = new Rays(buildRays(places, corners))
    const plain = (o: Point3, d: Point3) => {
      let near = Infinity
      for (let face = 0; face < 300; face++) {
        const [a, b, c] = [0, 3, 6].map((from) => [0, 1, 2].map((axis) => places[face * 9 + from + axis]!)) as [Point3, Point3, Point3]
        const cross = (p: Point3, q: Point3): Point3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
        const less = (p: Point3, q: Point3): Point3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]]
        const dot = (p: Point3, q: Point3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
        const [one, two, away] = [less(b, a), less(c, a), less(o, a)]
        const side = cross(d, two)
        const size = dot(one, side)
        if (Math.abs(size) < 1e-9) continue
        const u = dot(away, side) / size
        const turned = cross(away, one)
        const v = dot(d, turned) / size
        const far = dot(two, turned) / size
        if (u >= 0 && v >= 0 && u + v <= 1 && far > 1e-3) near = Math.min(near, far)
      }
      return near
    }
    let met = 0
    for (let index = 0; index < 400; index++) {
      const from: Point3 = [random() * 200, random() * 200, random() * 200]
      const way = [random(), random(), random()] as Point3
      const length = Math.hypot(...way)
      const unit = way.map((value) => value / length) as Point3
      const expected = plain(from, unit)
      const found = rays.far(...from, ...unit, 5_000)
      if (expected === Infinity) expect(found).toBe(Infinity)
      else {
        met++
        expect(found).toBeCloseTo(expected, 1)
        expect(rays.open(...from, ...unit, expected - 1)).toBe(true)
        expect(rays.open(...from, ...unit, expected + 1)).toBe(false)
      }
    }
    expect(met).toBeGreaterThan(50)
  })

  it('end at once where there is nothing to meet', () => {
    expect(new Rays(buildRays(new Float32Array(), new Uint32Array())).far(0, 0, 0, 1, 0, 0, 100)).toBe(Infinity)
  })
})

describe('a map', () => {
  it('is bright in the open, dark inside and keeps floor that only peeks out under a wall', async () => {
    const { position, light, index, normal } = await bake([...YARD, [[-300, -300, 0], [-100, -100, 120], true]])
    const near = (x: number, y: number, z: number, up: number) => {
      let best = -1
      let least = Infinity
      for (let vertex = 0; vertex < position.length / 3; vertex++) {
        if (Math.abs(normal[vertex * 4 + 2]! - up) > 20) continue
        const away = Math.hypot(position[vertex * 3]! - x, position[vertex * 3 + 1]! - y, position[vertex * 3 + 2]! - z)
        if (away < least) [least, best] = [away, vertex]
      }
      return light[best * 4 + 1]!
    }
    expect(near(330, -330, 0, 127)).toBeGreaterThan(near(-200, -200, 120, -127) + 30)
    let floor = 0
    for (let at = 0; at < index.length; at += 3) {
      const [a, b, c] = [index[at]! * 3, index[at + 1]! * 3, index[at + 2]! * 3] as [number, number, number]
      if ([a, b, c].some((corner) => Math.abs(position[corner + 2]!) > 0.2)) continue
      floor += Math.abs((position[b]! - position[a]!) * (position[c + 1]! - position[a + 1]!) - (position[b + 1]! - position[a + 1]!) * (position[c]! - position[a]!)) / 2
    }
    expect(floor).toBeGreaterThan(800 * 800 - 120 * 120 - 200 * 200)
  })

  it('comes back from its file as it went in', async () => {
    const world = await bake(YARD)
    const packed = packWorld(world)
    const read = unpackWorld(packed.buffer)!
    expect(read.index).toEqual(world.index)
    expect(read.skin).toEqual(world.skin)
    expect(read.lay).toEqual(world.lay)
    const most = (one: ArrayLike<number>, two: ArrayLike<number>) => Array.from(one).reduce((far, value, at) => Math.max(far, Math.abs(value - two[at]!)), 0)
    expect(most(read.position, world.position)).toBeLessThan(0.07)
    expect(most(read.normal, world.normal)).toBeLessThanOrEqual(4)
    expect(most(read.light, world.light)).toBeLessThanOrEqual(3)
  })

  it('file that is broken or from another version is refused', async () => {
    const packed = packWorld(await bake(YARD))
    expect(unpackWorld(packed.slice(0, -3).buffer)).toBeNull()
    expect(unpackWorld(Uint8Array.from(packed, (value, at) => (at === 3 ? value + 1 : value)).buffer)).toBeNull()
    expect(unpackWorld(new ArrayBuffer(8))).toBeNull()
    expect(unpackWorld(Uint8Array.from({ length: 36 }, (_, at) => (at < 4 ? packed[at]! : 0)).buffer)).toBeNull()
    const head = new DataView(packed.buffer)
    const farCorner = 36 + head.getUint32(24, true) * 4 + head.getUint32(8, true) * 2
    expect(unpackWorld(packed.with(farCorner, 255).buffer)).toBeNull()
  })

  it('without walls or with impossible ones is refused', () => {
    const walls = meshOf(YARD)
    expect(parseWalls(walls)).not.toBeNull()
    expect(parseWalls(meshOf([]))).toBeNull()
    for (const broken of [NaN, Infinity, 1e30]) {
      const copy = walls.slice()
      new Float32Array(copy, 16, 3)[1] = broken
      expect(parseWalls(copy)).toBeNull()
    }
    const copy = walls.slice()
    new Uint32Array(copy, copy.byteLength - 4)[0] = 24
    expect(parseWalls(copy)).toBeNull()
  })

  it('lays the pattern along a wall without stretching it', () => {
    const uv = layOut(Float32Array.from([10, 0, 0, 10, 50, 0, 10, 0, 80]), Uint8Array.from([0, 32, 0, 32, 0, 32]))
    expect([uv[2]! - uv[0]!, uv[5]! - uv[1]!].map(Math.round)).toEqual([50, 80])
  })
})

describe('mending', () => {
  const [OUTER, INNER, BOX] = [0xe3c08f, 0xb9c3b4, 0xc79a5f]
  const wallOf = (from: number, to: number, tint: number, sunlit: number, high = 200, layer = 0) => ({ from, to, tint, sunlit, high, layer })
  const lit = (walls: readonly ReturnType<typeof wallOf>[]) => {
    const position: number[] = []
    const skin: number[] = []
    const light: number[] = []
    const index: number[] = []
    for (const { from, to, tint, sunlit, high, layer } of walls) {
      const base = position.length / 3
      for (const [x, z] of [[from, 0], [to, 0], [to, high], [from, high]] as const) {
        position.push(x, 0, z)
        skin.push(tint >> 16, (tint >> 8) & 255, tint & 255, layer)
        light.push(40, 40, 40, sunlit)
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
    return { position: Float32Array.from(position), skin: Uint8Array.from(skin), light: Uint8Array.from(light), index: Uint32Array.from(index) }
  }
  const tints = ({ skin }: { skin: Uint8Array }) => Array.from({ length: skin.length / 16 }, (_, wall) => (skin[wall * 16]! << 16) | (skin[wall * 16 + 1]! << 8) | skin[wall * 16 + 2]!)

  it('gives a wall one surface, also where a piece was taken for an inside wall', () => {
    const mood = moodOf('de_mirage')
    const world = lit([wallOf(0, 300, OUTER, 255), wallOf(300, 380, INNER, 1), wallOf(500, 900, INNER, 1)])
    mend(world, mood)
    const [whole, piece, inside] = tints(world)
    expect(piece).toBe(whole)
    expect(mood.walls.map(([, tint]) => tint)).toContain(whole)
    expect(mood.inner.map(([, tint]) => tint)).toContain(inside)
  })

  it('copes with a map that has far more wall than usual', () => {
    const mood = moodOf('de_mirage')
    const world = lit([wallOf(0, 300, OUTER, 255), wallOf(-50_000, 50_000, OUTER, 255, 16_000), wallOf(300, 380, INNER, 1)])
    mend(world, mood)
    const [first, large, piece] = tints(world)
    expect([large, piece]).toEqual([first, first])
  })

  it('makes small pieces trims and equal things alike', () => {
    const mood = moodOf('de_mirage')
    const world = lit([wallOf(0, 20, OUTER, 255, 20), wallOf(600, 660, BOX, 255, 60, 16 + 5), wallOf(5_000, 5_060, BOX, 255, 60, 16 + 5)])
    mend(world, mood)
    const [trim, one, other] = tints(world)
    expect(mood.trims.map(([, tint]) => tint)).toContain(trim)
    expect(one).toBe(other)
    expect(mood.boxes.map(([, tint]) => tint)).toContain(one)
    expect(world.skin[19]).toBeGreaterThanOrEqual(16)
  })
})
