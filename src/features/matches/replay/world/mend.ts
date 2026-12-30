import { DISTRICT, district, FLOOR, HOUSE, pick, scramble, THING } from './build'
import { BAKED_OUTER, LAYERS, type Mood, type Skin } from './moods'
import type { Lit } from './pack'

const CELL = 32
const SLAB = 2
const TURNS = 128
const TILTS = 24
const SLOTS = 2 ** 22
const SMALL = 1_700
const SUNNY = 0.03
const BRIGHT = 0.2
const TILTED = 0.985
const HIGH = 260
const AREA = 512
const TINY = 700
const NEAR = 20
const HOSTS = 2 ** 21
const PRESS = 9
const PROUD = 0.3
const FACING = 0.8

const tintOf = (skin: Uint8Array, vertex: number) => (skin[vertex * 4]! << 16) | (skin[vertex * 4 + 1]! << 8) | skin[vertex * 4 + 2]!
const areaKey = (x: number, y: number) => (Math.floor(x / AREA) + 512) * 1_024 + Math.floor(y / AREA) + 512

export function mend({ position, index, skin, light, normal }: Pick<Lit, 'position' | 'index' | 'skin' | 'light'> & { normal?: Int8Array }, mood: Mood, isLinking = false): number[] {
  const count = position.length / 3
  const parent = new Int32Array(count)
  for (let vertex = 0; vertex < count; vertex++) parent[vertex] = vertex
  const find = (vertex: number) => {
    let at = vertex
    while (parent[at] !== at) at = parent[at] = parent[parent[at]!]!
    return at
  }
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b)
  }
  const keys = new Float64Array(SLOTS).fill(-1)
  const owner = new Int32Array(SLOTS)
  const meet = (key: number, vertex: number) => {
    let slot = Math.imul(key | 0, 0x9e3779b1) ^ Math.imul((key / 4_294_967_296) | 0, 0x85ebca77)
    slot = (slot ^ (slot >>> 15)) & (SLOTS - 1)
    while (keys[slot] !== -1 && keys[slot] !== key) slot = (slot + 1) & (SLOTS - 1)
    if (keys[slot] === key) return join(vertex, owner[slot]!)
    keys[slot] = key
    owner[slot] = vertex
  }

  const faces = index.length / 3
  const area = new Float32Array(faces)
  const up = new Float32Array(faces)
  const placeKey = (at: number) => -((Math.round(position[at]! * 4) + 131_072) * 262_144 + Math.round(position[at + 1]! * 4) + 131_072) * 131_072 - Math.round(position[at + 2]! * 4) - 65_538
  for (let face = 0; face < faces; face++) {
    const [i, j, k] = [index[face * 3]!, index[face * 3 + 1]!, index[face * 3 + 2]!]
    join(i, j)
    join(i, k)
    const [a, b, c] = [i * 3, j * 3, k * 3]
    const [ux, uy, uz] = [position[b]! - position[a]!, position[b + 1]! - position[a + 1]!, position[b + 2]! - position[a + 2]!]
    const [vx, vy, vz] = [position[c]! - position[a]!, position[c + 1]! - position[a + 1]!, position[c + 2]! - position[a + 2]!]
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const length = Math.sqrt(x * x + y * y + z * z)
    area[face] = length / 2
    if (length < 1e-3) continue
    up[face] = z / length
    if (skin[i * 4 + 3]! >= THING) {
      for (const at of [a, b, c]) meet(placeKey(at), at / 3)
      continue
    }
    if (Math.abs(up[face]!) > FLOOR) continue
    const flat = Math.sqrt(x * x + y * y)
    const [tx, ty] = [-y / flat, x / flat]
    const turn = Math.round((Math.atan2(y, x) / (2 * Math.PI)) * TURNS) & (TURNS - 1)
    const tilt = Math.round(up[face]! * TILTS) + TILTS
    const away = (position[a]! * x + position[a + 1]! * y + position[a + 2]! * z) / length
    const [p, q, r] = [position[a]! * tx + position[a + 1]! * ty, position[b]! * tx + position[b + 1]! * ty, position[c]! * tx + position[c + 1]! * ty]
    const [left, right] = [Math.floor(Math.min(p, q, r) / CELL), Math.floor(Math.max(p, q, r) / CELL)]
    const low = Math.floor(Math.min(position[a + 2]!, position[b + 2]!, position[c + 2]!) / CELL)
    const high = Math.floor(Math.max(position[a + 2]!, position[b + 2]!, position[c + 2]!) / CELL)
    for (const shift of [0, 1]) {
      const plane = ((Math.floor(away / SLAB + shift / 2) + 32_768) * 2 + shift) * TURNS * 64 + turn * 64 + tilt
      for (let column = left; column <= right; column++) for (let row = low; row <= high; row++) meet((plane * 4_096 + column + 2_048) * 1_024 + row + 512, i)
    }
  }

  const size = new Float32Array(count)
  const sun = new Float32Array(count)
  const glow = new Float32Array(count)
  const level = new Float32Array(count)
  const outer = new Float32Array(count)
  const low = new Float32Array(count * 3).fill(Infinity)
  const high = new Float32Array(count * 3).fill(-Infinity)
  const isOuter = new Set([...BAKED_OUTER, ...[...mood.walls, ...mood.ground].map(([, tint]) => tint)])
  const lowest = new Map<number, number>()
  for (let face = 0; face < faces; face++) {
    const root = find(index[face * 3]!)
    const own = area[face]!
    size[root]! += own
    level[root]! += own * up[face]!
    if (isOuter.has(tintOf(skin, index[face * 3]!))) outer[root]! += own
    for (let corner = 0; corner < 3; corner++) {
      const vertex = index[face * 3 + corner]!
      sun[root]! += (own * Math.max(0, light[vertex * 4 + 3]! - 1)) / 762
      glow[root]! += own * (light[vertex * 4 + 1]! / 255) ** 2
      for (let axis = 0; axis < 3; axis++) {
        const value = position[vertex * 3 + axis]!
        if (value < low[root * 3 + axis]!) low[root * 3 + axis] = value
        if (value > high[root * 3 + axis]!) high[root * 3 + axis] = value
      }
    }
    if (up[face]! > FLOOR && own > 40) {
      const at = index[face * 3]! * 3
      const key = areaKey(position[at]!, position[at + 1]!)
      const ground = position[at + 2]!
      if (ground < (lowest.get(key) ?? Infinity)) lowest.set(key, ground)
    }
  }

  const hostKeys = new Float64Array(isLinking ? HOSTS : 0).fill(-1)
  const hostAt = new Int32Array(isLinking ? HOSTS : 0)
  const nearKey = (x: number, y: number, z: number) => ((Math.floor(x / NEAR) + 4_096) * 8_192 + Math.floor(y / NEAR) + 4_096) * 8_192 + Math.floor(z / NEAR) + 4_096
  const slotOf = (key: number) => {
    let slot = (Math.imul(key | 0, 0x9e3779b1) ^ Math.imul((key / 4_294_967_296) | 0, 0x85ebca77)) & (HOSTS - 1)
    while (hostKeys[slot] !== -1 && hostKeys[slot] !== key) slot = (slot + 1) & (HOSTS - 1)
    return slot
  }
  const isTiny = (root: number) => size[root]! < TINY && skin[root * 4 + 3]! < THING
  for (let vertex = 0; isLinking && vertex < count; vertex++) {
    const root = find(vertex)
    if (size[root]! < SMALL || skin[root * 4 + 3]! >= THING) continue
    const key = nearKey(position[vertex * 3]!, position[vertex * 3 + 1]!, position[vertex * 3 + 2]!)
    const slot = slotOf(key)
    if (hostKeys[slot] === key && size[find(hostAt[slot]!)]! >= size[root]!) continue
    hostKeys[slot] = key
    hostAt[slot] = vertex
  }
  const hosts = new Map<number, number>()
  for (let vertex = 0; isLinking && vertex < count; vertex++) {
    const root = find(vertex)
    if (!isTiny(root)) continue
    const rise = level[root]! / size[root]!
    for (let near = 0; near < 27; near++) {
      const key = nearKey(position[vertex * 3]! + ((near % 3) - 1) * NEAR, position[vertex * 3 + 1]! + ((((near / 3) | 0) % 3) - 1) * NEAR, position[vertex * 3 + 2]! + (((near / 9) | 0) - 1) * NEAR)
      const slot = slotOf(key)
      if (hostKeys[slot] !== key) continue
      const host = find(hostAt[slot]!)
      if (Math.abs(level[host]! / size[host]! - rise) > 0.5) continue
      const known = hosts.get(root)
      if (known === undefined || size[host]! > size[known]!) hosts.set(root, host)
    }
  }
  for (let vertex = 0; normal && vertex < count; vertex++) {
    const host = hosts.get(find(vertex))
    if (host === undefined) continue
    const at = vertex * 3
    let [best, depth, nx, ny, nz] = [Infinity, 0, 0, 0, 0]
    for (let near = 0; near < 27; near++) {
      const key = nearKey(position[at]! + ((near % 3) - 1) * NEAR, position[at + 1]! + ((((near / 3) | 0) % 3) - 1) * NEAR, position[at + 2]! + (((near / 9) | 0) - 1) * NEAR)
      const slot = slotOf(key)
      if (hostKeys[slot] !== key || find(hostAt[slot]!) !== host) continue
      const other = hostAt[slot]!
      const [ox, oy, oz] = [normal[other * 4]! / 127, normal[other * 4 + 1]! / 127, normal[other * 4 + 2]! / 127]
      if ((ox * normal[vertex * 4]! + oy * normal[vertex * 4 + 1]! + oz * normal[vertex * 4 + 2]!) / 127 < FACING) continue
      const [dx, dy, dz] = [position[at]! - position[other * 3]!, position[at + 1]! - position[other * 3 + 1]!, position[at + 2]! - position[other * 3 + 2]!]
      const far = dx * dx + dy * dy + dz * dz
      if (far >= best) continue
      best = far
      depth = dx * ox + dy * oy + dz * oz
      nx = ox
      ny = oy
      nz = oz
    }
    if (best === Infinity || Math.abs(depth) > PRESS) continue
    position[at]! -= nx * (depth - PROUD)
    position[at + 1]! -= ny * (depth - PROUD)
    position[at + 2]! -= nz * (depth - PROUD)
  }
  const deepest = (x: number, y: number) => {
    let ground = Infinity
    for (const dx of [-AREA, 0, AREA]) for (const dy of [-AREA, 0, AREA]) ground = Math.min(ground, lowest.get(areaKey(x + dx, y + dy)) ?? Infinity)
    return ground
  }
  const groups = { boxes: mood.boxes, drums: mood.drums, parts: mood.parts }
  const thing = (root: number): Skin | null => {
    const tint = tintOf(skin, root)
    const [width, depth, height] = [0, 1, 2].map((axis) => Math.round((high[root * 3 + axis]! - low[root * 3 + axis]!) / 3)) as [number, number, number]
    const kind = Object.values(groups).find((group) => group.some(([, known]) => known === tint))
    return kind ? pick(kind, scramble(Math.min(width, depth), Math.max(width, depth), height)) : null
  }
  const dress = (root: number): Skin | null => {
    if (skin[root * 4 + 3]! >= THING) return thing(root)
    const whole = size[root]!
    const rise = level[root]! / whole
    const [x, y, z] = [0, 1, 2].map((axis) => (low[root * 3 + axis]! + high[root * 3 + axis]!) / 2) as [number, number, number]
    const isOutside = outer[root]! > whole / 2 || sun[root]! > whole * SUNNY || glow[root]! > whole * BRIGHT
    if (whole < SMALL) return isOutside ? pick(mood.trims, district(x, y, HOUSE)) : pick(rise > FLOOR ? mood.floors : mood.inner, district(x, y, rise > FLOOR ? DISTRICT : HOUSE))
    if (rise > FLOOR) {
      if (isOutside && rise < TILTED && z - deepest(x, y) > HIGH) return pick(mood.roofs, district(x, y, HOUSE))
      return pick(isOutside ? mood.ground : mood.floors, district(x, y, DISTRICT))
    }
    return pick(isOutside ? mood.walls : mood.inner, district(x, y, HOUSE))
  }
  const dressed = new Map<number, Skin | null>()
  for (let vertex = 0; vertex < count; vertex++) {
    const own = find(vertex)
    const root = hosts.get(own) ?? own
    let now = dressed.get(root)
    if (now === undefined) dressed.set(root, (now = dress(root)))
    if (!now) continue
    const [name, tint] = now
    for (let part = 0; part < 3; part++) skin[vertex * 4 + part] = (tint >> (16 - part * 8)) & 255
    skin[vertex * 4 + 3] = LAYERS.indexOf(name) + (skin[vertex * 4 + 3]! >= THING ? THING : 0)
  }
  return [...hosts].flatMap(([root, host]) => [root, host, host])
}
