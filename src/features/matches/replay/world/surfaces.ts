import { LAYERS, type Layer } from './moods'

export const SURFACE_PIXELS = 512
export const SURFACE_UNITS = 160
export const GRAIN_UNITS = 40
export const MARK_UNITS = 720
const SIZE = SURFACE_PIXELS
const EDGE = SIZE - 1
const COUNT = SIZE * SIZE
export const CLOUD = 0.38
const TURNS = [[2, 1], [3, -2], [7, 4], [11, 12], [31, 8], [45, -46], [115, 56]] as const

export interface SurfaceData {
  color: Uint8Array<ArrayBuffer>
  detail: Uint8Array<ArrayBuffer>
}

function numbers(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

function wave(out: Float32Array, a: number, b: number, strength: number, random: () => number) {
  const count = a * a + b * b
  let step = 0
  while ((a + b * step) % count !== 0) step++
  const [alongs, ups] = [new Float32Array(count), new Float32Array(count)]
  for (let each = 0; each < count; each++) {
    const turn = random() * 2 * Math.PI
    alongs[each] = Math.cos(turn) * strength
    ups[each] = Math.sin(turn) * strength
  }
  const reach = Math.abs(a) + Math.abs(b) + 2
  const [columns, rows] = [new Int32Array(reach * 2), new Int32Array(reach * 2)]
  for (let each = -reach; each < reach; each++) {
    columns[each + reach] = ((each % count) + count) % count
    rows[each + reach] = (((step * each) % count) + count) % count
  }
  for (let y = 0, index = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++, index++) {
      const p = (a * x - b * y) / SIZE
      const q = (b * x + a * y) / SIZE
      const i = Math.floor(p)
      const j = Math.floor(q)
      const u = p - i
      const v = q - j
      let k = columns[i + reach]! + rows[j + reach]!
      if (k >= count) k -= count
      const right = k + 1 === count ? 0 : k + 1
      const below = k + step >= count ? k + step - count : k + step
      const last = below + 1 === count ? 0 : below + 1
      const smoothU = u * u * u * (u * (u * 6 - 15) + 10)
      const smoothV = v * v * v * (v * (v * 6 - 15) + 10)
      const top = alongs[k]! * u + ups[k]! * v
      const bottom = alongs[below]! * u + ups[below]! * (v - 1)
      const first = top + (alongs[right]! * (u - 1) + ups[right]! * v - top) * smoothU
      const second = bottom + (alongs[last]! * (u - 1) + ups[last]! * (v - 1) - bottom) * smoothU
      out[index]! += first + (second - first) * smoothV
    }
  }
}

const clamp = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)

function noise(first: number, octaves: number, seed: number, spread = 0.17, middle = 0.5): Float32Array {
  const out = new Float32Array(COUNT)
  const random = numbers(seed)
  for (let octave = 0, strength = 1; octave < octaves && first + octave < TURNS.length; octave++, strength *= 0.5) {
    const [a, b] = TURNS[first + octave]!
    wave(out, a, seed & 1 ? -b : b, strength, random)
  }
  let [sum, squares] = [0, 0]
  for (let index = 0; index < COUNT; index++) {
    sum += out[index]!
    squares += out[index]! * out[index]!
  }
  const mean = sum / COUNT
  const scale = spread / Math.sqrt(squares / COUNT - mean * mean)
  for (let index = 0; index < COUNT; index++) out[index] = clamp(middle + (out[index]! - mean) * scale)
  return out
}

const ramp = (from: number, to: number, value: number) => {
  const part = clamp((value - from) / (to - from))
  return part * part * (3 - 2 * part)
}
const mix = (from: number, to: number, part: number) => from + (to - from) * part
const wrap = (value: number) => ((value % SIZE) + SIZE) % SIZE
const at = (map: Float32Array, x: number, y: number) => map[(y & EDGE) * SIZE + (x & EDGE)]!
const coded = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)

function cells(count: number, jitter: number, seed: number, bend: Float32Array, reach: number) {
  const random = numbers(seed)
  const size = SIZE / count
  const [xs, ys, tones] = [new Float32Array(count * count), new Float32Array(count * count), new Float32Array(count * count)]
  for (let each = 0; each < count * count; each++) {
    xs[each] = ((each % count) + 0.5 + (random() - 0.5) * jitter) * size
    ys[each] = (Math.floor(each / count) + 0.5 + (random() - 0.5) * jitter) * size
    tones[each] = random()
  }
  const [rim, tone, core] = [new Float32Array(COUNT), new Float32Array(COUNT), new Float32Array(COUNT)]
  for (let y = 0, index = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++, index++) {
      const px = x + (bend[index]! - 0.5) * reach
      const py = y + (at(bend, x + 197, y + 89) - 0.5) * reach
      const cx = Math.floor(px / size)
      const cy = Math.floor(py / size)
      let near = Infinity
      let next = Infinity
      let nearX = 0
      let nearY = 0
      let nextX = 0
      let nextY = 0
      let found = 0
      for (let down = -1; down <= 1; down++) {
        const gy = cy + down
        const wy = ((gy % count) + count) % count
        for (let right = -1; right <= 1; right++) {
          const gx = cx + right
          const wx = ((gx % count) + count) % count
          const each = wy * count + wx
          const dx = xs[each]! + (gx - wx) * size - px
          const dy = ys[each]! + (gy - wy) * size - py
          const far = dx * dx + dy * dy
          if (far < near) {
            next = near
            nextX = nearX
            nextY = nearY
            near = far
            nearX = dx
            nearY = dy
            found = each
          } else if (far < next) {
            next = far
            nextX = dx
            nextY = dy
          }
        }
      }
      rim[index] = (next - near) / (2 * Math.hypot(nextX - nearX, nextY - nearY) + 0.001)
      core[index] = Math.sqrt(near)
      tone[index] = tones[found]!
    }
  }
  return { rim, tone, core }
}

function courses(rows: number, uneven: number, least: number, most: number, shift: number, corner: number, seed: number) {
  const random = numbers(seed)
  const shares = Array.from({ length: rows }, () => 1 + (random() - 0.5) * uneven)
  const whole = shares.reduce((sum, share) => sum + share, 0)
  const rowAt = new Uint8Array(SIZE)
  const pieceAt = new Uint16Array(rows * SIZE)
  const tops: number[] = []
  const talls: number[] = []
  const moves: number[] = []
  const lefts: number[] = []
  const wides: number[] = []
  const tones: number[] = []
  const hues: number[] = []
  let top = 0
  for (let row = 0; row < rows; row++) {
    const tall = (shares[row]! / whole) * SIZE
    for (let y = Math.ceil(top); y < top + tall && y < SIZE; y++) rowAt[y] = row
    tops.push(top)
    talls.push(tall)
    moves.push(least === most ? (row % 2) * least * shift : random() * SIZE)
    const widths: number[] = []
    let sum = 0
    while (sum < SIZE - least / 2) sum += widths[widths.push(least + random() * (most - least)) - 1]!
    let left = 0
    for (const width of widths) {
      const wide = (width / sum) * SIZE
      for (let x = Math.ceil(left); x < left + wide && x < SIZE; x++) pieceAt[row * SIZE + x] = lefts.length
      lefts.push(left)
      wides.push(wide)
      tones.push(random())
      hues.push(random())
      left += wide
    }
    top += tall
  }
  const piece = { rim: 0, tone: 0, hue: 0, inX: 0, inY: 0, wide: 0, tall: 0, id: 0 }
  return (x: number, y: number) => {
    const down = wrap(y)
    const row = rowAt[down | 0]!
    const along = wrap(x - moves[row]!)
    const id = pieceAt[row * SIZE + (along | 0)]!
    const inX = along - lefts[id]!
    const inY = down - tops[row]!
    const wide = wides[id]!
    const tall = talls[row]!
    const sideX = Math.min(inX, wide - inX)
    const sideY = Math.min(inY, tall - inY)
    piece.rim = sideX < corner && sideY < corner ? corner - Math.hypot(corner - sideX, corner - sideY) : Math.min(sideX, sideY)
    piece.tone = tones[id]!
    piece.hue = hues[id]!
    piece.inX = inX
    piece.inY = inY
    piece.wide = wide
    piece.tall = tall
    piece.id = id
    return piece
  }
}

type Paint = (x: number, y: number, index: number) => void

export function paintSurfaces(): SurfaceData {
  const broad = noise(0, 4, 23, 0.098, CLOUD)
  const clouds = noise(0, 4, 30, 0.098, CLOUD)
  const soft = noise(1, 5, 11)
  const calm = noise(0, 2, 17)
  const mid = noise(2, 4, 31)
  const lumps = noise(3, 3, 53)
  const grain = noise(5, 2, 37)
  const fine = noise(6, 1, 41)
  const cracks = cells(5, 0.9, 67, mid, 30).rim
  const setts = cells(26, 0.42, 71, lumps, 4)

  const stones = courses(14, 0.5, 40, 84, 0, 6, 5)
  const bricks = courses(40, 0, SIZE / 12, SIZE / 12, 0.5, 1.5, 6)
  const slabs = courses(6, 0.25, 70, 130, 0, 5, 7)
  const squares = courses(10, 0, SIZE / 10, SIZE / 10, 0, 1.5, 9)
  const planks = courses(20, 0, 230, 420, 0, 0, 8)
  const pans = Float32Array.from({ length: 24 * 12 * 2 }, numbers(13))

  const pebbles = Array.from({ length: 420 }, ((random) => () => ({ x: random() * SIZE, y: random() * SIZE, size: 1.6 + random() ** 4 * 8, tone: random() }))(numbers(71)))
  const gravel = new Float32Array(COUNT)
  const gravelTone = new Float32Array(COUNT)
  for (const { x, y, size, tone } of pebbles) {
    const reach = Math.ceil(size)
    for (let down = -reach; down <= reach; down++) {
      for (let right = -reach; right <= reach; right++) {
        const part = 1 - Math.hypot(right, down * 1.25) / size
        if (part <= 0) continue
        const index = ((Math.floor(y) + down) & EDGE) * SIZE + ((Math.floor(x) + right) & EDGE)
        if (Math.sqrt(part) > gravel[index]!) {
          gravel[index] = Math.sqrt(part)
          gravelTone[index] = tone
        }
      }
    }
  }

  let [tone, height, rough, warm] = [0, 0, 0, 0]
  const set = (nextTone: number, nextHeight: number, nextRough: number, nextWarm = 0) => {
    tone = nextTone
    height = nextHeight
    rough = nextRough
    warm = nextWarm
  }

  const paints: Record<Exclude<Layer, 'grain'>, Paint> = {
    plaster: (x, y, index) => {
      const hair = (1 - ramp(0.3, 1.3, cracks[index]!)) * ramp(0.56, 0.68, at(soft, x + 211, y + 97))
      const pit = ramp(0.78, 0.84, at(lumps, y + 31, x + 77) * 0.6 + grain[index]! * 0.4)
      const lump = lumps[index]! - 0.5
      const sweep = at(calm, x, y * 9) - 0.5
      set(0.87 + (soft[index]! - 0.5) * 0.1 + lump * 0.05 + sweep * 0.03 + (grain[index]! - 0.5) * 0.03 - hair * 0.11 - pit * 0.08, 0.6 + lump * 0.12 + sweep * 0.08 + (fine[index]! - 0.5) * 0.04 - hair * 0.12 - pit * 0.14, 0.9)
    },
    blocks: (x, y, index) => {
      const { rim, tone: own, hue } = stones(x + (mid[index]! - 0.5) * 5, y + (at(mid, x + 99, y + 41) - 0.5) * 5)
      const edge = rim + (lumps[index]! - 0.5) * 5
      const stone = ramp(1, 3.6, edge)
      const pit = ramp(0.76, 0.84, at(lumps, y + 61, x + 7) * 0.5 + grain[index]! * 0.5)
      const face = 0.78 + (own - 0.5) * 0.15 + (at(mid, y + 7, x + 301) - 0.5) * 0.12 + (grain[index]! - 0.5) * 0.05 - pit * 0.1
      set(mix(0.66 + (grain[index]! - 0.5) * 0.1 + (lumps[index]! - 0.5) * 0.08, face, stone), stone * (0.3 + own * 0.1 + (mid[index]! - 0.5) * 0.18 + ramp(1, 8, edge) * 0.12 - pit * 0.1) + (fine[index]! - 0.5) * 0.05 + 0.16, 0.9, (hue - 0.5) * 0.08 * stone)
    },
    bricks: (x, y, index) => {
      const { rim, tone: own, hue } = bricks(x + (mid[index]! - 0.5) * 2.5, y + (at(mid, x + 99, y + 41) - 0.5) * 2)
      const brick = ramp(0.6, 1.9, rim + (grain[index]! - 0.5) * 1.2)
      const face = 0.76 + (own - 0.5) * 0.24 - (own > 0.88 ? 0.16 : 0) + (lumps[index]! - 0.5) * 0.1 + (grain[index]! - 0.5) * 0.05
      set(mix(0.8 + (grain[index]! - 0.5) * 0.1, face, brick), brick * (0.6 + (lumps[index]! - 0.5) * 0.1) + 0.12 + (fine[index]! - 0.5) * 0.04, 0.88, mix(-0.2, (hue - 0.5) * 0.12, brick))
    },
    concrete: (x, y, index) => {
      const joint = 1 - ramp(0.8, 2.6, Math.min(x, SIZE - x, y, SIZE - y))
      const hole = 1 - ramp(2.6, 4.4, Math.hypot(Math.min(Math.abs(x - 128), Math.abs(x - 384)), Math.min(Math.abs(y - 128), Math.abs(y - 384))))
      const pores = ramp(0.74, 0.82, fine[index]! * 0.6 + grain[index]! * 0.4)
      const boards = at(calm, x, y * 12) - 0.5
      const drips = at(calm, x * 16, y) - 0.5
      set(0.82 + (soft[index]! - 0.5) * 0.14 + boards * 0.015 + drips * 0.035 + (grain[index]! - 0.5) * 0.03 - joint * 0.22 - hole * 0.25 - pores * 0.1, 0.7 - joint * 0.4 - hole * 0.45 - pores * 0.25 + (lumps[index]! - 0.5) * 0.04 + boards * 0.02, 0.8 + (soft[index]! - 0.5) * 0.14)
    },
    dirt: (x, y, index) => {
      const stone = ramp(0, 0.3, gravel[index]!)
      const worn = ramp(0.36, 0.48, broad[index]!)
      const ripple = at(mid, x, y * 2) - 0.5
      const ground = 0.76 + (soft[index]! - 0.5) * 0.16 + (grain[index]! - 0.5) * 0.08 + worn * 0.05 + ripple * 0.05
      set(mix(ground, 0.58 + gravelTone[index]! * 0.4, stone), 0.3 + (lumps[index]! - 0.5) * 0.2 + (fine[index]! - 0.5) * 0.08 + ripple * 0.08 + gravel[index]! * 0.4, 0.96, (gravelTone[index]! - 0.6) * 0.14 * stone)
    },
    paving: (x, y, index) => {
      const { rim, tone: own, hue } = slabs(x + (mid[index]! - 0.5) * 3, y + (at(mid, x + 99, y + 41) - 0.5) * 3)
      const edge = rim + (lumps[index]! - 0.5) * 4
      const stone = ramp(0.8, 3.2, edge)
      const line = hue > 0.72 ? 1 - ramp(0.3, 1.5, at(cracks, x + 77, y + 311)) : 0
      const face = 0.79 + (own - 0.5) * 0.14 + (soft[index]! - 0.5) * 0.1 + (grain[index]! - 0.5) * 0.04 + (lumps[index]! - 0.5) * 0.05 - line * 0.16
      set(mix(0.54 + (grain[index]! - 0.5) * 0.12, face, stone), stone * (0.56 + ramp(1, 10, edge) * 0.12 + (lumps[index]! - 0.5) * 0.08 - line * 0.15) + 0.06, mix(0.95, 0.66 + soft[index]! * 0.16, stone), (hue - 0.5) * 0.06 * stone)
    },
    cobbles: (_x, _y, index) => {
      const rim = setts.rim[index]!
      const own = setts.tone[index]!
      const stone = ramp(0.9, 3, rim + (grain[index]! - 0.5))
      const dome = ramp(0, 7, rim)
      set(mix(0.62 + (grain[index]! - 0.5) * 0.1, 0.78 + (own - 0.5) * 0.16 + (lumps[index]! - 0.5) * 0.06 + (grain[index]! - 0.5) * 0.04 + dome * 0.04, stone), stone * (0.2 + dome * 0.24 + own * 0.05) + 0.2, mix(0.95, 0.72, stone * dome), ((own * 7.3) % 1 - 0.5) * 0.09 * stone)
    },
    boards: (x, y, index) => {
      const { rim, tone: own, hue, inX, inY, wide, tall, id } = planks(x, y)
      const gap = 1 - ramp(0.5, 1.6, rim)
      const turn = id * 37
      const fibre = at(calm, x + turn, y * 48 + turn * 3) - 0.5
      const rings = Math.sin((at(broad, x + turn * 5, y * 6 + turn) * 12 + (inY / tall) * 2) * 6.283) * 0.5
      const nail = 1 - ramp(1.1, 2.3, Math.hypot(Math.min(inX, wide - inX) - 9, Math.min(Math.abs(inY - tall * 0.25), Math.abs(inY - tall * 0.75))))
      set(0.72 + (own - 0.5) * 0.22 + fibre * 0.2 + rings * 0.07 + (grain[index]! - 0.5) * 0.03 - gap * 0.4 - nail * 0.25, 0.7 - gap * 0.6 + fibre * 0.14 + rings * 0.04 - nail * 0.1, 0.78, rings * 0.03 + (hue - 0.5) * 0.08)
    },
    metal: (x, y, index) => {
      const rib = ramp(0.25, 0.47, Math.abs((x % 32) / 16 - 1))
      const streak = at(calm, x * 24, y) - 0.5
      const rust = ramp(0.74, 0.8, soft[index]! * 0.3 + at(lumps, y + 3, x + 50) * 0.45 + grain[index]! * 0.25)
      set(mix(0.84 + (broad[index]! - CLOUD) * 0.16 + streak * 0.07 - (1 - rib) * 0.05, 0.42 + grain[index]! * 0.2, rust), rib * 0.6 + 0.15 + rust * 0.04 + (fine[index]! - 0.5) * 0.02, mix(0.5, 0.9, rust), rust * 0.16)
    },
    tiles: (x, y, index) => {
      const { rim, tone: own, hue } = squares(x, y)
      const tile = ramp(0.5, 1.6, rim)
      set(mix(0.56 + (grain[index]! - 0.5) * 0.1, 0.86 + (own - 0.5) * 0.08 + (soft[index]! - 0.5) * 0.06, tile), tile * 0.7 + (fine[index]! - 0.5) * 0.01, mix(0.9, 0.38 + soft[index]! * 0.2, tile), (hue - 0.5) * 0.04 * tile)
    },
    rooftiles: (x, y, index) => {
      const down = (wrap(y + (at(mid, x * 2, 0) - 0.5) * 5) * 12) / SIZE
      const across = (x * 24) / SIZE
      const row = Math.floor(down)
      const column = Math.floor(across)
      const inY = down - row
      const barrel = Math.sin((across - column) * Math.PI)
      const own = pans[(row * 24 + column) * 2]!
      const lip = ramp(0, 0.14, inY)
      const lichen = ramp(0.68, 0.76, soft[index]! * 0.5 + lumps[index]! * 0.5)
      set(0.72 + (own - 0.5) * 0.28 + barrel * 0.1 - (1 - lip) * 0.3 - (1 - ramp(0, 0.2, barrel)) * 0.22 + lichen * 0.06 + (grain[index]! - 0.5) * 0.05, 0.16 + barrel * 0.42 + inY * 0.3 - (1 - lip) * 0.16 + (fine[index]! - 0.5) * 0.03, 0.9, (pans[(row * 24 + column) * 2 + 1]! - 0.5) * 0.14 - lichen * 0.07)
    },
    steel: (x, y, index) => {
      const worn = at(lumps, y + 9, x + 120) * 0.5 + grain[index]! * 0.25 + soft[index]! * 0.25
      const chip = ramp(0.77, 0.8, worn)
      const scratch = ramp(0.74, 0.8, at(calm, x * 3, y * 40) * 0.75 + at(grain, y, x) * 0.25)
      set(mix(0.84 + (soft[index]! - 0.5) * 0.05 + (at(calm, x * 20, y + 31) - 0.5) * 0.04 + scratch * 0.07, 0.4 + grain[index]! * 0.2, chip) + (ramp(0.74, 0.77, worn) - chip) * 0.06, 0.6 - chip * 0.12 + (fine[index]! - 0.5) * 0.015, mix(0.42 + soft[index]! * 0.15, 0.9, chip), chip * 0.1)
    },
    asphalt: (x, y, index) => {
      const line = (1 - ramp(0.3, 1.3, at(cracks, y + 40, x + 300))) * ramp(0.52, 0.64, at(soft, x + 300, y + 200))
      const patch = ramp(0.66, 0.68, at(soft, y + 60, x + 90))
      const bits = ramp(0.7, 0.8, fine[index]!)
      set(0.74 + (soft[index]! - 0.5) * 0.1 + (mid[index]! - 0.5) * 0.06 + (grain[index]! - 0.5) * 0.07 + bits * 0.08 - line * 0.2 - patch * 0.05, 0.5 + (grain[index]! - 0.5) * 0.12 + (fine[index]! - 0.5) * 0.08 - line * 0.3, 0.92 - patch * 0.1)
    },
  }

  const color = new Uint8Array(COUNT * 4 * LAYERS.length)
  const detail = new Uint8Array(COUNT * 4 * LAYERS.length)
  const heights = new Float32Array(COUNT)
  const slopes = (start: number) => {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const to = start + (y * SIZE + x) * 4
        detail[to] = clamp(0.5 + (at(heights, x - 1, y) - at(heights, x + 1, y)) * 1.5) * 255
        detail[to + 1] = clamp(0.5 + (at(heights, x, y - 1) - at(heights, x, y + 1)) * 1.5) * 255
      }
    }
  }
  for (const [layer, name] of LAYERS.entries()) {
    if (name === 'grain') continue
    const paint = paints[name]
    const start = layer * COUNT * 4
    for (let y = 0, index = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++, index++) {
        paint(x, y, index)
        const to = start + index * 4
        color[to] = clamp(tone + warm * 0.5) * 255
        color[to + 1] = clamp(tone - warm * 0.18) * 255
        color[to + 2] = clamp(tone - warm) * 255
        color[to + 3] = clamp(height) * 255
        heights[index] = height
        detail[to + 2] = clamp(rough) * 255
        detail[to + 3] = (layer & 2 ? at(layer & 1 ? clouds : broad, y + 170, x + 60) : (layer & 1 ? clouds : broad)[index]!) * 255
      }
    }
    slopes(start)
  }

  const start = LAYERS.indexOf('grain') * COUNT * 4
  const patches = noise(1, 4, 83)
  const mottle = noise(0, 4, 89)
  const choice = noise(1, 2, 97)
  const sand = noise(4, 3, 101)
  const pits = cells(40, 1, 103, lumps, 0)
  const crazing = cells(7, 0.9, 107, mid, 34).rim
  for (let y = 0, index = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++, index++) {
      const to = start + index * 4
      const size = 1.5 + pits.tone[index]! * 60
      const pit = pits.tone[index]! < 0.08 ? 1 - ramp(size * 0.4, size, pits.core[index]!) : 0
      color[to] = coded(patches[index]!) * 255
      color[to + 1] = coded(clamp(0.5 + (at(calm, x * 12, y) - 0.5) * 0.7 + (at(calm, x * 20 + 91, y + 200) - 0.5) * 0.5)) * 255
      color[to + 2] = coded(mottle[index]!) * 255
      color[to + 3] = choice[index]! * 255
      heights[index] = 0.5 + (sand[index]! - 0.5) * 0.5 - pit * 0.16
      detail[to + 2] = clamp(0.5 + (sand[index]! - 0.5) * 0.6 - pit * 0.18) * 255
      detail[to + 3] = (1 - ramp(0.5, 1.7, crazing[index]!)) * ramp(0.42, 0.56, soft[index]!) * 255
    }
  }
  slopes(start)
  return { color, detail }
}
