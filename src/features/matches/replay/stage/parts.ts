import type { Point3 } from '../world/rays'
import { arc, type Coat, curve, type Forge, oval, type Ring, type Spot } from './forge'

export const STEEL: Coat = [0x3a3d42, 0.44, 1]
export const DARK: Coat = [0x26282b, 0.5, 1]
export const BRIGHT: Coat = [0xa3a9b0, 0.26, 1]
export const POLY: Coat = [0x1f2023, 0.62, 0]
export const RUBBER: Coat = [0x121214, 0.9, 0]
export const TAN: Coat = [0xb0926a, 0.66, 0.02]
export const SAND: Coat = [0x8d7a5c, 0.7, 0.02]
export const GREEN: Coat = [0x4f5b3c, 0.62, 0.02]
export const SLATE: Coat = [0x4b535c, 0.5, 1]
export const WOOD: Coat = [0x6e3b1b, 0.38, 0]
export const AMBER: Coat = [0x7a3a1c, 0.36, 0.02]
export const BRASS: Coat = [0xcf9f42, 0.28, 1]
export const GLASS: Coat = [0x16324f, 0.05, 0.35]
export const LIME: Coat = [0xb8f03c, 0.45, 0]
export const WHITE: Coat = [0xd8d8d2, 0.5, 0]
export const RED: Coat = [0xd13a2e, 0.5, 0.05]
export const YELLOW: Coat = [0xe2b21e, 0.5, 0.05]

export const skin = (coat: Coat, zone = 1): Coat => [coat[0], coat[1], coat[2], zone]

export const sweep = (x: number, z: number, lean: number, turn: number, long: number, steps = 8, aside = 0): Spot[] => {
  const path: Spot[] = []
  let [px, pz] = [x, z]
  for (let step = 0; step <= steps; step++) {
    const angle = ((lean + (turn * step) / steps) * Math.PI) / 180
    path.push([px + Math.cos(angle) * aside, pz + Math.sin(angle) * aside])
    const half = ((lean + (turn * (step + 0.5)) / steps) * Math.PI) / 180
    px += (Math.sin(half) * long) / steps
    pz -= (Math.cos(half) * long) / steps
  }
  return path
}

export function magazine(m: Forge, coat: Coat, x: number, top: number, deep: number, long: number, width: number, lean = 4, turn = 0, ribs: readonly number[] = [], plate: Coat = coat) {
  const steps = turn ? 9 : 2
  m.band(sweep(x, top, lean, turn, long, steps), deep, width, coat, 0.1)
  for (const aside of ribs) m.band(sweep(x, top, lean, turn, long, steps, aside).slice(1), deep * 0.14, width + 0.07, coat, 0.035)
  const end = sweep(x, top, lean, turn, long + 0.3, steps)
  m.band(end.slice(-2), deep + 0.16, width + 0.1, plate, 0.06)
}

export const handle = (f: Forge, coat: Coat, x = 0, top = 2.1, length = 4.3, lean = 1.7, width = 1.2) => {
  const back = curve([[x - 1.5, top], [x - 1.78 - lean * 0.3, top - length * 0.42], [x - 1.6 - lean * 0.72, top - length * 0.8], [x - 1.45 - lean * 0.92, top - length + 0.24]], 3)
  f.side([[x + 0.95, top], [x + 0.72, top - 1.1], [x + 0.95 - lean * 0.55, top - length * 0.62], [x + 0.95 - lean, top - length], ...back.reverse()], width, coat, 0.32)
}

export function trigger(f: Forge, coat: Coat = DARK, x = 0, top = 2.1, deep = 1.28, isSquare = false) {
  const low = top - deep
  const loop: Spot[] = isSquare
    ? [[x + 0.85, top + 0.02], [x + 0.9, low + 0.2], [x + 1.1, low], [x + 3.3, low + 0.02], [x + 3.52, low + 0.28], [x + 3.42, top - 0.3], [x + 3.6, top + 0.02]]
    : [[x + 0.85, top + 0.02], [x + 0.9, low + 0.42], ...arc(x + 1.5, low + 0.6, 0.6, 180, 270, 3), [x + 2.7, low], ...arc(x + 2.75, low + 0.62, 0.62, 270, 345, 3), [x + 3.45, top + 0.02]]
  f.band(loop, 0.13, 0.5, coat, 0.04)
  f.band([[x + 2.1, top + 0.05], [x + 1.86, top - 0.42], [x + 1.92, top - 0.78], [x + 2.14, top - 0.98]], 0.13, 0.26, BRIGHT, 0.04)
}

export function teeth(f: Forge, from: number, to: number, z: number, width = 0.84, coat: Coat = DARK, way = 1) {
  f.block([from, to], [z, z + 0.17 * way], width * 0.74, coat, 0.03)
  for (let x = from + 0.1; x + 0.2 <= to; x += 0.4) f.block([x, x + 0.21], [z + 0.12 * way, z + 0.33 * way], width, coat, 0.045)
}

export function sideTeeth(f: Forge, from: number, to: number, z: Spot, y: number, coat: Coat = DARK) {
  for (let x = from + 0.1; x + 0.2 <= to; x += 0.4) f.block([x, x + 0.21], z, 0.14, coat, 0.03, y)
}

export function ribs(f: Forge, from: number, to: number, step: number, z: Spot, width: number, coat: Coat = DARK) {
  for (let x = from; x <= to; x += step) f.block([x, x + step * 0.42], z, width, coat, 0.02)
}

export const pins = (f: Forge, spots: readonly Spot[], width: number, coat: Coat = BRIGHT, radius = 0.11) =>
  spots.forEach(([x, z]) => f.rod([x, -width / 2 - 0.025, z], [x, width / 2 + 0.025, z], radius, coat, radius, 10))

export const port = (f: Forge, x: Spot, z: Spot, width: number, bolt: Coat = BRIGHT) => {
  const y = -width / 2
  f.block(x, z, 0.03, RUBBER, 0, y - 0.004)
  f.block([x[0] + 0.14, x[1] - 0.5], [z[0] + 0.08, z[1] - 0.08], 0.03, bolt, 0.01, y - 0.012)
  f.band([[x[0], z[0]], [x[1], z[0]], [x[1], z[1]], [x[0], z[1]]], 0.07, 0.05, DARK, 0.02, y - 0.01, true)
}

export const slots = (f: Forge, spots: readonly Spot[], long: number, tall: number, width: number, coat: Coat = RUBBER) =>
  spots.forEach(([x, z]) => f.side([...arc(x + long - tall / 2, z, tall / 2, -90, 90, 3), ...arc(x + tall / 2, z, tall / 2, 90, 270, 3)], width + 0.012, coat, 0))

export const seam = (f: Forge, path: readonly Spot[], width: number) => f.band(path, 0.035, width + 0.008, RUBBER, 0)

export const post = (f: Forge, x: number, z: number, tall: number, coat: Coat = DARK) => {
  f.block([x - 0.08, x + 0.08], [z, z + tall], 0.11, coat, 0.02)
  f.block([x - 0.085, x - 0.07], [z + tall - 0.22, z + tall - 0.02], 0.07, LIME, 0)
}

export const notch = (f: Forge, x: number, z: number, tall = 0.34, wide = 0.6, coat: Coat = DARK) => {
  f.block([x - 0.16, x + 0.16], [z - 0.02, z + tall * 0.45], wide, coat, 0.03)
  for (const y of [-1, 1]) f.block([x - 0.16, x + 0.16], [z + tall * 0.3, z + tall], wide * 0.36, coat, 0.03, (y * wide) / 3.1)
}

export function scope(f: Forge, from: number, to: number, z: number, size: number, coat: Coat = DARK, low = z - size * 1.9) {
  const long = to - from
  const middle = from + long * 0.47
  f.turn([
    [from, size * 1.02], [from + 0.12, size * 1.14], [from + long * 0.07, size * 1.14], [from + long * 0.08, size * 1.06], [from + long * 0.15, size * 1.06], [from + long * 0.16, size * 1.12], [from + long * 0.19, size * 1.12],
    [from + long * 0.24, size * 0.74], [middle - long * 0.08, size * 0.74], [middle - long * 0.07, size * 0.96], [middle + long * 0.07, size * 0.96], [middle + long * 0.08, size * 0.74], [from + long * 0.7, size * 0.74],
    [from + long * 0.8, size * 1.26], [to - 0.5, size * 1.3], [to - 0.46, size * 1.36], [to - 0.1, size * 1.36], [to, size * 1.24],
  ], z, coat, 0, 28)
  for (const x of [from + long * 0.1, from + long * 0.12, from + long * 0.14]) f.turn([[x, size * 1.085], [x + 0.06, size * 1.085]], z, RUBBER, 0, 28, 3)
  f.turn([[from - 0.012, size * 0.9], [from + 0.01, size * 0.86]], z, GLASS, 0, 24)
  f.turn([[to - 0.01, size * 1.12], [to + 0.012, size * 1.06]], z, GLASS, 0, 24)
  for (const [y, up] of [[0, 1], [-1, 0], [1, 0]] as const) {
    const out = (reach: number): Point3 => [middle, y * size * reach, z + up * size * reach]
    f.rod(out(0.8), out(1.5), size * 0.56, coat, size * 0.56, 16)
    f.rod(out(1.5), out(1.92), size * 0.62, RUBBER, size * 0.58, 16)
    f.rod(out(1.92), out(1.96), size * 0.4, y ? coat : WHITE, size * 0.4, 12)
  }
  for (const part of [0.31, 0.63]) {
    const x = from + long * part
    clamp(f, x, z, size * 0.98, low, coat)
    for (const y of [-1, 1]) f.rod([x, y * size * 1.04, z - size * 0.02], [x, y * size * 1.2, z - size * 0.02], 0.13, BRIGHT, 0.13, 8)
  }
}

function clamp(f: Forge, x: number, z: number, size: number, low: number, coat: Coat) {
  const ring = (wide: number): Spot[] => [...arc(0, z, wide, -62, 242, 12), [-wide * 0.42, low], [wide * 0.42, low]]
  f.loft([[x - 0.3, ring(size)], [x + 0.3, ring(size)]] as Ring[], coat)
}

export function dot(f: Forge, x: number, z: number, coat: Coat = DARK) {
  f.block([x, x + 2.1], [z, z + 0.42], 0.95, coat, 0.08)
  f.band([...arc(x + 1.5, z + 1.08, 0.7, -60, 240, 10)], 0.1, 0.5, coat, 0.03, 0, false)
  f.block([x + 1.1, x + 1.9], [z + 0.36, z + 0.6], 0.9, coat, 0.05)
  f.side(arc(x + 1.5, z + 1.08, 0.64, 0, 360, 14).slice(1), 0.06, GLASS, 0)
}

export function suppressor(f: Forge, from: number, to: number, z: number, size: number, coat: Coat = DARK) {
  f.turn([[from, size * 0.7], [from + 0.2, size * 0.92], [from + 0.9, size * 0.92], [from + 1, size], [to - 0.55, size], [to - 0.45, size * 0.94], [to - 0.12, size * 0.94], [to, size * 0.8]], z, coat, 0, 24)
  for (let x = from + 0.28; x < from + 0.82; x += 0.14) f.turn([[x, size * 0.935], [x + 0.06, size * 0.935]], z, RUBBER, 0, 24, 3)
  for (let x = from + 2.4; x < to - 1.4; x += 1.9) f.turn([[x, size + 0.006], [x + 0.05, size + 0.006]], z, RUBBER, 0, 24, 3)
  f.turn([[to - 0.012, size * 0.34], [to + 0.012, size * 0.34]], z, RUBBER, 0, 14)
}

export const bore = (f: Forge, x: number, z: number, size = 0.2, y = 0) => f.turn([[x - 0.012, size], [x + 0.012, size]], z, RUBBER, y, 12)

export function bullets(f: Forge, at: Point3, count: number, step: Spot) {
  for (let index = 0; index < count; index++) {
    const [x, z] = [at[0] + step[0] * index, at[2] + step[1] * index]
    f.rod([x, at[1], z], [x + 1.4, at[1], z], 0.17, BRASS, 0.17, 8)
    f.rod([x + 1.4, at[1], z], [x + 2.1, at[1], z], 0.14, AMBER, 0.03, 8)
  }
}

export const pad = (f: Forge, x: number, low: number, high: number, width: number, thick = 0.5) =>
  f.side([[x, low + 0.15], [x - thick * 0.7, low], [x - thick, low + 0.3], [x - thick, high - 0.3], [x - thick * 0.7, high], [x, high - 0.1]], width, RUBBER, 0.14)

export { arc, curve, oval }
