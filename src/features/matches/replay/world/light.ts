import { type Assembled, LIFT, THING, type WorldBuilder } from './build'
import type { Mood } from './moods'
import { type Point3, Rays } from './rays'

export const LIGHT_SCALE = 3
const PER_PASS = 12
const REACH = 3_200
const GOLDEN = Math.PI * (3 - Math.sqrt(5))
const DEEP_SHADE = 0.4
const LAMP: Point3 = [0.34, 0.28, 0.21]
const NEARBY = 0.22
const ROOMY = 170
const VOID = 0.3
const CELLS = 2_048
const SOLID = 0.6
const LOUD = 0.075
const MENDS = 6
const LARGE = 48
const SPOTS = [[1 / 3, 1 / 3, 1 / 3], [0.7, 0.15, 0.15], [0.15, 0.7, 0.15], [0.15, 0.15, 0.7]] as const

export interface Care {
  edge: number
  finest: number
  rounds: number
  passes: number
  cell: number
  most: number
  least: number
}

export const QUICK: Care = { edge: 120, finest: 0, rounds: 0, passes: 3, cell: 48, most: 0, least: 0 }
export const FINE: Care = { edge: 72, finest: 13, rounds: 3, passes: 16, cell: 5, most: 860_000, least: 140_000 }

export function skyColor(mood: Mood, up: number): Point3 {
  const height = Math.max(0, up) ** 0.55
  const mix = (axis: 0 | 1 | 2) => mood.horizon[axis] + (mood.zenith[axis] - mood.horizon[axis]) * height
  return [mix(0), mix(1), mix(2)]
}

function hemisphere(passes: number): Float32Array {
  const count = passes * PER_PASS
  const out = new Float32Array(count * 3)
  for (let index = 0; index < count; index++) {
    const order = (index % PER_PASS) * passes + Math.floor(index / PER_PASS)
    const radius = Math.sqrt((order + 0.5) / count)
    out.set([Math.cos(order * GOLDEN) * radius, Math.sin(order * GOLDEN) * radius, Math.sqrt(1 - radius * radius)], index * 3)
  }
  return out
}

export function shine(eye: Rays, mood: Mood, passes: number, points: Float32Array, normals: Float32Array): Uint8Array<ArrayBuffer> {
  const rays = hemisphere(passes)
  const count = points.length / 3
  const out = new Uint8Array(count * 4)
  const [sx, sy, sz] = mood.sun
  const [red1, green1, blue1] = mood.horizon
  const [red2, green2, blue2] = mood.zenith
  const [bounceRed, bounceGreen, bounceBlue] = mood.bounce
  const [sunRed, sunGreen, sunBlue] = mood.sunlight
  const shade = skyColor(mood, 0.5).map((value, axis) => value * DEEP_SHADE * 0.6 + LAMP[axis]!) as Point3
  for (let index = 0; index < count; index++) {
    const x = points[index * 3]!
    const y = points[index * 3 + 1]!
    const z = points[index * 3 + 2]!
    const nx = normals[index * 3]!
    const ny = normals[index * 3 + 1]!
    const nz = normals[index * 3 + 2]!
    const sign = nz < 0 ? -1 : 1
    const a = -1 / (sign + nz)
    const b = nx * ny * a
    let red = 0
    let green = 0
    let blue = 0
    let inside = 0
    let used = 0
    for (let ray = 0; ray < rays.length; ray += 3) {
      if (ray === PER_PASS * 3 && inside >= PER_PASS * SOLID) break
      used++
      const u = rays[ray]!
      const v = rays[ray + 1]!
      const w = rays[ray + 2]!
      const dx = u * (1 + sign * nx * nx * a) + v * b + w * nx
      const dy = u * sign * b + v * (sign + ny * ny * a) + w * ny
      const dz = u * -sign * nx + v * -ny + w * nz
      const away = eye.far(x, y, z, dx, dy, dz, REACH)
      if (away === Infinity) {
        const height = dz > 0 ? dz ** 0.55 : 0
        const dim = dz > 0 ? 1 : VOID
        red += (red1 + (red2 - red1) * height) * dim
        green += (green1 + (green2 - green1) * height) * dim
        blue += (blue1 + (blue2 - blue1) * height) * dim
        continue
      }
      const [hx, hy, hz] = eye.normal(dx, dy, dz)
      if (eye.isBack) {
        inside++
        continue
      }
      const faces = hx * sx + hy * sy + hz * sz
      let sun = 0
      if (faces > 0.02 && eye.open(x + dx * away + hx, y + dy * away + hy, z + dz * away + hz, sx, sy, sz, REACH * 2)) sun = faces * 0.92
      const room = away < ROOMY ? NEARBY + ((1 - NEARBY) * away) / ROOMY : 1
      red += bounceRed * (sun * sunRed + shade[0] * room)
      green += bounceGreen * (sun * sunGreen + shade[1] * room)
      blue += bounceBlue * (sun * sunBlue + shade[2] * room)
    }
    const share = 1 / used / LIGHT_SCALE
    out[index * 4] = Math.min(255, Math.sqrt(red * share) * 255)
    out[index * 4 + 1] = Math.min(255, Math.sqrt(green * share) * 255)
    out[index * 4 + 2] = Math.min(255, Math.sqrt(blue * share) * 255)
    let seen = 0
    const looks = Math.min(passes, 8)
    if (nx * sx + ny * sy + nz * sz > 0) {
      for (let look = 0; look < looks; look++) {
        const spread = Math.sqrt((look + 0.5) / looks) * 0.02
        if (eye.open(x, y, z, sx + Math.cos(look * GOLDEN) * spread, sy + Math.sin(look * GOLDEN) * spread, sz, REACH * 2)) seen++
      }
    }
    out[index * 4 + 3] = used <= PER_PASS && inside >= PER_PASS * SOLID ? 0 : 1 + (seen / looks) * 254
  }
  return out
}

export type Lamp = (points: Float32Array<ArrayBuffer>, normals: Float32Array<ArrayBuffer>) => Promise<Uint8Array>

export async function lighten(builder: WorldBuilder, care: Care, lamp: Lamp): Promise<Assembled & { light: Uint8Array<ArrayBuffer> }> {
  const known = new Map<number, number>()
  let lights = new Uint8Array(0)
  const cellOf = ({ origins, normal }: Assembled, vertex: number) => {
    const place = (axis: number) => Math.min(CELLS - 1, Math.max(0, Math.floor(origins[vertex * 3 + axis]! / care.cell / (axis === 2 ? 1 : 2)) + CELLS / 2))
    const side = (axis: number) => Math.round((normal[vertex * 4 + axis]! / 127 + 1) * 3)
    return (place(0) + CELLS * (place(1) + CELLS * place(2))) * 343 + side(0) + 7 * (side(1) + 7 * side(2))
  }
  const measure = async (shape: Assembled) => {
    const cells = new Uint32Array(shape.position.length / 3)
    const fresh: number[] = []
    const start = lights.length / 4
    for (let vertex = 0; vertex < cells.length; vertex++) {
      const key = cellOf(shape, vertex)
      let cell = known.get(key)
      if (cell === undefined) {
        cell = start + fresh.length
        known.set(key, cell)
        fresh.push(vertex)
      }
      cells[vertex] = cell
    }
    const points = new Float32Array(fresh.length * 3)
    const normals = new Float32Array(fresh.length * 3)
    for (const [index, vertex] of fresh.entries()) {
      for (let axis = 0; axis < 3; axis++) {
        points[index * 3 + axis] = shape.origins[vertex * 3 + axis]!
        normals[index * 3 + axis] = shape.normal[vertex * 4 + axis]! / 127
      }
    }
    const joined = new Uint8Array(lights.length + fresh.length * 4)
    joined.set(lights)
    joined.set(await lamp(points, normals), lights.length)
    lights = joined
    const light = new Uint8Array(cells.length * 4)
    for (let vertex = 0; vertex < cells.length; vertex++) for (let axis = 0; axis < 4; axis++) light[vertex * 4 + axis] = lights[cells[vertex]! * 4 + axis]!
    return light
  }
  builder.split(care.edge)
  let shape = builder.assemble()
  let light = await measure(shape)
  const isDark = (vertex: number) => light[vertex * 4 + 3] === 0
  const peek = async () => {
    const { index, position } = shape
    const dark: number[] = []
    for (let piece = 0; piece < index.length / 3; piece++) if (isDark(index[piece * 3]!) && isDark(index[piece * 3 + 1]!) && isDark(index[piece * 3 + 2]!)) dark.push(piece)
    const points = new Float32Array(dark.length * SPOTS.length * 3)
    const normals = new Float32Array(points.length)
    for (const [order, piece] of dark.entries()) {
      const [a, b, c] = [0, 1, 2].map((corner) => index[piece * 3 + corner]! * 3) as Point3
      const [ux, uy, uz] = [0, 1, 2].map((axis) => position[b + axis]! - position[a + axis]!) as Point3
      const [vx, vy, vz] = [0, 1, 2].map((axis) => position[c + axis]! - position[a + axis]!) as Point3
      const way = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      const length = Math.hypot(...way) || 1
      for (const [spot, [one, two, three]] of SPOTS.entries()) {
        for (let axis = 0; axis < 3; axis++) {
          const at = (order * SPOTS.length + spot) * 3 + axis
          normals[at] = way[axis]! / length
          points[at] = position[a + axis]! * one + position[b + axis]! * two + position[c + axis]! * three + normals[at]! * LIFT
        }
      }
    }
    const seen = dark.length ? await lamp(points, normals) : new Uint8Array(0)
    return dark.map((piece, order) => ({ piece, spots: SPOTS.map((_, spot) => seen.subarray((order * SPOTS.length + spot) * 4, (order * SPOTS.length + spot + 1) * 4)).filter((spot) => spot[3] !== 0) }))
  }
  const sift = async () => {
    const hidden = new Set((await peek()).filter(({ spots }) => !spots.length).map(({ piece }) => piece))
    if (!hidden.size) return
    builder.drop((piece) => hidden.has(piece))
    shape = builder.assemble()
    light = await measure(shape)
  }
  await sift()
  const most = Math.max(care.most, builder.triangles + care.least)
  for (let round = 0; round < care.rounds; round++) {
    const loud = new Map<number, number>()
    builder.edges((key, one, two, length) => {
      const isThing = shape.skin[one * 4 + 3]! >= THING
      if (length < (isThing ? LARGE : care.finest * 2)) return
      let away = isDark(one) && isDark(two) ? 255 : Math.abs(light[one * 4 + 3]! - light[two * 4 + 3]!) * 0.35
      for (let axis = 0; axis < 3; axis++) away = Math.max(away, Math.abs(light[one * 4 + axis]! - light[two * 4 + axis]!))
      if (away > LOUD * 255) loud.set(key, Math.max(away, loud.get(key) ?? 0))
    }, shape.index)
    if (!loud.size) break
    const allowed = Math.max(0, (most - builder.triangles) / 2) * (round === care.rounds - 1 ? 1 : 0.6)
    const least = [...loud.values()].sort((a, b) => b - a)[Math.floor(allowed)] ?? 0
    builder.split(care.finest, (key) => loud.get(key)! > least)
    shape = builder.assemble()
    light = await measure(shape)
    await sift()
  }
  for (const { piece, spots } of await peek()) {
    for (let corner = 0; corner < 3; corner++) {
      const vertex = shape.index[piece * 3 + corner]!
      if (!isDark(vertex)) continue
      for (let axis = 0; axis < 4; axis++) light[vertex * 4 + axis] = spots.reduce((sum, spot) => sum + spot[axis]!, 0) / spots.length
    }
  }
  mend(light, shape.index)
  return { ...shape, light }
}

function mend(light: Uint8Array, index: Uint32Array) {
  for (let pass = 0; pass < MENDS; pass++) {
    const sums = new Map<number, number[]>()
    for (let at = 0; at < index.length; at++) {
      const vertex = index[at]!
      if (light[vertex * 4 + 3] !== 0) continue
      const start = at - (at % 3)
      let sum = sums.get(vertex)
      if (!sum) sums.set(vertex, (sum = [0, 0, 0, 0, 0]))
      for (let corner = start; corner < start + 3; corner++) {
        const other = index[corner]!
        if (light[other * 4 + 3] === 0) continue
        for (let axis = 0; axis < 4; axis++) sum[axis]! += light[other * 4 + axis]!
        sum[4]!++
      }
    }
    for (const [vertex, sum] of sums) if (sum[4]) for (let axis = 0; axis < 4; axis++) light[vertex * 4 + axis] = Math.max(1, sum[axis]! / sum[4])
  }
}
