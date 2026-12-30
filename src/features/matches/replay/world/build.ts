import { LAYERS, type Mood, type Skin } from './moods'
import { buildRays, type RayData, Rays } from './rays'

const HEAD_BYTES = 16
const MAGIC = 0x41574d48
const WELD = 8
export const FLOOR = 0.7
const SMOOTH = Math.cos((38 * Math.PI) / 180)
const FACADE = Math.cos((22 * Math.PI) / 180)
export const DISTRICT = 990
export const HOUSE = 420
export const LIFT = 1.6
const INWARD = 5
const SKY_REACH = 6_000
const DEEP = 255
const SPAN = 2 ** 26
const EDGE_OF_WORLD = 65_536
const FOOT = 64
const FOOT_STEP = 8
const TURNS = 64 / (2 * Math.PI)
const SLOPES = 32
export const THING = 16
export const CALM = 32
export const FIXED = 64

export function layOf(x: number, y: number, z: number, layer: number): readonly [number, number] {
  if (Math.abs(z) > FLOOR) return [0, 0]
  const step = layer >= THING ? 8 : 1
  return [(Math.round((Math.atan2(y, x) * TURNS) / step) * step) & 63, Math.round((Math.sqrt(x * x + y * y) * SLOPES) / step) * step]
}

export function layOut(position: Float32Array, lay: Uint8Array): Float32Array<ArrayBuffer> {
  const uv = new Float32Array(lay.length)
  for (let vertex = 0; vertex < lay.length / 2; vertex++) {
    const x = position[vertex * 3]!
    const y = position[vertex * 3 + 1]!
    const across = lay[vertex * 2 + 1]! / SLOPES
    if (across === 0) {
      uv[vertex * 2] = x
      uv[vertex * 2 + 1] = y
      continue
    }
    const turn = lay[vertex * 2]! / TURNS
    uv[vertex * 2] = y * Math.cos(turn) - x * Math.sin(turn)
    uv[vertex * 2 + 1] = position[vertex * 3 + 2]! / across
  }
  return uv
}

export interface Shape {
  position: Float32Array<ArrayBuffer>
  normal: Int8Array<ArrayBuffer>
  lay: Uint8Array<ArrayBuffer>
  skin: Uint8Array<ArrayBuffer>
  index: Uint32Array<ArrayBuffer>
}

export interface Assembled extends Shape {
  origins: Float32Array<ArrayBuffer>
}

export function parseWalls(buffer: ArrayBuffer): { places: Float32Array; corners: Uint32Array } | null {
  if (buffer.byteLength < HEAD_BYTES) return null
  const view = new DataView(buffer)
  const vertices = view.getUint32(8, true)
  const triangles = view.getUint32(12, true)
  if (view.getUint32(0, false) !== MAGIC || buffer.byteLength < HEAD_BYTES + vertices * 12 + triangles * 12) return null
  const places = new Float32Array(buffer, HEAD_BYTES, vertices * 3)
  const corners = new Uint32Array(buffer, HEAD_BYTES + vertices * 12, triangles * 3)
  const isSound = triangles > 0 && places.every((value) => Math.abs(value) < EDGE_OF_WORLD) && corners.every((corner) => corner < vertices)
  return isSound ? { places, corners } : null
}

class Floats {
  length = 0
  data: Float32Array<ArrayBuffer>
  constructor(size: number) {
    this.data = new Float32Array(size)
  }
  push(a: number, b: number, c: number) {
    if (this.length + 3 > this.data.length) {
      const larger = new Float32Array(this.data.length * 2 + 3)
      larger.set(this.data)
      this.data = larger
    }
    this.data[this.length] = a
    this.data[this.length + 1] = b
    this.data[this.length + 2] = c
    this.length += 3
  }
}

function roots(count: number) {
  const parent = new Int32Array(count)
  for (let index = 0; index < count; index++) parent[index] = index
  const find = (index: number) => {
    let at = index
    while (parent[at] !== at) {
      parent[at] = parent[parent[at]!]!
      at = parent[at]!
    }
    return at
  }
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b)
  }
  return { find, join }
}

export const scramble = (a: number, b: number, c = 0) => {
  let value = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)
  value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d)
  return ((value ^ (value >>> 13)) >>> 0) / 4_294_967_296
}

export function district(x: number, y: number, size: number): number {
  const column = Math.floor(x / size)
  const row = Math.floor(y / size)
  let nearest = Infinity
  let found = 0
  for (let b = row - 1; b <= row + 1; b++) {
    for (let a = column - 1; a <= column + 1; a++) {
      const away = Math.hypot((a + scramble(a, b, 1)) * size - x, (b + scramble(a, b, 2)) * size - y)
      if (away < nearest) {
        nearest = away
        found = scramble(a, b, 3)
      }
    }
  }
  return found
}

export const pick = (skins: readonly Skin[], chance: number) => skins[Math.min(skins.length - 1, Math.floor(chance * skins.length))]!
const edgeKey = (a: number, b: number) => (a < b ? a * SPAN + b : b * SPAN + a)

interface Part {
  low: [number, number, number]
  high: [number, number, number]
  area: number
  count: number
}

export class WorldBuilder {
  readonly rays: RayData
  readonly eye: Rays
  private readonly point: Floats
  private readonly corners: Uint32Array
  private readonly flat: Float32Array
  private readonly skins: { skin: Skin; layer: number }[] = []
  private readonly skinOf: Uint16Array
  private readonly middles = new Map<number, number>()
  private ground: Rays
  private cut: number[] = []
  private from: number[] = []

  constructor(buffer: ArrayBuffer, private readonly mood: Mood) {
    const parsed = parseWalls(buffer)
    if (!parsed) throw new Error('unknown map')
    const { places } = parsed
    const welded = new Uint32Array(places.length / 3)
    const known = new Map<number, number>()
    const point = new Floats(places.length * 3)
    for (let vertex = 0; vertex < welded.length; vertex++) {
      const x = places[vertex * 3]!
      const y = places[vertex * 3 + 1]!
      const z = places[vertex * 3 + 2]!
      const key = ((Math.round(x * WELD) + 131_072) * 2 ** 18 + Math.round(y * WELD) + 131_072) * 2 ** 17 + Math.round(z * WELD) + 65_536
      let index = known.get(key)
      if (index === undefined) {
        index = point.length / 3
        known.set(key, index)
        point.push(x, y, z)
      }
      welded[vertex] = index
    }
    const corners = new Uint32Array(parsed.corners.length)
    const flat = new Float32Array(parsed.corners.length)
    const sizes = new Float32Array(parsed.corners.length / 3)
    const p = point.data
    let faces = 0
    for (let at = 0; at < parsed.corners.length; at += 3) {
      const a = welded[parsed.corners[at]!]!
      const b = welded[parsed.corners[at + 1]!]!
      const c = welded[parsed.corners[at + 2]!]!
      if (a === b || b === c || a === c) continue
      const ux = p[b * 3]! - p[a * 3]!
      const uy = p[b * 3 + 1]! - p[a * 3 + 1]!
      const uz = p[b * 3 + 2]! - p[a * 3 + 2]!
      const vx = p[c * 3]! - p[a * 3]!
      const vy = p[c * 3 + 1]! - p[a * 3 + 1]!
      const vz = p[c * 3 + 2]! - p[a * 3 + 2]!
      const nx = uy * vz - uz * vy
      const ny = uz * vx - ux * vz
      const nz = ux * vy - uy * vx
      const length = Math.hypot(nx, ny, nz)
      if (length < 0.02) continue
      corners[faces * 3] = a
      corners[faces * 3 + 1] = b
      corners[faces * 3 + 2] = c
      flat[faces * 3] = nx / length
      flat[faces * 3 + 1] = ny / length
      flat[faces * 3 + 2] = nz / length
      sizes[faces++] = length / 2
    }
    this.point = point
    this.corners = corners.slice(0, faces * 3)
    this.flat = flat.slice(0, faces * 3)
    this.rays = buildRays(p.subarray(0, point.length), this.corners)
    this.eye = new Rays(this.rays)
    this.ground = this.eye
    this.skinOf = new Uint16Array(faces)
    this.dress(sizes)
    for (let index = 0; index < faces; index++) {
      this.cut.push(this.corners[index * 3]!, this.corners[index * 3 + 1]!, this.corners[index * 3 + 2]!)
      this.from.push(index)
    }
  }

  private dress(sizes: Float32Array) {
    const { corners, flat, mood, eye } = this
    const p = this.point.data
    const faces = this.skinOf.length
    const islands = roots(this.point.length / 3)
    const facades = roots(faces)
    const edges = new Map<number, number>()
    for (let index = 0; index < faces; index++) {
      for (let side = 0; side < 3; side++) {
        const a = corners[index * 3 + side]!
        const b = corners[index * 3 + ((side + 1) % 3)]!
        islands.join(a, b)
        const key = edgeKey(a, b)
        const other = edges.get(key)
        if (other === undefined) edges.set(key, index)
        else if (flat[index * 3]! * flat[other * 3]! + flat[index * 3 + 1]! * flat[other * 3 + 1]! + flat[index * 3 + 2]! * flat[other * 3 + 2]! > FACADE) facades.join(index, other)
      }
    }
    const measure = (group: (index: number) => number) => {
      const parts = new Map<number, Part>()
      for (let index = 0; index < faces; index++) {
        const id = group(index)
        let part = parts.get(id)
        if (!part) parts.set(id, (part = { low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity], area: 0, count: 0 }))
        part.area += sizes[index]!
        part.count++
        for (let corner = 0; corner < 9; corner++) {
          const axis = corner % 3
          const value = p[corners[index * 3 + ((corner / 3) | 0)]! * 3 + axis]!
          if (value < part.low[axis]!) part.low[axis] = value
          if (value > part.high[axis]!) part.high[axis] = value
        }
      }
      return parts
    }
    const things = measure((index) => islands.find(corners[index * 3]!))
    const walls = measure(facades.find)
    const dressed = new Map<number, Skin>()
    for (const [id, { low, high, area, count }] of things) {
      const width = high[0] - low[0]
      const depth = high[1] - low[1]
      const height = high[2] - low[2]
      const small = Math.min(width, depth, height)
      const large = Math.max(width, depth, height)
      if (large > 330 || (count > 400 && large > 150)) continue
      const chance = scramble(Math.round(low[0] / 9), Math.round(low[1] / 9), Math.round(large))
      const shell = 2 * (width * depth + depth * height + height * width)
      const isDrum = count >= 40 && Math.abs(width - depth) < 0.2 * width && height > 0.7 * width && large < 90 && width > 16
      const isBox = small > 15 && large < 190 && large / small < 4 && area > shell * 0.5 && area < shell * 1.7
      dressed.set(id, pick(isDrum ? mood.drums : isBox ? mood.boxes : mood.parts, chance))
    }
    const fixed: number[] = []
    for (let at = 0; at < corners.length; at += 3) if (!dressed.has(islands.find(corners[at]!))) fixed.push(corners[at]!, corners[at + 1]!, corners[at + 2]!)
    this.ground = new Rays(buildRays(p.subarray(0, this.point.length), Uint32Array.from(fixed)))
    const isOpen = (x: number, y: number, z: number) =>
      [[0.05, 0.02], [0.5, 0.2], [-0.4, 0.45], [0.1, -0.6]].filter(([dx, dy]) => eye.open(x, y, z, dx!, dy!, 1, SKY_REACH)).length > 1
    const ids = new Map<string, number>()
    const styles = new Map<number, Skin>()
    for (let index = 0; index < faces; index++) {
      const id = facades.find(index)
      const thing = dressed.get(islands.find(corners[index * 3]!))
      let skin = thing ?? styles.get(id)
      if (!skin) {
        const { low, high } = walls.get(id)!
        const up = flat[index * 3 + 2]!
        const middle = (axis: number) => (p[corners[index * 3]! * 3 + axis]! + p[corners[index * 3 + 1]! * 3 + axis]! + p[corners[index * 3 + 2]! * 3 + axis]!) / 3 + flat[index * 3 + axis]! * 6
        const isOutside = isOpen(middle(0), middle(1), middle(2))
        const [x, y] = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2]
        if (up > FLOOR) skin = pick(isOutside ? mood.ground : mood.floors, district(x, y, DISTRICT))
        else if (up < -FLOOR) skin = pick(mood.inner, district(x, y, DISTRICT))
        else skin = pick(isOutside || high[2] - low[2] > 260 ? mood.walls : mood.inner, district(x, y, HOUSE))
        styles.set(id, skin)
      }
      const layer = LAYERS.indexOf(skin[0]) + (thing ? THING : 0)
      const name = `${layer} ${skin[1]}`
      let known = ids.get(name)
      if (known === undefined) {
        known = this.skins.push({ skin, layer }) - 1
        ids.set(name, known)
      }
      this.skinOf[index] = known
    }
  }

  get triangles() {
    return this.from.length
  }

  private middle(s: number, t: number): number {
    const key = edgeKey(s, t)
    let middle = this.middles.get(key)
    if (middle === undefined) {
      const p = this.point.data
      middle = this.point.length / 3
      this.middles.set(key, middle)
      this.point.push((p[s * 3]! + p[t * 3]!) / 2, (p[s * 3 + 1]! + p[t * 3 + 1]!) / 2, (p[s * 3 + 2]! + p[t * 3 + 2]!) / 2)
    }
    return middle
  }

  split(limit: number, isMarked?: (key: number) => boolean) {
    const { cut, from } = this
    this.cut = []
    this.from = []
    const open: number[] = []
    for (let piece = 0; piece < from.length; piece++) {
      open.push(cut[piece * 3]!, cut[piece * 3 + 1]!, cut[piece * 3 + 2]!)
      while (open.length) {
        const c = open.pop()!
        const b = open.pop()!
        const a = open.pop()!
        const p = this.point.data
        let worst = limit
        let s = -1
        let t = -1
        let rest = -1
        for (let side = 0; side < 3; side++) {
          const one = side === 0 ? a : side === 1 ? b : c
          const two = side === 0 ? b : side === 1 ? c : a
          const length = Math.hypot(p[one * 3]! - p[two * 3]!, p[one * 3 + 1]! - p[two * 3 + 1]!, p[one * 3 + 2]! - p[two * 3 + 2]!)
          if (length <= worst || (isMarked && !isMarked(edgeKey(one, two)))) continue
          worst = length
          s = one
          t = two
          rest = side === 0 ? c : side === 1 ? a : b
        }
        if (s < 0) {
          this.cut.push(a, b, c)
          this.from.push(from[piece]!)
        } else {
          const middle = this.middle(s, t)
          open.push(s, middle, rest, middle, t, rest)
        }
      }
    }
  }

  drop(isHidden: (piece: number) => boolean) {
    const { cut, from } = this
    this.cut = []
    this.from = []
    for (let piece = 0; piece < from.length; piece++) {
      if (isHidden(piece)) continue
      this.cut.push(cut[piece * 3]!, cut[piece * 3 + 1]!, cut[piece * 3 + 2]!)
      this.from.push(from[piece]!)
    }
  }

  edges(visit: (key: number, one: number, two: number, length: number) => void, index: Uint32Array) {
    const p = this.point.data
    for (let at = 0; at < this.cut.length; at++) {
      const next = at % 3 === 2 ? at - 2 : at + 1
      const a = this.cut[at]!
      const b = this.cut[next]!
      visit(edgeKey(a, b), index[at]!, index[next]!, Math.hypot(p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!))
    }
  }

  assemble(): Assembled {
    const { cut, from, flat, skinOf, ground } = this
    const p = this.point.data
    const points = this.point.length / 3
    const starts = new Uint32Array(points + 1)
    for (let at = 0; at < cut.length; at++) starts[cut[at]! + 1]!++
    for (let at = 1; at < starts.length; at++) starts[at]! += starts[at - 1]!
    const fill = starts.slice()
    const around = new Uint32Array(cut.length)
    for (let at = 0; at < cut.length; at++) around[fill[cut[at]!]!++] = from[(at / 3) | 0]!
    const most = cut.length
    const position = new Float32Array(most * 3)
    const lay = new Uint8Array(most * 2)
    const smooth = new Float32Array(most * 3)
    const inward = new Float32Array(most * 4)
    const skinned = new Uint16Array(most)
    const nextOf = new Uint32Array(most)
    const firstOf = new Uint32Array(points)
    const index = new Uint32Array(most)
    let count = 0
    for (let at = 0; at < most; at++) {
      const piece = (at / 3) | 0
      const own = from[piece]!
      const fx = flat[own * 3]!
      const fy = flat[own * 3 + 1]!
      const fz = flat[own * 3 + 2]!
      const vertex = cut[at]!
      let nx = 0
      let ny = 0
      let nz = 0
      for (let near = starts[vertex]!; near < starts[vertex + 1]!; near++) {
        const other = around[near]! * 3
        const ox = flat[other]!
        const oy = flat[other + 1]!
        const oz = flat[other + 2]!
        if (ox * fx + oy * fy + oz * fz < SMOOTH) continue
        nx += ox
        ny += oy
        nz += oz
      }
      const length = Math.hypot(nx, ny, nz) || 1
      nx /= length
      ny /= length
      nz /= length
      const x = p[vertex * 3]!
      const y = p[vertex * 3 + 1]!
      const z = p[vertex * 3 + 2]!
      const skin = skinOf[own]!
      const [turn, slope] = layOf(fx, fy, fz, this.skins[skin]!.layer)
      let found = firstOf[vertex]!
      while (found) {
        const known = found - 1
        if (skinned[known] === skin && smooth[known * 3]! * nx + smooth[known * 3 + 1]! * ny + smooth[known * 3 + 2]! * nz > 0.996 && lay[known * 2] === turn && lay[known * 2 + 1] === slope) break
        found = nextOf[known]!
      }
      if (!found) {
        position[count * 3] = x
        position[count * 3 + 1] = y
        position[count * 3 + 2] = z
        lay[count * 2] = turn
        lay[count * 2 + 1] = slope
        smooth[count * 3] = nx
        smooth[count * 3 + 1] = ny
        smooth[count * 3 + 2] = nz
        skinned[count] = skin
        nextOf[count] = firstOf[vertex]!
        found = ++count
        firstOf[vertex] = found
      }
      const a = cut[piece * 3]! * 3
      const b = cut[piece * 3 + 1]! * 3
      const c = cut[piece * 3 + 2]! * 3
      const wx = (p[a]! + p[b]! + p[c]!) / 3 - x
      const wy = (p[a + 1]! + p[b + 1]! + p[c + 1]!) / 3 - y
      const wz = (p[a + 2]! + p[b + 2]! + p[c + 2]!) / 3 - z
      const away = Math.hypot(wx, wy, wz) || 1
      const step = Math.min(INWARD, away * 0.4) / away
      const to = (found - 1) * 4
      inward[to]! += wx * step
      inward[to + 1]! += wy * step
      inward[to + 2]! += wz * step
      inward[to + 3]! += 1
      index[at] = found - 1
    }
    const normal = new Int8Array(count * 4)
    const skin = new Uint8Array(count * 4)
    const origins = new Float32Array(count * 3)
    for (let vertex = 0; vertex < count; vertex++) {
      const { layer, skin: [name, tint] } = this.skins[skinned[vertex]!]!
      const share = inward[vertex * 4 + 3]!
      for (let axis = 0; axis < 3; axis++) {
        const way = smooth[vertex * 3 + axis]!
        normal[vertex * 4 + axis] = Math.round(way * 127)
        skin[vertex * 4 + axis] = (tint >> (16 - axis * 8)) & 255
        origins[vertex * 3 + axis] = position[vertex * 3 + axis]! + inward[vertex * 4 + axis]! / share + way * LIFT
      }
      skin[vertex * 4 + 3] = layer
      const at = vertex * 3
      const above = Math.abs(smooth[at + 2]!) > FLOOR ? 0 : ground.far(origins[at]! + smooth[at]! * 3, origins[at + 1]! + smooth[at + 1]! * 3, origins[at + 2]!, 0, 0, -1, DEEP)
      normal[vertex * 4 + 3] = name === 'plaster' ? Math.min(127, Math.round(above)) : Math.round(Math.min(FOOT, above) / FOOT_STEP) * FOOT_STEP
    }
    return { position: position.slice(0, count * 3), normal, lay: lay.slice(0, count * 2), skin, index, origins }
  }
}
