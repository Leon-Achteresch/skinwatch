import type { Coat, Forge, Spot } from './forge'
import type { Facts, Plan } from './guns'
import { arc, bore, BRASS, BRIGHT, DARK, handle, LIME, magazine, notch, pins, POLY, RUBBER, seam, skin, SLATE, STEEL, suppressor, teeth, trigger, WHITE, WOOD, YELLOW } from './parts'

interface Handgun {
  length: number
  tall: number
  slide: Coat
  frame: Coat
  thick?: number
  grip?: number
  lean?: number
  out?: number
  nose?: number
  isSquare?: boolean
  hasHammer?: boolean
  hasRail?: boolean
  hasSafety?: boolean
  open?: Spot
}

const BACK = -2.1
const LOW = 2.35

function grooves(s: Forge, from: number, count: number, z: Spot, width: number, lean = 0.12) {
  for (let index = 0; index < count; index++) s.side([[from + index * 0.2, z[0]], [from + index * 0.2 + 0.09, z[0]], [from + index * 0.2 + 0.09 - lean, z[1]], [from + index * 0.2 - lean, z[1]]], width + 0.012, RUBBER, 0)
}

function sights(s: Forge, back: number, front: number, high: number, wide: number) {
  notch(s, back + 0.42, high, 0.3, wide * 0.66)
  for (const y of [-1, 1]) s.block([back + 0.25, back + 0.262], [high + 0.14, high + 0.25], 0.07, WHITE, 0, (y * wide * 0.66) / 3.1)
  s.side([[front - 0.75, high], [front - 0.35, high], [front - 0.42, high + 0.27], [front - 0.72, high + 0.27]], 0.15, DARK, 0.03)
  s.block([front - 0.74, front - 0.725], [high + 0.1, high + 0.22], 0.08, WHITE, 0)
}

function handgun(b: Forge, m: Forge, s: Forge, { length, tall, slide, frame, thick = 1.02, grip = 4.3, lean = 1.25, out = 0.12, nose = 0.16, isSquare = false, hasHammer = false, hasRail = false, hasSafety = false, open }: Handgun) {
  const front = BACK + length
  const high = LOW + tall
  const [top, body] = [skin(slide), skin(frame, 2)]
  const bore_ = high - 0.44
  const outline: Spot[] = open
    ? [[BACK, LOW + 0.06], [front, LOW + 0.06], [front, high - nose], [front - nose, high], [open[1] + 0.2, high], [open[1], high - 0.56], [open[0], high - 0.56], [open[0] - 0.2, high], [BACK + 0.2, high], [BACK, high - 0.25]]
    : [[BACK, LOW + 0.06], [front, LOW + 0.06], [front, high - nose], [front - nose * 1.3, high], [BACK + 0.2, high], [BACK, high - 0.25]]
  s.side(outline, thick, top, 0.15)
  grooves(s, BACK + 0.3, 7, [LOW + 0.2, high - 0.17], thick)
  if (!open) {
    const [from, to] = [BACK + length * 0.44, BACK + length * 0.63]
    s.block([from, to], [high - 0.36, high + 0.006], thick * 0.5 + 0.01, RUBBER, 0, -thick * 0.25)
    s.block([from + 0.07, to - 0.34], [high - 0.3, high + 0.014], thick * 0.36, BRIGHT, 0.02, -thick * 0.2)
    s.block([to - 0.26, to - 0.05], [high - 0.22, high - 0.1], 0.03, STEEL, 0, -thick / 2 - 0.012)
  }
  sights(s, BACK, front, high, thick)
  seam(s, [[BACK + 0.1, LOW + 0.22], [front - 0.05, LOW + 0.22]], thick)
  b.turn([[BACK + length * 0.36, 0.3], [front + out, 0.3]], bore_, STEEL, 0, 14)
  bore(b, front + out, bore_, 0.19)
  b.rod([front - 1.2, 0, LOW + 0.3], [front + 0.02, 0, LOW + 0.3], 0.15, DARK, 0.15, 10)
  b.side([[BACK + 0.1, LOW + 0.05], [front - 0.22, LOW + 0.05], [front - 0.28, LOW - 0.42], [front - 0.9, LOW - 0.62], [0.9, LOW - 0.62], [0.9, 1.5], [-1.5, 1.6], [BACK - 0.42, LOW - 0.26], [BACK - 0.36, LOW - 0.02]], thick * 0.96, body, 0.13)
  if (hasRail) teeth(b, front - 2.3, front - 0.9, LOW - 0.6, thick * 0.72, frame, -1)
  b.side([[0.1, LOW - 0.06], [1.9, LOW - 0.03], [1.95, LOW - 0.2], [0.7, LOW - 0.3], [0.1, LOW - 0.27]], 0.07, DARK, 0.025, thick * 0.48 + 0.03)
  b.block([front - 3, front - 2.5], [LOW - 0.34, LOW - 0.16], thick + 0.06, DARK, 0.04)
  handle(b, body, -0.1, 2, grip, lean, thick * 1.12)
  b.side([[-1.32 - lean * 0.2, 1.05], [0.32 - lean * 0.2, 1.05], [0.42 - lean * 0.86, 2.55 - grip], [-1.3 - lean * 0.86, 2.78 - grip]], thick * 1.12 + 0.035, frame[2] > 0.5 ? WOOD : RUBBER, 0.04)
  trigger(b, body, 0, 2, 1.28, isSquare)
  pins(b, [[1.4, 2.02], [-1.3, 1.82]], thick * 0.98, DARK, 0.09)
  if (hasHammer) b.side([[BACK + 0.05, LOW + 0.1], [BACK - 0.3, LOW + 0.3], [BACK - 0.52, LOW + 0.72], [BACK - 0.36, LOW + 0.8], [BACK + 0.05, LOW + 0.56]], 0.26, DARK, 0.05)
  if (hasSafety) b.side([[-1.9, LOW - 0.12], [-0.5, LOW - 0.02], [-0.45, LOW - 0.2], [-1.7, LOW - 0.36]], 0.09, DARK, 0.03, thick * 0.48 + 0.04)
  m.side([[-1.3 - lean * 0.45, 0.2], [0.55 - lean * 0.45, 0.2], [0.82 - lean, 1.75 - grip], [-1.35 - lean * 0.9, 2.05 - grip]], thick * 0.78, DARK, 0.1)
  m.side([[1.02 - lean, 1.9 - grip], [1.1 - lean, 1.56 - grip], [-1.55 - lean * 0.9, 1.84 - grip], [-1.55 - lean * 0.9, 2.18 - grip]], thick * 1.08, POLY, 0.08)
  return { front, high, bore: bore_ }
}

const hand = (length: number, spare: number, more: Partial<Facts> = {}): Facts => ({
  hold: 'pistol', fore: [0.2, 0.2, -0.4], muzzle: [length - 2, 0, 3.1], eject: [1, -0.5, 3.4], spare, gap: 10, kick: 0.9, reload: 2.2, ...more,
})

export const PISTOLS: Record<string, Plan> = {
  'Glock-18': { ...hand(7.6, 120), make: (b, m, s) => void handgun(b, m, s, { length: 7.6, tall: 1.2, slide: DARK, frame: POLY, nose: 0.1, isSquare: true, hasRail: true }) },
  'USP-S': {
    ...hand(15.4, 24, { quiet: true, kick: 0.7 }),
    make: (b, m, s) => {
      const { front, bore: z } = handgun(b, m, s, { length: 8, tall: 1.32, slide: DARK, frame: POLY, out: 0.5, nose: 0.3, isSquare: true, hasHammer: true, hasRail: true, hasSafety: true })
      suppressor(b, front + 0.4, 13.4, z, 0.62, skin(SLATE))
    },
  },
  P2000: { ...hand(7.2, 52), make: (b, m, s) => void handgun(b, m, s, { length: 7.2, tall: 1.3, slide: STEEL, frame: POLY, lean: 1.1, nose: 0.24, hasHammer: true, hasRail: true }) },
  P250: { ...hand(7.2, 26, { kick: 1.1 }), make: (b, m, s) => void handgun(b, m, s, { length: 7.2, tall: 1.4, slide: SLATE, frame: DARK, lean: 1.2, nose: 0.2, hasHammer: true, hasRail: true }) },
  'Five-SeveN': { ...hand(8.2, 100), make: (b, m, s) => void handgun(b, m, s, { length: 8.2, tall: 1.2, slide: POLY, frame: [0x3a3d40, 0.6, 0], lean: 1.2, nose: 0.36, hasRail: true, hasSafety: true, thick: 1.08 }) },
  'CZ75-Auto': {
    ...hand(8, 12, { gap: 6.4, reload: 2.8 }),
    make: (b, m, s) => {
      handgun(b, m, s, { length: 8, tall: 1.1, slide: STEEL, frame: STEEL, lean: 1.5, nose: 0.2, hasHammer: true, hasSafety: true })
      magazine(m, DARK, 4.55, 1.7, 1.2, 3.4, 0.8, 8, 0, [0], POLY)
    },
  },
  'Tec-9': {
    ...hand(12, 90, { fore: [5.4, 0, 1.6], muzzle: [9.8, 0, 3.4], reload: 2.5 }),
    make: (b, m, s) => {
      const metal = skin(DARK)
      b.turn([[-3.9, 0.6], [-3.7, 0.78], [5.6, 0.78]], 3.4, metal, 0, 24)
      b.side([[-3.4, 2.1], [5.2, 2], [5.2, 3.1], [-3.4, 3.2]], 1.16, skin(POLY, 2), 0.14)
      handle(b, POLY, 0, 2.2, 4.2, 1.2, 1.2)
      trigger(b, POLY, 0, 2.1, 1.3, true)
      b.turn([[5.6, 0.6], [9.5, 0.6], [9.6, 0.5]], 3.4, metal, 0, 20)
      for (const x of [6.1, 7, 7.9, 8.8]) {
        b.block([x, x + 0.5], [3.28, 3.52], 1.22, RUBBER, 0)
        b.block([x, x + 0.5], [2.79, 4.01], 0.24, RUBBER, 0)
      }
      bore(b, 9.6, 3.4, 0.22)
      b.side([[4.6, 4.15], [5.4, 4.15], [5.3, 4.6], [4.9, 4.6]], 0.14, DARK, 0.03)
      notch(b, -3.2, 4.16, 0.34, 0.6)
      port(b, 0.4, 2.6)
      b.band([[-3.6, 2.6], [-4.3, 2.3], [-4.4, 1.6]], 0.14, 0.4, STEEL, 0.04)
      magazine(m, skin(STEEL, 2), 4.35, 2.1, 1.5, 6.2, 0.84, 1, 0, [0])
      s.rod([0.2, 0.6, 3.6], [0.2, 1.5, 3.7], 0.2, BRIGHT)
    },
  },
  'Dual Berettas': {
    ...hand(8.6, 120, { hold: 'twin', reload: 3.6 }),
    make: (b, m, s) => void handgun(b, m, s, { length: 8.6, tall: 1.15, slide: BRIGHT, frame: STEEL, lean: 1.4, out: 0.5, nose: 0.2, hasHammer: true, hasSafety: true, open: [1, 4.9] }),
  },
  'Desert Eagle': {
    ...hand(10.6, 35, { kick: 2.2, gap: 14, muzzle: [8.6, 0, 3.45] }),
    make: (b, m, s) => {
      const [top, body] = [skin(BRIGHT), skin(SLATE, 2)]
      const ring = (wide: number, low: number, high: number): Spot[] => [[wide / 2, low], [wide / 2, low + (high - low) * 0.52], [wide * 0.27, high], [-wide * 0.27, high], [-wide / 2, low + (high - low) * 0.52], [-wide / 2, low]]
      b.loft([[2.5, ring(1.2, 2.45, 4.08)], [8.2, ring(1.2, 2.45, 4.08)], [8.5, ring(1.1, 2.55, 4)]], top)
      for (let x = 3; x < 8; x += 0.46) b.block([x, x + 0.22], [4.06, 4.17], 0.56, top, 0.03)
      b.side([[7.6, 4.08], [8.3, 4.08], [8.2, 4.42], [7.8, 4.42]], 0.16, DARK, 0.03)
      b.block([7.585, 7.6], [4.2, 4.34], 0.08, WHITE, 0)
      bore(b, 8.51, 3.45, 0.3)
      b.side([[2.5, 2.02], [8.2, 2.02], [8.4, 2.25], [8.4, 2.5], [2.5, 2.5]], 1.04, body, 0.14)
      s.side([[-2.1, 2.42], [2.5, 2.42], [2.5, 4.08], [-1.6, 4.08], [-2.1, 3.76]], 1.2, top, 0.18)
      grooves(s, -1.8, 8, [2.62, 3.9], 1.2, 0.18)
      notch(s, -1.66, 4.08, 0.32, 0.8)
      s.block([0.7, 2.3], [3.7, 4.086], 0.62, RUBBER, 0, -0.3)
      s.block([0.78, 2], [3.76, 4.094], 0.44, STEEL, 0.02, -0.24)
      b.side([[-1.9, 3.3], [-0.9, 3.36], [-0.86, 3.12], [-1.7, 2.98]], 0.1, DARK, 0.03, 0.64)
      b.side([[-2, 2.44], [2.5, 2.44], [2.5, 2.02], [3.5, 2.02], [3.5, 1.7], [0.9, 1.7], [0.9, 1.5], [-1.5, 1.6], [-2.6, 2.1], [-2.5, 2.36]], 1.16, body, 0.14)
      b.band([[0.85, 1.74], [0.9, 0.92], [1.2, 0.7], [3.3, 0.72], [3.62, 1], [3.55, 1.72]], 0.15, 0.56, body, 0.04)
      b.band([[2.1, 1.75], [1.88, 1.3], [1.95, 0.98]], 0.13, 0.26, BRIGHT, 0.04)
      b.side([[-2.05, 2.5], [-2.4, 2.7], [-2.62, 3.1], [-2.44, 3.2], [-2.05, 2.96]], 0.26, DARK, 0.05)
      handle(b, body, -0.1, 2, 4.7, 1.2, 1.32)
      b.side([[-1.42, 1.1], [0.2, 1.1], [-0.5, -1.95], [-2.3, -1.7]], 1.36, RUBBER, 0.05)
      pins(b, [[1.5, 2.1], [-1.2, 1.85]], 1.16, DARK, 0.1)
      m.side([[-1.9, 0.2], [0, 0.2], [-0.4, -2.85], [-2.5, -2.55]], 0.9, DARK, 0.1)
      m.side([[-0.18, -2.74], [-0.1, -3.08], [-2.72, -2.8], [-2.72, -2.46]], 1.36, STEEL, 0.08)
    },
  },
  'R8 Revolver': {
    ...hand(11.2, 8, { kick: 2.4, gap: 32, muzzle: [9.2, 0, 3.55] }),
    make: (b, m, s) => {
      const metal = skin(STEEL)
      b.side([[-2, 2], [0.9, 1.9], [0.9, 2.2], [3.7, 2.1], [3.7, 4.25], [0.7, 4.3], [0.5, 4.02], [-1, 4.3], [-2.2, 3.4]], 0.9, metal, 0.2, 0, [[[0.95, 2.3], [3.55, 2.3], [3.55, 3.95], [0.95, 3.95]]])
      b.side([[3.6, 2.5], [8.6, 2.7], [9, 3], [9, 4], [3.6, 4.1]], 0.84, metal, 0.24)
      b.side([[3.7, 4.05], [9, 3.98], [9, 4.2], [3.7, 4.3]], 0.4, DARK, 0.06)
      for (const x of [4.6, 5.9, 7.2]) b.side([...arc(x + 0.7, 4.14, 0.07, -90, 90, 2), ...arc(x, 4.14, 0.07, 90, 270, 2)], 0.412, RUBBER, 0)
      b.turn([[3.7, 0.24], [8.4, 0.24], [8.6, 0.16]], 2.72, STEEL, 0, 10)
      bore(b, 9.01, 3.55, 0.28)
      b.side([[8.1, 4.2], [8.9, 4.2], [8.8, 4.62], [8.4, 4.62]], 0.16, DARK, 0.03)
      b.block([8.085, 8.1], [4.4, 4.56], 0.09, LIME, 0)
      notch(b, -0.4, 4.26, 0.3, 0.6)
      handle(b, WOOD, -0.2, 2.2, 4.6, 1.9, 1.24)
      trigger(b, STEEL)
      b.side([[0.7, 2.9], [0.95, 2.9], [0.95, 3.4], [0.7, 3.4]], 0.3, DARK, 0.05, 0.4)
      m.turn([[0.98, 0.74], [1.2, 0.92], [3.3, 0.92], [3.52, 0.8]], 3.12, skin(BRIGHT, 2), 0, 24)
      for (let turn = 0; turn < 6; turn++) m.capsule([1.5, Math.cos(turn * 1.047 + 0.52) * 0.86, 3.12 + Math.sin(turn * 1.047 + 0.52) * 0.86], [3.5, Math.cos(turn * 1.047 + 0.52) * 0.86, 3.12 + Math.sin(turn * 1.047 + 0.52) * 0.86], 0.2, DARK, 0.2, 8)
      s.side([[-1.9, 3.4], [-1.3, 3.4], [-1.7, 4.8], [-2.5, 5], [-2.4, 4.7]], 0.36, BRIGHT, 0.06)
    },
  },
  'Zeus x27': {
    hold: 'zap', fore: [0.2, 0.2, -0.4], muzzle: [6.2, 0, 3], eject: [1, 0, 3], spare: 0, gap: 30, kick: 0.8, reload: 2,
    make: (b) => {
      b.side([[-1.8, 2.2], [4.6, 2], [5.6, 2.6], [5.6, 4], [-1.2, 4.3], [-2, 3.4]], 1.3, skin(DARK), 0.3)
      b.side([[2.6, 2.1], [5.7, 2.4], [5.8, 3.9], [3.4, 4.2]], 1.36, skin(YELLOW, 2), 0.2)
      b.block([-0.8, 1.8], [2.9, 3.6], 1.34, LIME, 0.1)
      seam(b, [[-1.7, 3.8], [3.2, 3.85]], 1.3)
      b.block([-1.2, 0.6], [4.26, 4.42], 0.5, DARK, 0.04)
      handle(b, DARK, 0, 2.2, 4.4, 1.3, 1.24)
      trigger(b, YELLOW, 0, 2.1, 1.3, true)
      for (const y of [-0.3, 0.3]) b.rod([5.6, y, 3.3], [6.1, y, 3.3], 0.12, BRASS)
    },
  },
}

function port(b: Forge, from: number, to: number) {
  b.side([...arc(to - 0.3, 3.6, 0.34, -90, 90, 4), ...arc(from + 0.3, 3.6, 0.34, 90, 270, 4)], 0.04, RUBBER, 0, -0.775)
  b.block([from + 0.2, to - 0.6], [3.4, 3.8], 0.03, BRIGHT, 0.01, -0.8)
}
