import type { Point3 } from '../world/rays'
import { type Paint, Sculpt } from './sculpt'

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

export function sculptHand(s: Sculpt, side: 1 | -1, { fingers, thumb }: Grasp, { glove, pad, accent }: Gloves, detail: number): Sculpt {
  s.side([[0, -0.5], [3.7, -0.6], [4.05, 0], [3.6, 0.62], [0.2, 0.6]], 3.3, glove, 0.5)
  s.block([1, 3], [0.5, 0.86], 2.2, pad, 0.16, side * 0.1)
  s.block([1.4, 2.6], [0.82, 0.95], 0.5, accent, 0.05, side * 0.1)
  fingers.forEach((curl, finger) => {
    const y = PLACES[finger]! * side
    const size = SIZES[finger]!
    let at: Point3 = [3.65, y, 0.04]
    let angle = 0
    s.ball([3.72, y, 0.16], [size * 1.18, size * 1.05, size * 1.05], pad, detail)
    curl.forEach((turn, part) => {
      angle += (turn * Math.PI) / 180
      const length = LENGTHS[finger]![part]!
      const next: Point3 = [at[0] + Math.cos(angle) * length, y * (1 - part * 0.02), at[2] - Math.sin(angle) * length]
      s.capsule(at, next, size * (1 - part * 0.07), glove, size * (0.93 - part * 0.07), detail)
      if (part === 0) s.capsule([(at[0] * 2 + next[0]) / 3 + Math.sin(angle) * size * 0.5, y, (at[2] * 2 + next[2]) / 3 + Math.cos(angle) * size * 0.5], [(at[0] + next[0] * 2) / 3 + Math.sin(angle) * size * 0.5, y, (at[2] + next[2] * 2) / 3 + Math.cos(angle) * size * 0.5], size * 0.62, pad, size * 0.56, detail)
      at = next
    })
  })
  const [root, middle, tip] = thumb.map(([x, y, z]): Point3 => [x, y * side, z]) as [Point3, Point3, Point3]
  s.capsule(root, middle, 0.62, glove, 0.5, detail)
  s.capsule(middle, tip, 0.48, glove, 0.4, detail)
  s.turn([[-1.3, 1.34], [-0.9, 1.46], [0.1, 1.42], [0.5, 1.26]], 0, pad, 0, detail * 2)
  return s
}
