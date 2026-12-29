import { LAYERS } from './moods'

export const SURFACE_PIXELS = 512
export const SURFACE_UNITS = 160
export const GRIT_LAYER = 4
const EDGE = SURFACE_PIXELS - 1
const COUNT = SURFACE_PIXELS * SURFACE_PIXELS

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

function noise(cells: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(COUNT)
  const random = numbers(seed)
  let [strength, sum] = [1, 0]
  for (let octave = 0, size = cells; octave < octaves && size <= SURFACE_PIXELS / 2; octave++, size *= 2, strength *= 0.5) {
    const grid = Float32Array.from({ length: size * size }, random)
    const step = size / SURFACE_PIXELS
    for (let y = 0; y < SURFACE_PIXELS; y++) {
      const row = Math.floor(y * step)
      const down = y * step - row
      const smoothDown = down * down * (3 - 2 * down)
      const [above, below] = [row * size, ((row + 1) % size) * size]
      for (let x = 0; x < SURFACE_PIXELS; x++) {
        const column = Math.floor(x * step)
        const right = x * step - column
        const smoothRight = right * right * (3 - 2 * right)
        const next = (column + 1) % size
        const top = grid[above + column]! + (grid[above + next]! - grid[above + column]!) * smoothRight
        const bottom = grid[below + column]! + (grid[below + next]! - grid[below + column]!) * smoothRight
        out[y * SURFACE_PIXELS + x]! += (top + (bottom - top) * smoothDown) * strength
      }
    }
    sum += strength
  }
  for (let index = 0; index < COUNT; index++) out[index]! /= sum
  return out
}

const clamp = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
const ramp = (from: number, to: number, value: number) => {
  const part = clamp((value - from) / (to - from))
  return part * part * (3 - 2 * part)
}
const mix = (from: number, to: number, part: number) => from + (to - from) * part

interface Texel {
  tone: number
  height: number
  rough: number
  warm?: number
}

type Paint = (x: number, y: number, index: number) => Texel

function masonry(columns: number, rows: number, joint: number, shift: number, seed: number) {
  const random = numbers(seed)
  const [width, height] = [SURFACE_PIXELS / columns, SURFACE_PIXELS / rows]
  const tones = Float32Array.from({ length: columns * rows }, random)
  return (x: number, y: number, wobble: number) => {
    const moved = y + (wobble - 0.5) * 7
    const row = ((Math.floor(moved / height) % rows) + rows) % rows
    const along = (((x + (wobble - 0.5) * 7 + (row % 2) * width * shift) % SURFACE_PIXELS) + SURFACE_PIXELS) % SURFACE_PIXELS
    const column = Math.floor(along / width) % columns
    const [inX, inY] = [along - column * width, (((moved % height) + height) % height)]
    const rim = Math.min(inX, width - inX, inY, height - inY)
    return { stone: ramp(joint * 0.4, joint * 1.5, rim), tone: tones[row * columns + column]!, inX: inX / width, inY: inY / height }
  }
}

export function paintSurfaces(): SurfaceData {
  const soft = noise(4, 5, 11)
  const broad = noise(2, 4, 23)
  const grain = noise(64, 3, 37)
  const fine = noise(128, 2, 41)
  const lumps = noise(16, 4, 53)
  const cracks = noise(6, 5, 67)
  const at = (map: Float32Array, x: number, y: number) => map[(y & EDGE) * SURFACE_PIXELS + (x & EDGE)]!
  const crack = (index: number, width: number) => 1 - ramp(0, width, Math.abs(cracks[index]! - 0.5))

  const stones = masonry(5, 8, 4, 0.5, 5)
  const slabs = masonry(4, 4, 2.8, 0.34, 7)
  const squares = masonry(9, 9, 1.6, 0, 9)
  const pebbles = Array.from({ length: 420 }, ((random) => () => ({ x: random() * SURFACE_PIXELS, y: random() * SURFACE_PIXELS, size: 1.6 + random() ** 4 * 8, tone: random() }))(numbers(71)))
  const gravel = new Float32Array(COUNT)
  const gravelTone = new Float32Array(COUNT)
  for (const { x, y, size, tone } of pebbles) {
    const reach = Math.ceil(size)
    for (let down = -reach; down <= reach; down++) {
      for (let right = -reach; right <= reach; right++) {
        const part = 1 - Math.hypot(right, down * 1.25) / size
        if (part <= 0) continue
        const index = ((Math.floor(y) + down) & EDGE) * SURFACE_PIXELS + ((Math.floor(x) + right) & EDGE)
        if (Math.sqrt(part) > gravel[index]!) {
          gravel[index] = Math.sqrt(part)
          gravelTone[index] = tone
        }
      }
    }
  }

  const paints: Record<(typeof LAYERS)[number], Paint> = {
    plaster: (_x, _y, index) => {
      const chipped = ramp(0.635, 0.68, soft[index]! * 0.75 + lumps[index]! * 0.25)
      const line = crack(index, 0.006) * ramp(0.45, 0.6, broad[index]!)
      const tone = mix(0.86 + (soft[index]! - 0.5) * 0.22 + (grain[index]! - 0.5) * 0.08, 0.68 + lumps[index]! * 0.2, chipped) - line * 0.26
      return { tone, height: 0.62 + (lumps[index]! - 0.5) * 0.14 + fine[index]! * 0.07 - chipped * 0.24 - line * 0.32, rough: 0.92, warm: chipped * 0.05 }
    },
    blocks: (x, y, index) => {
      const { stone, tone } = stones(x, y, soft[index]!)
      const chip = ramp(0.6, 0.72, lumps[index]!) * 0.14
      return { tone: mix(0.5 + grain[index]! * 0.1, 0.7 + tone * 0.2 + (lumps[index]! - 0.5) * 0.2 - chip, stone), height: stone * (0.55 + tone * 0.12 + lumps[index]! * 0.24 - chip) + fine[index]! * 0.06, rough: 0.9, warm: (tone - 0.5) * 0.1 }
    },
    concrete: (x, y, index) => {
      const panel = Math.min(x, SURFACE_PIXELS - x, y, SURFACE_PIXELS - y)
      const joint = 1 - ramp(1.2, 3.4, panel)
      const hole = 1 - ramp(4, 6.5, Math.hypot(Math.min(Math.abs(x - 128), Math.abs(x - 384)), Math.min(Math.abs(y - 128), Math.abs(y - 384))))
      const pores = ramp(0.72, 0.8, fine[index]!) * 0.2
      const drips = at(broad, x, y >> 3) * 0.12
      return { tone: 0.8 + (soft[index]! - 0.5) * 0.2 + (grain[index]! - 0.5) * 0.06 - joint * 0.34 - hole * 0.32 - pores * 0.4 - drips, height: 0.7 - joint * 0.42 - hole * 0.5 - pores * 0.5 + (lumps[index]! - 0.5) * 0.06, rough: 0.8 + soft[index]! * 0.12 }
    },
    dirt: (_x, _y, index) => {
      const stone = gravel[index]!
      const worn = ramp(0.45, 0.62, broad[index]!)
      const tone = 0.74 + (soft[index]! - 0.5) * 0.24 + (grain[index]! - 0.5) * 0.16 + worn * 0.08
      return { tone: mix(tone, 0.56 + gravelTone[index]! * 0.44, ramp(0, 0.3, stone)), height: 0.3 + lumps[index]! * 0.22 + fine[index]! * 0.12 + stone * 0.4, rough: 0.96, warm: (gravelTone[index]! - 0.6) * 0.16 * ramp(0, 0.3, stone) }
    },
    paving: (x, y, index) => {
      const { stone, tone } = slabs(x, y, soft[index]!)
      const line = crack(index, 0.004) * ramp(0.55, 0.7, tone)
      return { tone: mix(0.46 + grain[index]! * 0.16, 0.72 + tone * 0.18 + (soft[index]! - 0.5) * 0.16 + (grain[index]! - 0.5) * 0.07, stone) - line * 0.24, height: stone * (0.62 + tone * 0.08 + lumps[index]! * 0.1) + fine[index]! * 0.05 - line * 0.2, rough: mix(0.95, 0.72, stone), warm: (tone - 0.5) * 0.07 }
    },
    boards: (x, y) => {
      const board = Math.floor(y / 64)
      const inside = y - board * 64
      const gap = 1 - ramp(1, 3.4, Math.min(inside, 64 - inside))
      const rings = 0.5 + 0.5 * Math.sin((at(broad, (x >> 2) + board * 91, y * 2 + board * 57) * 9 + inside * 0.05) * 6.283)
      const fibre = at(grain, (x >> 4) + board * 37, y * 3)
      const nail = 1 - ramp(2, 3.6, Math.hypot(Math.min(Math.abs(x - 14), Math.abs(x - 498)), Math.min(Math.abs(inside - 16), Math.abs(inside - 48))))
      const own = at(soft, board * 173, board * 91)
      return { tone: 0.6 + own * 0.3 + rings * 0.09 + (fibre - 0.5) * 0.22 - gap * 0.42 - nail * 0.3, height: 0.7 - gap * 0.62 + (fibre - 0.5) * 0.16 + rings * 0.05 - nail * 0.1, rough: 0.74, warm: rings * 0.05 }
    },
    metal: (x, _y, index) => {
      const wave = 0.5 + 0.5 * Math.cos((x / 32) * 6.283)
      const rust = ramp(0.6, 0.7, soft[index]! * 0.7 + lumps[index]! * 0.3)
      const scratch = ramp(0.78, 0.84, at(grain, x, 0) * 0.4 + fine[index]! * 0.6) * 0.1
      return { tone: mix(0.8 + (broad[index]! - 0.5) * 0.14 + scratch, 0.46 + grain[index]! * 0.2, rust), height: ramp(0.1, 0.9, wave) * 0.72 + rust * 0.05 + fine[index]! * 0.03, rough: mix(0.44, 0.9, rust), warm: rust * 0.34 }
    },
    tiles: (x, y, index) => {
      const { stone, tone } = squares(x, y, 0.5)
      return { tone: mix(0.52, 0.8 + tone * 0.16 + (soft[index]! - 0.5) * 0.12, stone), height: stone * 0.72 + fine[index]! * 0.012, rough: mix(0.9, 0.34 + soft[index]! * 0.22, stone), warm: (tone - 0.5) * 0.05 }
    },
  }

  const color = new Uint8Array(COUNT * 4 * LAYERS.length)
  const detail = new Uint8Array(COUNT * 4 * LAYERS.length)
  const heights = new Float32Array(COUNT)
  for (const [layer, name] of LAYERS.entries()) {
    const paint = paints[name]
    const start = layer * COUNT * 4
    for (let y = 0; y < SURFACE_PIXELS; y++) {
      for (let x = 0; x < SURFACE_PIXELS; x++) {
        const index = y * SURFACE_PIXELS + x
        const { tone, height, rough, warm = 0 } = paint(x, y, index)
        const to = start + index * 4
        color[to] = clamp(tone + warm * 0.5) * 255
        color[to + 1] = clamp(tone - warm * 0.18) * 255
        color[to + 2] = clamp(tone - warm) * 255
        color[to + 3] = clamp(height) * 255
        heights[index] = height
        detail[to + 2] = clamp(rough) * 255
        detail[to + 3] = clamp(layer < GRIT_LAYER ? broad[index]! : 0.5 + (grain[index]! - 0.5) * 1.2 + (fine[index]! - 0.5) * 0.8 + (lumps[index]! - 0.5) * 0.7 - crack(index, 0.008) * 0.22) * 255
      }
    }
    for (let y = 0; y < SURFACE_PIXELS; y++) {
      for (let x = 0; x < SURFACE_PIXELS; x++) {
        const to = start + (y * SURFACE_PIXELS + x) * 4
        detail[to] = clamp(0.5 + (at(heights, x - 1, y) - at(heights, x + 1, y)) * 1.5) * 255
        detail[to + 1] = clamp(0.5 + (at(heights, x, y - 1) - at(heights, x, y + 1)) * 1.5) * 255
      }
    }
  }
  return { color, detail }
}
