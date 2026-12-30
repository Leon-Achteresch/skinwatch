import { CALM, THING } from './build'
import type { Lit } from './pack'

export const SOFT_REACH = 52
const ALIKE = 0.62
const ROUND = 0.42
const FLAT = 0.9
const WIDE = 0.26
const UNEVEN = 0.2
const CROWD = 20
const LARGE = 2_500
const BURIED = 4
const SHADY = 0.2
const SUNLIT = 0.5
const SLOTS = 2 ** 19
const PER = 7
const MOST = 400

const clearly = (sun: number) => 255 * Math.min(1, Math.max(0, (sun / 255 - SHADY) / (SUNLIT - SHADY)))

const slotOf = (x: number, y: number, z: number) => (Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(z, 0xc2b2ae3d)) & (SLOTS - 1)

function facings({ position, normal, index }: Pick<Lit, 'position' | 'normal' | 'index'>) {
  const count = position.length / 3
  const facing = new Float32Array(count * 3)
  const weight = new Float32Array(count)
  const large = new Uint8Array(count)
  for (let at = 0; at < index.length; at += 3) {
    const a = index[at]! * 3
    const b = index[at + 1]! * 3
    const c = index[at + 2]! * 3
    const ux = position[b]! - position[a]!
    const uy = position[b + 1]! - position[a + 1]!
    const uz = position[b + 2]! - position[a + 2]!
    const vx = position[c]! - position[a]!
    const vy = position[c + 1]! - position[a + 1]!
    const vz = position[c + 2]! - position[a + 2]!
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const area = Math.sqrt(nx * nx + ny * ny + nz * nz) / 6
    if (area * 3 >= LARGE) large[a / 3] = large[b / 3] = large[c / 3] = 1
    for (let corner = 0; corner < 3; corner++) {
      const to = corner === 0 ? a : corner === 1 ? b : c
      facing[to]! += nx
      facing[to + 1]! += ny
      facing[to + 2]! += nz
      weight[to / 3]! += area
    }
  }
  for (let vertex = 0; vertex < count; vertex++) {
    const at = vertex * 3
    const length = Math.sqrt(facing[at]! ** 2 + facing[at + 1]! ** 2 + facing[at + 2]! ** 2)
    const scale = length > 0 ? 1 / length : 1 / 127
    for (let axis = 0; axis < 3; axis++) facing[at + axis] = (length > 0 ? facing[at + axis]! : normal[vertex * 4 + axis]!) * scale
    if (length === 0) weight[vertex] = 1e-3
  }
  return { facing, weight, large }
}

export function soften(lit: Pick<Lit, 'position' | 'normal' | 'index' | 'light'> & { skin?: Uint8Array }, reach = SOFT_REACH) {
  const { position, normal, light, skin } = lit
  const count = position.length / 3
  const { facing, weight, large } = facings(lit)
  const slots = new Int32Array(count)
  const starts = new Int32Array(SLOTS + 1)
  for (let vertex = 0; vertex < count; vertex++) {
    const at = vertex * 3
    const slot = slotOf(Math.floor(position[at]! / reach), Math.floor(position[at + 1]! / reach), Math.floor(position[at + 2]! / reach))
    slots[vertex] = slot
    starts[slot + 1]!++
  }
  for (let slot = 0; slot < SLOTS; slot++) starts[slot + 1]! += starts[slot]!
  const fill = starts.slice(0, SLOTS)
  const packed = new Float32Array(count * PER)
  const shades = new Uint8Array(count * 4)
  for (let vertex = 0; vertex < count; vertex++) {
    const to = fill[slots[vertex]!]!++
    const from = vertex * 3
    packed[to * PER] = position[from]!
    packed[to * PER + 1] = position[from + 1]!
    packed[to * PER + 2] = position[from + 2]!
    packed[to * PER + 3] = facing[from]!
    packed[to * PER + 4] = facing[from + 1]!
    packed[to * PER + 5] = facing[from + 2]!
    packed[to * PER + 6] = weight[vertex]!
    shades.set(light.subarray(vertex * 4, vertex * 4 + 4), to * 4)
  }
  const limit = reach * reach
  const fade = 1 / limit
  const plane = new Float32Array(count * 3)
  const isRough = new Uint8Array(count)
  const isSolid = (vertex: number) => skin !== undefined && (skin[vertex * 4 + 3]! & THING) !== 0
  for (let vertex = 0; vertex < count; vertex++) {
    if (large[vertex] || isSolid(vertex)) continue
    const at = vertex * 3
    const x = position[at]!
    const y = position[at + 1]!
    const z = position[at + 2]!
    const fx = facing[at]!
    const fy = facing[at + 1]!
    const fz = facing[at + 2]!
    const cx = Math.floor(x / reach)
    const cy = Math.floor(y / reach)
    const cz = Math.floor(z / reach)
    let [nx, ny, nz, sum, crowd] = [0, 0, 0, 0, 0]
    for (let cell = 0; cell < 27; cell++) {
      const slot = slotOf(cx + (cell % 3) - 1, cy + (((cell / 3) | 0) % 3) - 1, cz + ((cell / 9) | 0) - 1)
      const end = starts[slot + 1]!
      const step = Math.ceil((end - starts[slot]!) / MOST) || 1
      for (let other = starts[slot]!; other < end; other += step) {
        const from = other * PER
        const px = packed[from]! - x
        const py = packed[from + 1]! - y
        const pz = packed[from + 2]! - z
        if (px * px + py * py + pz * pz >= limit) continue
        const ox = packed[from + 3]!
        const oy = packed[from + 4]!
        const oz = packed[from + 5]!
        if (ox * fx + oy * fy + oz * fz < WIDE) continue
        const share = packed[from + 6]! * step
        nx += ox * share
        ny += oy * share
        nz += oz * share
        sum += share
        crowd += step
      }
    }
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz)
    if (crowd < CROWD || sum === 0 || 1 - length / sum < UNEVEN) continue
    isRough[vertex] = 1
    plane[at] = nx / length
    plane[at + 1] = ny / length
    plane[at + 2] = nz / length
  }
  for (let vertex = 0; vertex < count; vertex++) {
    const at = vertex * 3
    const x = position[at]!
    const y = position[at + 1]!
    const z = position[at + 2]!
    const fx = isRough[vertex] ? plane[at]! : facing[at]!
    const fy = isRough[vertex] ? plane[at + 1]! : facing[at + 1]!
    const fz = isRough[vertex] ? plane[at + 2]! : facing[at + 2]!
    const cx = Math.floor(x / reach)
    const cy = Math.floor(y / reach)
    const cz = Math.floor(z / reach)
    const alike = isRough[vertex] ? WIDE : isSolid(vertex) ? ROUND : ALIKE
    const level = isRough[vertex] ? WIDE : isSolid(vertex) ? ROUND : FLAT
    let nx = 0
    let ny = 0
    let nz = 0
    let red = 0
    let green = 0
    let blue = 0
    let sun = 0
    let sum = 0
    for (let cell = 0; cell < 27; cell++) {
      const slot = slotOf(cx + (cell % 3) - 1, cy + (((cell / 3) | 0) % 3) - 1, cz + ((cell / 9) | 0) - 1)
      const end = starts[slot + 1]!
      const step = Math.ceil((end - starts[slot]!) / MOST) || 1
      for (let other = starts[slot]!; other < end; other += step) {
        const from = other * PER
        const px = packed[from]! - x
        const py = packed[from + 1]! - y
        const pz = packed[from + 2]! - z
        const far = px * px + py * py + pz * pz
        if (far >= limit) continue
        const ox = packed[from + 3]!
        const oy = packed[from + 4]!
        const oz = packed[from + 5]!
        const same = ox * fx + oy * fy + oz * fz
        if (same < alike) continue
        const near = 1 - far * fade
        const share = packed[from + 6]! * step * near * near
        if (same >= level) {
          nx += ox * share
          ny += oy * share
          nz += oz * share
        }
        const shade = shades[other * 4 + 3]!
        if (shade === 0) continue
        const lit = share * (shades[other * 4 + 1]! + BURIED)
        red += shades[other * 4]! * lit
        green += shades[other * 4 + 1]! * lit
        blue += shades[other * 4 + 2]! * lit
        sun += shade * lit
        sum += lit
      }
    }
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz)
    if (length > 0) {
      normal[vertex * 4] = Math.round((nx / length) * 127)
      normal[vertex * 4 + 1] = Math.round((ny / length) * 127)
      normal[vertex * 4 + 2] = Math.round((nz / length) * 127)
    }
    const to = vertex * 4
    if (light[to + 3] === 0 || sum === 0) continue
    light[to] = Math.round(red / sum)
    light[to + 1] = Math.round(green / sum)
    light[to + 2] = Math.round(blue / sum)
    light[to + 3] = Math.max(1, Math.round(isRough[vertex] ? clearly(sun / sum) : sun / sum))
  }
  for (let vertex = 0; skin && vertex < count; vertex++) if (isRough[vertex]) skin[vertex * 4 + 3]! |= CALM
}
