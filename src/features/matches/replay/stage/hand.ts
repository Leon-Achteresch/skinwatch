import type { Point3 } from '../world/rays'
import { type Axes, orb, type Paint, type Ring, type Sculpt, strung } from './sculpt'

export type Curl = readonly [number, number, number]

export interface Grasp {
  fingers: readonly [Curl, Curl, Curl, Curl]
  thumb: readonly [Point3, Point3, Point3]
}

export interface Gloves {
  glove: Paint
  pad: Paint
  accent: Paint
}

const round = (one: number, two: number, three: number): Curl => [one, two, three]
const FIRM: Curl = round(58, 66, 48)

export const GRASPS = {
  trigger: { fingers: [round(16, 42, 26), FIRM, FIRM, FIRM], thumb: [[0.8, 1.2, -0.4], [2.2, 2, -1.1], [3.4, 1.7, -1.9]] },
  hold: { fingers: [round(44, 58, 40), round(46, 60, 40), round(48, 60, 42), round(50, 62, 44)], thumb: [[0.8, 1.3, -0.2], [2.2, 2.7, -0.6], [3.2, 4, -1]] },
  round: { fingers: [round(40, 50, 40), round(42, 52, 42), round(44, 54, 44), round(50, 56, 46)], thumb: [[0.8, 1.2, -0.5], [2, 1.9, -1.7], [3.1, 1.3, -2.7]] },
  fist: { fingers: [round(74, 88, 60), round(76, 90, 60), round(78, 90, 60), round(80, 92, 60)], thumb: [[0.9, 1.2, -0.6], [2.3, 1.2, -1.6], [3.4, 0.4, -2.1]] },
  open: { fingers: [round(12, 18, 12), round(10, 16, 12), round(14, 18, 12), round(18, 22, 14)], thumb: [[0.8, 1.3, -0.2], [2, 2.3, -0.5], [3.1, 2.8, -0.8]] },
} as const satisfies Record<string, Grasp>

const LENGTHS = [[1.6, 1.05, 0.8], [1.78, 1.15, 0.85], [1.66, 1.08, 0.82], [1.32, 0.84, 0.7]] as const
const PLACES = [1.22, 0.42, -0.38, -1.14] as const
const SIZES = [0.42, 0.44, 0.42, 0.37] as const
const FLAT: Axes = [[1, 0, 0], [0, 0, 1]]
const DARK = 0.5

const between = (from: Point3, to: Point3, part: number): Point3 => [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part, from[2] + (to[2] - from[2]) * part]

export function sculptHand(s: Sculpt, side: 1 | -1, { fingers, thumb }: Grasp, { glove, pad, accent }: Gloves, detail: number): Sculpt {
  const isFine = detail >= 12
  const around = isFine ? 8 : 4
  const middle = 0.05 * side
  const palm = (x: number, thick: number, wide: number, more: Partial<Ring> = {}): Ring => ({ at: [x, middle, 0.02], half: [thick, wide], paint: glove, power: 3, ...more })
  s.loft([palm(-0.3, 0.7, 1.3), palm(0.4, 0.78, 1.5), palm(1.5, 0.82, 1.66), palm(2.7, 0.78, 1.72, { shade: 0.92 }), palm(3.5, 0.68, 1.7, { shade: 0.8 }), palm(3.92, 0.5, 1.62, { shade: 0.8 })], { sides: isFine ? 12 : 6 })
  if (isFine) {
    s.loft(orb([1.25, 1.12 * side, -0.48], [1.3, 0.72, 0.62], glove, 3), { sides: 8, ends: [false, false] })
    s.loft(orb([1.85, middle, 0.66], [1.2, 1.22, 0.3], pad, 2, undefined, { power: 3.4 }), { sides: 8, ends: [false, false] })
    s.loft(orb([1.85, middle, 0.92], [0.62, 0.3, 0.1], accent, 1, undefined, { power: 3.4 }), { sides: 6, ends: [false, false] })
  }
  const cuff = (x: number, thick: number, wide: number, paint: Paint, shade = 1): Ring => ({ at: [x, middle, 0], half: [thick, wide], paint, power: 2.5, shade })
  const wrist = [cuff(0.7, 0.8, 1.45, glove), cuff(0.1, 1.3, 1.66, glove, 0.85), cuff(-0.28, 1.34, 1.7, pad, 0.8), cuff(-0.32, 1.48, 1.82, pad), cuff(-0.86, 1.5, 1.84, pad), cuff(-0.9, 1.38, 1.74, glove, 0.8), cuff(-2, 1.72, 1.98, glove), cuff(-2.2, 1.8, 2.04, glove), cuff(-2.24, 1.6, 1.84, glove, DARK), cuff(-1.5, 1.42, 1.66, glove, DARK * 0.7)]
  s.loft(isFine ? wrist : [wrist[0]!, wrist[3]!, wrist[4]!, wrist[7]!], { sides: isFine ? 14 : 6, ends: [false, !isFine] })
  if (isFine) s.loft(orb([-0.59, middle, 1.56], [0.4, 0.62, 0.12], accent, 1, undefined, { power: 3.4 }), { sides: 6, ends: [false, false] })
  fingers.forEach((curl, finger) => {
    const y = PLACES[finger]! * side
    const size = SIZES[finger]!
    let at: Point3 = [3.65, y, 0.04]
    let angle = 0
    const points: Point3[] = [[3.1, y, 0.04], at]
    const sizes = [size * 1.08, size * 1.08]
    const padded = [false, false]
    curl.forEach((turn, part) => {
      angle += (turn * Math.PI) / 180
      const length = LENGTHS[finger]![part]!
      const next: Point3 = [at[0] + Math.cos(angle) * length, y * (1 - part * 0.02), at[2] - Math.sin(angle) * length]
      const thick = size * (1 - part * 0.07)
      if (isFine) for (const share of part === 0 ? [0.22, 0.8] : [0.5]) {
        points.push(between(at, next, share))
        sizes.push(thick * 0.97)
        padded.push(part === 0 && share < 0.5)
      }
      points.push(next)
      sizes.push(part === 2 ? thick * 0.9 : thick * 1.06)
      padded.push(false)
      at = next
    })
    const tip: Point3 = [Math.cos(angle), 0, -Math.sin(angle)]
    for (const [far, wide] of isFine ? ([[0.55, 0.72], [0.82, 0.3]] as const) : ([[0.6, 0.5]] as const)) {
      points.push([at[0] + tip[0] * size * far, at[1], at[2] + tip[2] * size * far])
      sizes.push(size * 0.8 * wide)
      padded.push(false)
    }
    s.loft(strung(points, (_, index) => ({ half: [sizes[index]! * 0.94, sizes[index]!], paint: padded[index] ? (turn) => (Math.abs(turn) < 0.8 ? pad : glove) : glove, shade: index < 2 ? 0.8 : 1 })), { sides: around, ends: [false, true] })
    if (isFine) s.loft(orb([3.7, y, 0.3], [size * 1.2, size * 1.02, size * 0.72], pad, 2), { sides: 6, ends: [false, false] })
  })
  const [root, joint, end] = thumb.map(([x, y, z]): Point3 => [x, y * side, z]) as [Point3, Point3, Point3]
  const reach = Math.hypot(end[0] - joint[0], end[1] - joint[1], end[2] - joint[2])
  const over: Point3[] = (isFine ? [0.3, 0.42] : [0.3]).map((far) => between(joint, end, 1 + far / reach))
  const bones: Point3[] = [[0.1, 0.45 * side, -0.2], root, ...(isFine ? [between(root, joint, 0.5)] : []), joint, ...(isFine ? [between(joint, end, 0.5)] : []), end, ...over]
  const thick = isFine ? [0.8, 0.66, 0.58, 0.56, 0.49, 0.45, 0.34, 0.14] : [0.8, 0.66, 0.56, 0.45, 0.26]
  s.loft(strung(bones, (_, index) => ({ half: [thick[index]!, thick[index]!], paint: glove })), { sides: around, axes: FLAT, ends: [false, true] })
  return s
}
