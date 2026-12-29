import { layOf, type Shape } from './build'

export type Lit = Shape & { light: Uint8Array<ArrayBuffer> }

const MAGIC = 0x534b5732
const HEAD = 36
const FINEST = 1 / 8
const PER_VERTEX = 14
const PER_POINT = 6
const PER_CORNER = 3
const LEAN = 8
const GLOW = 2
const TINT = 3

const zig = (value: number) => ((value << 1) ^ (value >> 31)) >>> 0
const zag = (value: number) => (value >>> 1) ^ -(value & 1)
const small = (value: number) => (value << 24) >> 24
const within = (low: number, high: number, value: number) => Math.max(low, Math.min(high, value))
const leaned = (guess: number, steps: number) => within(-127, 127, guess + steps * LEAN)

function guessed(place: Uint16Array, index: Uint32Array, skin: Uint8Array, count: number) {
  const normal = new Int8Array(count * 3)
  const lay = new Uint8Array(count * 2)
  let next = 0
  for (let at = 0; at < index.length; at += 3) {
    const a = index[at]! * 3
    const b = index[at + 1]! * 3
    const c = index[at + 2]! * 3
    if (Math.max(a, b, c) < next * 3) continue
    const ux = place[b]! - place[a]!
    const uy = place[b + 1]! - place[a + 1]!
    const uz = place[b + 2]! - place[a + 2]!
    const vx = place[c]! - place[a]!
    const vy = place[c + 1]! - place[a + 1]!
    const vz = place[c + 2]! - place[a + 2]!
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
    for (let corner = at; corner < at + 3; corner++) {
      const vertex = index[corner]!
      if (vertex < next) continue
      next = vertex + 1
      normal[vertex * 3] = Math.round((nx / length) * 127)
      normal[vertex * 3 + 1] = Math.round((ny / length) * 127)
      normal[vertex * 3 + 2] = Math.round((nz / length) * 127)
      const [turn, slope] = layOf(nx / length, ny / length, nz / length, skin[vertex * 4 + 3]!)
      lay[vertex * 2] = turn
      lay[vertex * 2 + 1] = slope
    }
  }
  return { normal, lay }
}

export function packWorld({ position, normal, lay, skin, index, light }: Lit): Uint8Array<ArrayBuffer> {
  const count = position.length / 3
  const origin = [Infinity, Infinity, Infinity]
  const far = [-Infinity, -Infinity, -Infinity]
  for (let at = 0; at < position.length; at++) {
    origin[at % 3] = Math.min(origin[at % 3]!, position[at]!)
    far[at % 3] = Math.max(far[at % 3]!, position[at]!)
  }
  const step = Math.max(FINEST, ...far.map((value, axis) => (value - origin[axis]!) / 65_535))
  const place = new Uint16Array(position.length)
  for (let at = 0; at < position.length; at++) place[at] = Math.round((position[at]! - origin[at % 3]!) / step)
  const points = new Map<number, number>()
  const fresh: number[] = []
  const backs = new Uint32Array(count)
  const known = new Map<number, number>()
  const palette: number[] = []
  const skins = new Uint8Array(count)
  for (let vertex = 0; vertex < count; vertex++) {
    const spot = (place[vertex * 3]! * 65_536 + place[vertex * 3 + 1]!) * 65_536 + place[vertex * 3 + 2]!
    const old = points.get(spot)
    if (old === undefined) {
      points.set(spot, fresh.length)
      fresh.push(vertex)
    } else backs[vertex] = fresh.length - old
    const key = ((skin[vertex * 4]! << 24) | (skin[vertex * 4 + 1]! << 16) | (skin[vertex * 4 + 2]! << 8) | skin[vertex * 4 + 3]!) >>> 0
    let color = known.get(key)
    if (color === undefined) {
      color = palette.push(key) - 1
      known.set(key, color)
    }
    skins[vertex] = color
  }
  if (palette.length > 256) throw new Error('too many surfaces')
  const guess = guessed(place, index, skin, count)
  const out = new Uint8Array(HEAD + palette.length * 4 + index.length * PER_CORNER + fresh.length * PER_POINT + count * PER_VERTEX)
  const head = new DataView(out.buffer)
  head.setUint32(0, MAGIC)
  head.setUint32(4, count, true)
  head.setUint32(8, index.length, true)
  for (const axis of [0, 1, 2]) head.setFloat32(12 + axis * 4, origin[axis]!, true)
  head.setUint32(24, palette.length, true)
  head.setFloat32(28, step, true)
  head.setUint32(32, fresh.length, true)
  palette.forEach((key, color) => head.setUint32(HEAD + color * 4, key))
  let at = HEAD + palette.length * 4
  const planes = (length: number, bytes: number, read: (item: number) => number) => {
    for (let item = 0; item < length; item++) {
      const value = read(item)
      for (let byte = 0; byte < bytes; byte++) out[at + byte * length + item] = (value >>> (byte * 8)) & 255
    }
    at += length * bytes
  }
  const steps = (length: number, bytes: number, read: (item: number) => number) => {
    let last = 0
    const bits = 32 - bytes * 8
    planes(length, bytes, (item) => {
      const value = read(item)
      const away = ((value - last) << bits) >> bits
      last = value
      return zig(away)
    })
  }
  let next = 0
  planes(index.length, PER_CORNER, (item) => {
    const away = next - index[item]!
    next = Math.max(next, index[item]! + 1)
    return away
  })
  planes(count, 3, (vertex) => backs[vertex]!)
  for (const axis of [0, 1, 2]) steps(fresh.length, 2, (item) => place[fresh[item]! * 3 + axis]!)
  steps(count, 1, (vertex) => skins[vertex]!)
  const bent = (vertex: number, axis: number) => Math.round((normal[vertex * 4 + axis]! - guess.normal[vertex * 3 + axis]!) / LEAN)
  for (const axis of [0, 1, 2]) planes(count, 1, (vertex) => zig(bent(vertex, axis)))
  for (const part of [0, 1]) planes(count, 1, (vertex) => zig(small(lay[vertex * 2 + part]! - guess.lay[vertex * 2 + part]!)))
  planes(count, 1, (vertex) => normal[vertex * 4 + 3]!)
  const glow = (vertex: number) => Math.round(light[vertex * 4 + 1]! / GLOW)
  steps(count, 1, glow)
  for (const axis of [0, 2]) steps(count, 1, (vertex) => Math.round((light[vertex * 4 + axis]! - glow(vertex) * GLOW) / TINT))
  steps(count, 1, (vertex) => light[vertex * 4 + 3]!)
  return out
}

export function unpackWorld(buffer: ArrayBuffer): Lit | null {
  if (buffer.byteLength < HEAD) return null
  const bytes = new Uint8Array(buffer)
  const head = new DataView(buffer)
  const count = head.getUint32(4, true)
  const corners = head.getUint32(8, true)
  const colors = head.getUint32(24, true)
  const points = head.getUint32(32, true)
  if (head.getUint32(0) !== MAGIC || buffer.byteLength !== HEAD + colors * 4 + corners * PER_CORNER + points * PER_POINT + count * PER_VERTEX) return null
  const origin = [0, 1, 2].map((axis) => head.getFloat32(12 + axis * 4, true))
  const step = head.getFloat32(28, true)
  if (!count || !corners || corners % 3 || ![...origin, step].every(Number.isFinite)) return null
  let at = HEAD + colors * 4
  const planes = (length: number, size: number, write: (item: number, value: number) => void) => {
    for (let item = 0; item < length; item++) {
      let value = 0
      for (let byte = 0; byte < size; byte++) value |= bytes[at + byte * length + item]! << (byte * 8)
      write(item, value)
    }
    at += length * size
  }
  const steps = (length: number, size: number, write: (item: number, value: number) => void) => {
    let last = 0
    planes(length, size, (item, value) => {
      last += zag(value)
      write(item, last)
    })
  }
  const index = new Uint32Array(corners)
  let next = 0
  let lowest = 0
  planes(corners, PER_CORNER, (item, away) => {
    const corner = next - away
    lowest = Math.min(lowest, corner)
    next = Math.max(next, corner + 1)
    index[item] = corner
  })
  const source = new Uint32Array(count)
  let seen = 0
  planes(count, 3, (vertex, back) => {
    const spot = back ? seen - back : seen++
    lowest = Math.min(lowest, spot)
    source[vertex] = spot
  })
  if (lowest < 0 || next > count || seen > points) return null
  const spots = new Uint16Array(points * 3)
  for (const axis of [0, 1, 2]) steps(points, 2, (item, value) => (spots[item * 3 + axis] = value))
  const place = new Uint16Array(count * 3)
  const position = new Float32Array(count * 3)
  for (let vertex = 0; vertex < count; vertex++) {
    for (let axis = 0; axis < 3; axis++) {
      const value = spots[source[vertex]! * 3 + axis]!
      place[vertex * 3 + axis] = value
      position[vertex * 3 + axis] = origin[axis]! + value * step
    }
  }
  const skin = new Uint8Array(count * 4)
  let highest = 0
  steps(count, 1, (vertex, value) => {
    const color = value & 255
    highest = Math.max(highest, color)
    const from = HEAD + color * 4
    for (let part = 0; part < 4; part++) skin[vertex * 4 + part] = bytes[from + part]!
  })
  if (highest >= colors) return null
  const guess = guessed(place, index, skin, count)
  const normal = new Int8Array(count * 4)
  const light = new Uint8Array(count * 4)
  const { lay } = guess
  for (const axis of [0, 1, 2]) planes(count, 1, (vertex, value) => (normal[vertex * 4 + axis] = leaned(guess.normal[vertex * 3 + axis]!, zag(value))))
  for (const part of [0, 1]) planes(count, 1, (vertex, value) => (lay[vertex * 2 + part]! += zag(value)))
  planes(count, 1, (vertex, value) => (normal[vertex * 4 + 3] = value))
  steps(count, 1, (vertex, value) => (light[vertex * 4 + 1] = within(0, 255, (value & 255) * GLOW)))
  for (const axis of [0, 2]) steps(count, 1, (vertex, value) => (light[vertex * 4 + axis] = within(0, 255, light[vertex * 4 + 1]! + small(value) * TINT)))
  steps(count, 1, (vertex, value) => (light[vertex * 4 + 3] = value))
  return { position, normal, lay, skin, index, light }
}
