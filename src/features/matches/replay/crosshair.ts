import type { Pose } from './decode'

export type Shape = 'cross' | 'circle' | 'dot' | 'square' | 'corners'
export type Tint = [number, number, number, number]

export interface Crosshair {
  shape: Shape
  moves: 'always' | 'shots' | 'never'
  gap: number
  length: number
  thickness: number
  height: number
  color: Tint
  rim: { width: number; color: Tint } | null
  dot: boolean
  isT: boolean
}

const LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789'
const FORMS = [
  { code: new RegExp(`^CS([${LETTERS}]{44})$`), bytes: 32, isNew: true },
  { code: new RegExp(`^CSGO-([${LETTERS}]{5}(?:-[${LETTERS}]{5}){4})$`), bytes: 18, isNew: false },
] as const
const SHAPES: Shape[] = ['cross', 'circle', 'cross', 'circle', 'cross', 'cross', 'dot', 'corners', 'square', 'corners']
const MOVING = [0, 1, 2, 7]
const SHOT_FEEDBACK = 5
const CLASSIC_STATIC = 4
const CLASSIC_COLORS = [[250, 50, 50], [50, 250, 50], [250, 250, 50], [50, 50, 250], [50, 250, 250]]
const CLASSIC_HEIGHT = 1080
const CLASSIC_UNIT = CLASSIC_HEIGHT / 480
const CLASSIC_GAP = 4
const RIMS = [0, 1, 0.5]

const signed = (value: number, bits: number) => (value << (32 - bits)) >> (32 - bits)
const tint = ([red, green, blue]: number[], alpha: number): Tint => [red! / 255, green! / 255, blue! / 255, alpha / 255]
const movesOf = (style: number) => (MOVING.includes(style) ? 'always' : style === SHOT_FEEDBACK ? 'shots' : 'never')

function bytesOf(code: string): { bytes: number[]; isNew: boolean } | null {
  for (const { code: form, bytes: size, isNew } of FORMS) {
    const letters = form.exec(code)?.[1]?.replaceAll('-', '')
    if (!letters) continue
    let value = 0n
    for (const letter of [...letters].reverse()) value = value * 57n + BigInt(LETTERS.indexOf(letter))
    const bytes = Array.from({ length: size }, (_, index) => Number((value >> BigInt(8 * (size - 1 - index))) & 255n))
    const sum = bytes.slice(1).reduce((all, byte) => all + byte, 0)
    return value >> BigInt(8 * size) === 0n && bytes[0] === sum % 256 ? { bytes, isNew } : null
  }
  return null
}

function classic(bytes: number[]): Crosshair {
  const [flags, style] = [bytes[13]! >> 4, (bytes[13]! & 15) >> 1]
  const alpha = flags & 4 ? bytes[7]! : 255
  const thickness = Math.max(1, Math.round((bytes[12]! / 10) * CLASSIC_UNIT))
  return {
    shape: 'cross',
    moves: style === CLASSIC_STATIC ? 'never' : style === SHOT_FEEDBACK ? 'shots' : 'always',
    gap: Math.trunc(CLASSIC_GAP + signed(bytes[2]!, 8) / 10) + Math.ceil(thickness / 2),
    length: Math.round((bytes[14]! / 10) * CLASSIC_UNIT),
    thickness,
    height: CLASSIC_HEIGHT,
    color: tint(CLASSIC_COLORS[bytes[10]! & 7] ?? bytes.slice(4, 7), alpha),
    rim: bytes[10]! & 8 && bytes[3] ? { width: bytes[3]! / 2, color: tint([0, 0, 0], alpha) } : null,
    dot: (flags & 1) > 0,
    isT: (flags & 8) > 0,
  }
}

function inPixels(bytes: number[]): Crosshair {
  const [flags, version] = [bytes[2]!, bytes[1]!]
  const style = Math.min(flags & 15, SHAPES.length - 1)
  const rim = version === 3 ? (flags >> 5) & 1 : (bytes[13]! >> 4) & 3
  return {
    shape: SHAPES[style]!,
    moves: movesOf(style),
    gap: bytes[7]!,
    length: bytes[8]!,
    thickness: ((bytes[12]! >> 7) | (bytes[13]! << 1)) & 31,
    height: bytes[14]! | (bytes[15]! << 8),
    color: tint(bytes.slice(3, 6), bytes[6]!),
    rim: RIMS[rim] ? { width: RIMS[rim], color: tint([0, 0, 0], bytes[6]!) } : null,
    dot: (flags & 64) > 0,
    isT: (flags & 128) > 0,
  }
}

function current(bytes: number[]): Crosshair {
  const flags = bytes[4]!
  const style = Math.min(flags & 31, SHAPES.length - 1)
  const rim = RIMS[bytes[13]! >> 6]
  return {
    shape: SHAPES[style]!,
    moves: movesOf(style),
    gap: signed(bytes[14]! | (bytes[15]! << 8), 16),
    length: bytes[16]!,
    thickness: Math.min(bytes[13]! & 63, 32),
    height: bytes[2]! | (bytes[3]! << 8),
    color: tint(bytes.slice(5, 8), bytes[8]!),
    rim: rim ? { width: rim, color: tint(bytes.slice(9, 12), bytes[12]!) } : null,
    dot: (flags & 64) > 0,
    isT: (flags & 128) > 0,
  }
}

export interface Mark extends Pick<Crosshair, 'gap' | 'length' | 'thickness' | 'color' | 'dot' | 'isT'> {
  shape: number
  rim: number
  rimColor: Tint
}

const DRAWN: Shape[] = ['cross', 'circle', 'dot', 'square', 'corners']
const SPREAD_HEIGHT = 900
export const PLAIN: Crosshair = {
  shape: 'cross', moves: 'always', gap: 2, length: 11, thickness: 2, height: SPREAD_HEIGHT,
  color: [0.72, 0.94, 0.24, 0.95], rim: { width: 1, color: [0.02, 0.02, 0.02, 0.6] }, dot: false, isT: false,
}

export function markOf({ shape, moves, gap, length, thickness, height, color, rim, dot, isT }: Crosshair, tall: number, moving: number, shooting: number): Mark {
  const scale = tall / height
  const spread = ((moves === 'always' ? moving : 0) + (moves === 'never' ? 0 : shooting)) * (tall / SPREAD_HEIGHT)
  const thick = Math.max(1, Math.round(thickness * scale))
  return {
    shape: DRAWN.indexOf(shape),
    gap: Math.round(gap * scale + spread) - (thick % 2 ? 0.5 : 0),
    length: Math.round(length * scale),
    thickness: thick,
    rim: rim ? Math.max(1, Math.round(rim.width * scale)) : 0,
    rimColor: rim?.color ?? [0, 0, 0, 0],
    dot: dot || shape === 'dot',
    color, isT,
  }
}

const known = new Map<string, Crosshair | null>()

export function readCrosshair(code: string): Crosshair | null {
  const before = known.get(code)
  if (before !== undefined) return before
  const found = bytesOf(code)
  const read = !found ? null : found.isNew ? (found.bytes[1] === 1 ? current(found.bytes) : null) : found.bytes[1] === 1 ? classic(found.bytes) : found.bytes[1] === 3 || found.bytes[1] === 4 ? inPixels(found.bytes) : null
  const crosshair = read && read.height > 0 ? read : null
  known.set(code, crosshair)
  return crosshair
}

const SCOPED: Record<string, number> = { 'SSG 08': 230 }
const SETTLED = 20

export function unsteady({ weapon, vx, vy, airborne }: Pick<Pose, 'weapon' | 'vx' | 'vy' | 'airborne'>, sinceScoped: number): number {
  if (airborne) return 1
  const pace = Math.hypot(vx, vy) / (SCOPED[weapon] ?? 110)
  return Math.max(1 - sinceScoped / SETTLED, Math.min(1, Math.max(0, (pace - 0.34) / 0.61)) ** 0.5)
}
