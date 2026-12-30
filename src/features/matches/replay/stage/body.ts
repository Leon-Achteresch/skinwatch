import { type BufferGeometry, BufferAttribute, Matrix4, Vector3 } from 'three'
import type { Point3 } from '../world/rays'
import type { Dyes } from '../world/shading'
import type { GunLook } from './guns'
import { GRASPS, sculptHand } from './hand'
import { type Axes, joined, loft, type Lofting, orb, type Paint, type Ring, Sculpt, strung, type Tint, UPWARD } from './sculpt'

export const BONES = ['pelvis', 'belly', 'chest', 'head', 'armR', 'foreR', 'handR', 'armL', 'foreL', 'handL', 'thighR', 'shinR', 'footR', 'thighL', 'shinL', 'footL'] as const
export type BoneName = (typeof BONES)[number]

export const ARM = 11.4
export const FORE = 10.6
export const THIGH = 17.6
export const SHIN = 16.6
export const ANKLE = 3.4

const HIPS = 37.4
const CHEST = 50.7
const SHOULDER: Point3 = [0, 7.4, 55.9]
const HIP: Point3 = [0, 3.9, 35.8]
const HEAD: Point3 = [2, 0, 64]

const still = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z)
const hanging = (x: number, y: number, z: number) => new Matrix4().makeBasis(new Vector3(0, 0, -1), new Vector3(0, 1, 0), new Vector3(1, 0, 0)).setPosition(x, y, z)

export const REST: Record<BoneName, Matrix4> = {
  pelvis: still(0, 0, HIPS), belly: still(0, 0, (HIPS + CHEST) / 2), chest: still(0, 0, CHEST), head: still(...HEAD),
  armR: hanging(0, -SHOULDER[1], SHOULDER[2]), foreR: hanging(0, -SHOULDER[1], SHOULDER[2] - ARM), handR: hanging(0, -SHOULDER[1], SHOULDER[2] - ARM - FORE),
  armL: hanging(...SHOULDER), foreL: hanging(0, SHOULDER[1], SHOULDER[2] - ARM), handL: hanging(0, SHOULDER[1], SHOULDER[2] - ARM - FORE),
  thighR: hanging(0, -HIP[1], HIP[2]), shinR: hanging(0, -HIP[1], HIP[2] - THIGH), footR: still(0, -HIP[1], HIP[2] - THIGH - SHIN),
  thighL: hanging(...HIP), shinL: hanging(0, HIP[1], HIP[2] - THIGH), footL: still(0, HIP[1], HIP[2] - THIGH - SHIN),
}

export interface Outfit {
  side: 't' | 'ct'
  isMe: boolean
  helmet: boolean
}

interface Cloth {
  shirt: Paint
  pants: Paint
  vest: Paint
  pouch: Paint
  boots: Paint
  glove: number
  mask: Paint
  cap: Paint
  scarf: Paint
  accent: Paint
}

const SKIN: Paint = [0xb98562, 0.62, 0]
const BLACK: Paint = [0x1b1c20, 0.7, 0.05]
const STEEL: Paint = [0x6f7378, 0.4, 0.7]
const VISOR: Paint = [0x24384f, 0.1, 0.55]
const WHITE: Paint = [0xe9e4da, 0.35, 0]
const HAIR: Paint = [0x3b2a1f, 0.9, 0]
const LIME: Paint = [0xb8f03c, 0.5, 0]
const GLOVE: Paint = [0xffffff, 2.82, 0]
const PAD: Paint = [0xffffff, 4.88, 0]

const CLOTHES: Record<Outfit['side'], Cloth> = {
  t: {
    shirt: [0xa59470, 0.92, 0], pants: [0x524d40, 0.94, 0], vest: [0x5f4d33, 0.86, 0], pouch: [0x473a28, 0.88, 0], boots: [0x3a2d22, 0.78, 0],
    glove: 0x372f27, mask: [0x6f6a4a, 0.95, 0], cap: [0x7c3f29, 0.95, 0], scarf: [0x77714f, 0.96, 0], accent: [0xf5a524, 0.6, 0],
  },
  ct: {
    shirt: [0x5b6a7f, 0.9, 0], pants: [0x495465, 0.92, 0], vest: [0x35404d, 0.84, 0.02], pouch: [0x2a323d, 0.88, 0], boots: [0x24282e, 0.72, 0],
    glove: 0x2d343e, mask: [0x343e4a, 0.92, 0], cap: [0x3f4c5c, 0.7, 0.05], scarf: [0x5b6a7f, 0.9, 0], accent: [0x60a5fa, 0.6, 0],
  },
}

export const glovesOf = ({ side, isMe }: Pick<Outfit, 'side' | 'isMe'>) => ({ glove: GLOVE, pad: PAD, accent: isMe ? LIME : CLOTHES[side].accent, bare: side === 't' ? SKIN : null })

export function dye({ uDyes }: Dyes, side: Outfit['side'], look: GunLook | null) {
  const { glove, pouch } = CLOTHES[side]
  const [first = glove, second = pouch[0], third = first, fourth = third] = look?.colors ?? []
  for (const [index, color] of [first, second, third, fourth].entries()) uDyes.value[index]!.set(color).multiplyScalar(1 - (look?.wear ?? 0) * 0.35)
}

export const sleeveOf = (side: Outfit['side']) => CLOTHES[side].shirt

const index = Object.fromEntries(BONES.map((bone, at) => [bone, at])) as Record<BoneName, number>
const ease = (from: number, to: number, value: number) => {
  const part = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return part * part * (3 - 2 * part)
}
const fold = (seed: number, deep = 0.035, count = 3) => (angle: number) => 1 + deep * Math.sin(count * angle + seed * 1.7)
const dim = (way: number, least: number) => (angle: number) => 1 - (1 - least) * Math.max(0, Math.cos(angle - (way * Math.PI) / 2)) ** 2
const sides = (least: number) => (angle: number) => 1 - (1 - least) * Math.sin(angle) ** 4

type Row = readonly [far: number, front: number, wide: number, paint: Tint, more?: Partial<Ring>, off?: number]
type Skin = (far: number) => NonNullable<Ring['skin']>

const rings = (rows: readonly Row[], skin: Skin, isUp = false): Ring[] =>
  rows.map(([far, front, wide, paint, more, off = 0]) => ({ at: isUp ? [off, 0, far] : [far, 0, off], half: [front, wide], paint, skin: skin(far), ...more }))

const spine: Skin = (z) => (z < 44 ? [0, 1, ease(38.1, 43.3, z)] : z < 57 ? [1, 2, ease(44.8, 50, z)] : [2, 3, ease(58.4, 61.2, z)])

const FRONT: Axes = [[0, 0, 1], [0, -1, 0]]
const BACK: Axes = [[0, 0, 1], [0, 1, 0]]
const LEFT: Axes = [[0, 0, 1], [1, 0, 0]]
const RIGHT: Axes = [[0, 0, 1], [-1, 0, 0]]
const OUTER: Record<1 | -1, Axes> = { 1: [[-1, 0, 0], [0, 0, -1]], [-1]: [[-1, 0, 0], [0, 0, 1]] }

function crate(at: Point3, [tall, wide, deep]: Point3, paint: Paint, flap: Paint | null, [a, b]: Axes, power = 4): Ring[] {
  const c: Point3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const tint: Tint = flap ? (angle) => (Math.abs(angle) < 0.8 ? flap : paint) : paint
  const ring = (far: number, grow: number, shade: number): Ring => ({ at: [at[0] + c[0] * far, at[1] + c[1] * far, at[2] + c[2] * far], half: [tall * grow, wide * grow], paint: tint, power, shade })
  return [ring(-0.5, 1, 0.6), ring(deep - Math.min(0.3, deep * 0.4), 1, 0.92), ring(deep, 0.8, 1)]
}

function sculptBody({ side, isMe, helmet }: Outfit): BufferGeometry[] {
  const cloth = CLOTHES[side]
  const { shirt, pants, vest, pouch, boots, mask, cap, scarf } = cloth
  const accent = isMe ? LIME : cloth.accent
  const isT = side === 't'
  const pieces: BufferGeometry[] = []
  const whole = (all: readonly Ring[], lofting: Lofting = {}) => pieces.push(loft(all, { sides: 16, axes: UPWARD, bone: 0, ...lofting }))
  const put = (bone: BoneName, all: readonly Ring[], lofting: Lofting = {}) => pieces.push(loft(all, { bone: index[bone], ...lofting }).applyMatrix4(REST[bone]))
  const box = (bone: BoneName, axes: Axes, at: Point3, size: Point3, paint: Paint, flap: Paint | null = null, power = 4) => put(bone, crate(at, size, paint, flap, axes, power), { sides: 8, axes, ends: [false, true] })

  const neck = isT ? SKIN : mask
  whole(rings([
    [31.3, 0.5, 1, pants, { shade: 0.6 }, -0.3], [32, 3, 4.3, pants, { shade: 0.66 }, -0.4], [33.6, 4.4, 6.7, pants, { shade: 0.8 }, -0.5], [35.8, 4.95, 7.9, pants, { power: 2.3 }, -0.55],
    [38, 5, 7.8, pants, { power: 2.3 }, -0.45], [40, 4.85, 7.25, pants, { power: 2.3 }, -0.2], [41.5, 4.75, 7, shirt, { shade: 0.8 }], [42.3, 5.05, 7.2, shirt, { wave: fold(1, 0.03, 5) }],
    [43.6, 4.7, 6.75, shirt, { wave: fold(2, 0.03, 4), shade: 0.9 }], [45.2, 4.75, 6.8, shirt, { wave: fold(3, 0.025, 4) }], [47.4, 5, 7.15, shirt, { power: 2.2, shade: sides(0.9) }, 0.1],
    [50, 5.4, 7.7, shirt, { power: 2.3, shade: sides(0.8) }, 0.25], [52.8, 5.6, 8.15, shirt, { power: 2.4, shade: sides(0.72) }, 0.3], [55.2, 5.25, 8.45, shirt, { power: 2.5, shade: sides(0.8) }, 0.1],
    [57.1, 4.4, 8.1, shirt, { power: 2.5 }, -0.2], [58.3, 3.5, 6.1, shirt, { power: 2.3 }, -0.3], [59.1, 2.9, 3.7, shirt, { shade: 0.85 }, -0.2], [59.7, 2.55, 2.75, neck, { shade: 0.78 }, 0],
    [61.2, 2.4, 2.5, neck, { shade: 0.74 }, 0.5], [62.6, 2.3, 2.4, neck, { shade: 0.7 }, 1.1],
  ], spine, true), { ends: [false, false] })
  whole(rings([[40.1, 4.7, 7.05, BLACK, { shade: 0.7 }, -0.2], [40.25, 5.2, 7.6, BLACK, {}, -0.2], [41.75, 5.1, 7.35, BLACK, {}, -0.05], [41.9, 4.7, 6.9, BLACK, { shade: 0.7 }]], spine, true), { ends: [false, false] })
  box('pelvis', FRONT, [5, 0, 3.6], [0.8, 1.15, 0.45], STEEL, null, 3)
  box('pelvis', LEFT, [-0.6, 7.3, 3.3], [1.6, 1.7, 1.4], pouch, vest)
  box('pelvis', BACK, [-4.7, -2.6, 3.5], [1.5, 1.7, 1.5], pouch, vest)
  box('pelvis', BACK, [-4.7, 2.4, 3.3], [1.3, 1.4, 1.3], pouch)

  if (isT) {
    const rig = (angle: number) => (Math.abs(angle) < 1.3 ? 1.07 + 0.04 * Math.cos(angle) : 0.95)
    whole(rings([[46.5, 4.8, 6.9, vest, { shade: 0.7 }, 0.1], [46.8, 5, 7.15, vest, { wave: rig }, 0.1], [49.6, 5.4, 7.7, vest, { wave: rig, power: 2.3 }, 0.25], [52.6, 5.6, 8.15, vest, { wave: rig, power: 2.4 }, 0.3], [52.9, 5.5, 8, vest, { shade: 0.8, power: 2.4 }, 0.3]], spine, true), { ends: [false, false] })
    whole(rings([[49.3, 5.3, 7.6, vest, { shade: 0.75, power: 2.3 }, 0.25], [49.4, 5.6, 7.95, vest, { power: 2.3 }, 0.25], [50.6, 5.75, 8.1, vest, { power: 2.3 }, 0.27], [50.7, 5.45, 7.8, vest, { shade: 0.75, power: 2.3 }, 0.27]], spine, true), { ends: [false, false] })
    for (const way of [-1, 1]) {
      const y = way * 4.1
      const path: Point3[] = [[5.75, y, 52.2], [5.55, y, 54.8], [4.75, y, 56.9], [3.5, y, 58.3], [1.4, y * 1.05, 59.25], [-1.6, y * 1.05, 59.2], [-3.6, y, 58.2], [-4.9, y, 56.6], [-5.45, y, 54.6], [-5.5, y, 52.2]]
      whole(strung(path, () => ({ half: [0.26, 0.85], paint: vest, power: 4, skin: [2, 2, 0] })), { sides: 6, axes: [[1, 0, 0], [0, 1, 0]] })
    }
    for (const y of [-3.3, 0, 3.3]) box('chest', FRONT, [5.6 - Math.abs(y) * 0.1, y, -1.3], [2.5, 1.4, 1.5], pouch, y ? vest : accent)
    put('chest', rings([[-3.7, 1.5, 3.5, pouch, { power: 3, shade: 0.7 }, -7.4], [-2.9, 2.3, 4.4, pouch, { power: 3, shade: 0.85 }, -7.6], [4.4, 2.25, 4.3, vest, { power: 3 }, -7.6], [6.3, 1.8, 3.8, vest, { power: 3 }, -7.4], [6.8, 0.9, 2.8, vest, { power: 3 }, -7.2]], () => [2, 2, 0], true), { sides: 10, axes: UPWARD })
    box('chest', BACK, [-9.6, 0, -0.4], [2, 2.7, 0.9], vest, pouch)
    whole(rings([
      [57.7, 4, 5.6, scarf, { shade: 0.72 }, 0.2], [58.7, 4.9, 5.5, scarf, { wave: fold(1, 0.05, 5) }, 0.5], [59.9, 4.7, 4.7, scarf, { wave: fold(2.4, 0.06, 4) }, 0.7],
      [60.9, 4, 4, scarf, { wave: fold(4, 0.05, 5) }, 0.8], [61.4, 3, 3.1, scarf, { shade: 0.6 }, 0.8],
    ], () => [2, 2, 0], true), { sides: 14, ends: [false, false] })
  } else {
    const plate = (angle: number) => 1 + 0.03 * Math.cos(angle) ** 2
    const band = (angle: number) => (Math.abs(Math.sin(angle)) > 0.75 ? pouch : vest)
    whole(rings([
      [44.5, 5.2, 7.1, vest, { shade: 0.6, power: 3 }, 0.2], [44.8, 5.95, 7.75, vest, { power: 3, shade: 0.85 }, 0.2], [46.2, 6.15, 7.95, band, { power: 3 }, 0.25], [49.6, 6.3, 8.05, vest, { power: 3 }, 0.3],
      [51.2, 6.4, 7.5, vest, { power: 3, wave: plate }, 0.3], [52.6, 6.4, 6.5, vest, { power: 2.9, wave: plate }, 0.3], [55.6, 6, 5.95, vest, { power: 2.8 }, 0.15], [57.1, 5.4, 5.7, vest, { power: 2.8 }, -0.05],
      [57.9, 4.6, 5.2, vest, { power: 2.6 }, -0.2], [58.2, 3.9, 4.5, vest, { shade: 0.75 }, -0.2],
    ], spine, true), { ends: [false, false] })
    for (const y of [-3.3, 0, 3.3]) box('chest', FRONT, [6.3 - Math.abs(y) * 0.06, y, -3.1], [2.4, 1.4, 1.7], pouch, y ? vest : accent)
    box('chest', FRONT, [6.3, 0.9, 2.7], [1.35, 2.7, 1], pouch, vest)
    box('chest', FRONT, [5.9, -3.6, 3.2], [0.6, 0.95, 0.22], accent)
    box('chest', BACK, [-6, -1.2, -0.6], [3.7, 3.3, 1.6], pouch, vest)
    box('chest', BACK, [-6, 3.6, 2.4], [2.7, 1.25, 1.7], BLACK)
    put('chest', strung([[-6.9, 3.7, 5], [-7, 3.8, 8], [-7.3, 3.9, 11.6]], () => ({ half: [0.14, 0.14], paint: BLACK })), { sides: 4, axes: UPWARD })
    for (const y of [-7.9, 7.9]) box('chest', y > 0 ? LEFT : RIGHT, [0.6, y, -3.2], [1.7, 1.7, 1], pouch, vest)
    whole(rings([[58.3, 3.3, 3.9, shirt, { shade: 0.8 }, -0.1], [59.4, 3.15, 3.3, shirt, {}, 0.1], [60.5, 3, 3.1, shirt, {}, 0.4], [60.6, 2.6, 2.7, shirt, { shade: 0.6 }, 0.4]], () => [2, 2, 0], true), { sides: 12, ends: [false, false] })
  }

  const face: Tint = isT ? SKIN : helmet ? mask : (angle) => (Math.abs(angle) < 0.95 ? SKIN : mask)
  const brow: Tint = isT ? SKIN : mask
  const skull = (rows: readonly Row[], lofting: Lofting = {}) => put('head', rings(rows, () => [3, 3, 0], true), { sides: 12, axes: UPWARD, ...lofting })
  skull([
    [-4.9, 0.5, 0.5, mask, { shade: 0.7 }, 0.9], [-4.3, 2.1, 2, mask, { shade: 0.75 }, 0.85], [-3.3, 3, 2.75, mask, { shade: 0.9 }, 0.55], [-1.9, 3.6, 3.15, mask, {}, 0.2], [-0.75, 3.85, 3.3, mask, {}, -0.05],
    [-0.2, 3.92, 3.38, face, { shade: (angle) => (Math.abs(angle) < 0.9 ? 0.86 : 1) }, -0.15], [1.35, 4, 3.45, brow, { shade: (angle) => (Math.abs(angle) < 0.9 ? 0.7 : 1) }, -0.3], [3.2, 3.9, 3.4, brow, { shade: 0.85 }, -0.4], [4.9, 3.4, 3, brow, {}, -0.45], [6, 2.4, 2.1, brow, {}, -0.45], [6.6, 0.6, 0.5, brow, {}, -0.45],
  ], { ends: [false, false] })
  put('head', orb([3.45, 0, -1.15], [0.95, 0.8, 1.25], mask, 2), { sides: 6, axes: UPWARD, ends: [false, false] })
  put('head', orb([3.3, 0, 1.3], [0.75, 2.75, 0.55], brow, 1, undefined, { power: 2.6, shade: 0.9 }), { sides: 8, axes: UPWARD, ends: [false, false] })
  if (isT || !helmet) for (const y of [-1.35, 1.35]) {
    put('head', orb([3.34, y, 0.5], [0.26, 0.62, 0.3], WHITE, 2, undefined, { shade: 0.8 }), { sides: 8, axes: UPWARD, ends: [false, false] })
    put('head', orb([3.5, y * 0.96, 0.5], [0.15, 0.25, 0.26], BLACK, 2), { sides: 6, axes: UPWARD, ends: [false, false] })
    if (isT) put('head', orb([3.62, y * 1.05, 1.12], [0.2, 0.7, 0.17], HAIR, 1), { sides: 6, axes: UPWARD, ends: [false, false] })
  }
  if (isT) for (const y of [-3.35, 3.35]) put('head', orb([-0.5, y, 0.3], [0.95, 0.5, 1.3], SKIN, 2, undefined, { shade: 0.9 }), { sides: 6, axes: UPWARD, ends: [false, false] })
  else {
    for (const y of [-3.75, 3.75]) put('head', orb([-0.4, y, 0.2], [1.6, 0.8, 2], BLACK, 2, undefined, { power: 2.6 }), { sides: 8, axes: UPWARD, ends: [false, false] })
    put('head', strung([[0.6, 4.1, -1], [2.4, 3.4, -2.3], [3.7, 1.5, -2.7]], () => ({ half: [0.13, 0.13], paint: BLACK })), { sides: 4, axes: UPWARD })
    put('head', orb([3.9, 1.2, -2.7], [0.3, 0.42, 0.3], BLACK, 1), { sides: 6, axes: UPWARD, ends: [false, false] })
  }
  if (helmet) {
    const tilt = isT ? 0.06 : 0.12
    const flare = isT ? 0 : 0.22
    const shell: Paint = isT ? vest : cap
    skull([
      [1, 4.3, 3.9, shell, { shade: 0.45, tilt }, -0.35], [0.95, 4.8 + flare, 4.4 + flare, shell, { tilt }, -0.35], [1.35, 4.82 + flare, 4.42 + flare, shell, { tilt }, -0.35], [1.45, 4.8, 4.4, shell, { tilt }, -0.35],
      [3.4, 4.72, 4.3, shell, { tilt: tilt * 0.6 }, -0.4], [5.3, 4.15, 3.75, shell, { tilt: tilt * 0.3 }, -0.45], [6.7, 3, 2.7, shell, {}, -0.45], [7.45, 1.5, 1.35, shell, {}, -0.45], [7.7, 0.3, 0.3, shell, {}, -0.45],
    ], { ends: [false, false] })
    box('head', BACK, [-5, 0, 2.5], [0.6, 1.3, 0.35], accent, null, 3)
    if (isT) skull([[2.3, 4.84, 4.44, BLACK, { tilt }, -0.37], [3, 4.82, 4.4, BLACK, { tilt: tilt * 0.8 }, -0.38]], { ends: [false, false] })
    else {
      box('head', FRONT, [4.4, 0, 3.3], [0.75, 0.85, 0.7], BLACK, null, 3)
      for (const y of [-4.25, 4.25]) box('head', y > 0 ? LEFT : RIGHT, [-0.4, y, 2.1], [0.42, 1.9, 0.4], BLACK, null, 3)
      skull([[-0.3, 4.02, 3.5, BLACK, {}, -0.15], [1.2, 4.1, 3.56, BLACK, {}, -0.3]], { ends: [false, false] })
      box('head', FRONT, [2.9, 0, 0.5], [1.05, 2.6, 1.45], BLACK, null, 3)
      box('head', FRONT, [4.2, 0, 0.5], [0.8, 2.3, 0.22], VISOR, null, 3)
    }
  } else if (isT) {
    skull([
      [1.75, 4.1, 3.55, cap, { shade: 0.5, tilt: 0.16 }, -0.35], [1.7, 4.42, 3.86, cap, { tilt: 0.16 }, -0.35], [2.9, 4.42, 3.86, cap, { tilt: 0.16, shade: 0.8 }, -0.38], [3, 4.2, 3.66, cap, { tilt: 0.14, shade: 0.8 }, -0.4],
      [5, 3.75, 3.3, cap, { tilt: 0.08 }, -0.5], [6.4, 2.8, 2.5, cap, {}, -0.6], [7.2, 1.4, 1.25, cap, {}, -0.7], [7.45, 0.3, 0.3, cap, {}, -0.7],
    ], { ends: [false, false] })
  } else {
    skull([
      [1.5, 4, 3.5, cap, { shade: 0.5, tilt: 0.1 }, -0.3], [1.45, 4.22, 3.68, cap, { tilt: 0.1 }, -0.3], [3.3, 4.15, 3.62, cap, { tilt: 0.06 }, -0.35], [5.1, 3.6, 3.2, cap, {}, -0.4], [6.3, 2.5, 2.2, cap, {}, -0.45], [6.95, 0.4, 0.4, cap, {}, -0.45],
    ], { ends: [false, false] })
    put('head', [[3, 0.17, 3.3, 2.1], [5.4, 0.15, 3.1, 1.85], [7, 0.13, 2.3, 1.68], [7.5, 0.1, 1.2, 1.64]].map(([x, thick, wide, z]): Ring => ({ at: [x!, 0, z!], half: [thick!, wide!], paint: cap, power: 2.6 })), { sides: 8 })
  }

  for (const [arm, fore, hand, way] of [['armR', 'foreR', 'handR', 1], ['armL', 'foreL', 'handL', -1]] as const) {
    const skin: Skin = (far) => [index[arm], index[fore], ease(ARM - 2.3, ARM + 2.3, far)]
    const pit = dim(way, 0.68)
    const cuff: Row[] = [[20.1, 1.6, 1.6, GLOVE, { shade: 0.6 }], [20.15, 1.95, 1.95, GLOVE], [21.3, 1.7, 1.7, PAD], [21.8, 1.6, 1.6, GLOVE], [22.5, 1.3, 1.4, GLOVE]]
    const end: Row[] = isT
      ? [[14.3, 2.3, 2.2, shirt, { wave: fold(5, 0.04) }], [14.5, 2.62, 2.5, shirt], [15.3, 2.6, 2.48, shirt], [15.4, 2.2, 2.1, SKIN, { shade: 0.7 }], [17.6, 2, 1.95, SKIN], [20, 1.62, 1.62, SKIN, { shade: 0.8 }], ...cuff]
      : [[15, 2.25, 2.1, shirt, { wave: fold(5) }], [17.6, 2.05, 1.98, shirt, { wave: fold(6) }], [19.2, 1.8, 1.8, shirt, { wave: fold(7, 0.03) }], [19.5, 1.92, 1.92, shirt], [20, 1.86, 1.86, shirt, { shade: 0.8 }], ...cuff]
    put(arm, rings([
      [-3.05, 0.5, 0.5, shirt, { shade: 0.8 }], [-2.4, 2.05, 2.05, shirt, { shade: 0.85 }], [-1.3, 2.8, 2.8, shirt, { shade: pit }], [0.2, 3.1, 3.1, shirt, { shade: pit }], [2.2, 3, 2.95, shirt, { shade: pit, wave: fold(1) }],
      [4.5, 2.78, 2.76, shirt], [4.6, 2.9, 2.88, accent], [6.3, 2.74, 2.72, accent], [6.4, 2.6, 2.6, shirt, { wave: fold(2) }], [8.6, 2.45, 2.4, shirt, { wave: fold(3, 0.035) }], [9.7, 2.42, 2.34, shirt, { wave: fold(4, 0.04) }],
      [10.6, 2.3, 2.3, shirt], [11.4, 2.34, 2.34, shirt], [12.2, 2.34, 2.28, shirt, { wave: fold(5, 0.04) }], [13.3, 2.36, 2.22, shirt, { wave: fold(6, 0.035) }], ...end,
    ], skin), { sides: 10, ends: [false, true] })
    if (!isT) put(fore, orb([0.5, 0, -1.9], [1.7, 2.1, 0.95], pouch, 2, [[0, 1, 0], [1, 0, 0]], { power: 2.6 }), { sides: 8, ends: [false, false] })
    const palm = new Sculpt()
    sculptHand(palm, way, way === 1 ? GRASPS.trigger : GRASPS.hold, glovesOf({ side, isMe }), 9)
    pieces.push(rigid(palm.build(), index[hand]).applyMatrix4(REST[hand]))
  }

  for (const [thigh, shin, foot, way] of [['thighR', 'shinR', 'footR', 1], ['thighL', 'shinL', 'footL', -1]] as const) {
    const skin: Skin = (far) => [index[thigh], index[shin], ease(THIGH - 2.6, THIGH + 2.6, far)]
    const inner = dim(way, 0.72)
    put(thigh, rings([
      [-4.35, 0.6, 0.6, pants], [-3.5, 2.9, 3, pants], [-1.9, 3.9, 4, pants, { shade: inner }], [0.4, 4.3, 4.4, pants, { shade: inner }], [3.5, 4.25, 4.35, pants, { shade: inner, wave: fold(1, 0.03) }],
      [8, 3.9, 3.95, pants, { wave: fold(2, 0.025) }], [12, 3.5, 3.5, pants, { wave: fold(3) }], [14.6, 3.25, 3.22, pants, { wave: fold(4, 0.05) }], [15.8, 3.18, 3.12, pants, { wave: fold(5, 0.05) }, 0.1], [16.7, 3.12, 3.1, pants, {}, 0.2],
      [17.6, 3.1, 3.1, pants, {}, 0.25], [18.5, 3.02, 3, pants, {}, 0.15], [19.6, 2.92, 2.9, pants, { wave: fold(6, 0.05) }], [21.5, 2.95, 2.9, pants, { wave: fold(7) }, -0.25], [24.5, 3, 2.9, pants, { wave: fold(8, 0.03) }, -0.4],
      [28, 2.76, 2.7, pants, { wave: fold(9, 0.04) }, -0.2], [30.6, 2.8, 2.74, pants, { wave: fold(10, 0.05, 4) }], [31.7, 3.05, 3, pants, { wave: fold(11, 0.06, 5) }], [32.4, 2.85, 2.8, pants, { shade: 0.75 }], [32.6, 2.3, 2.25, boots, { shade: 0.7 }], [35, 2.2, 2.15, boots],
    ], skin), { sides: 12, ends: [false, true] })
    box(thigh, OUTER[way], [7.6, -way * 3.75, 0.2], [2.9, 2.3, 1], pants, pants)
    if (isT) {
      if (way === 1) {
        box('pelvis', RIGHT, [0.9, -7.4, -0.4], [2.7, 1.5, 1.3], pouch, null, 3)
        box('pelvis', RIGHT, [0.5, -7.9, 2.6], [1, 1, 1], BLACK, null, 3)
      }
    } else {
      put(shin, orb([1.6, 0, 2.55], [1.55, 2.55, 3], pouch, 3, [[0, 0, 1], [0, 1, 0]], { power: 2.6 }), { sides: 8, ends: [false, false] })
      put(shin, rings([[3.2, 3.08, 3.04, BLACK], [3.9, 3.06, 3.02, BLACK]], () => [index[shin], index[shin], 0]), { sides: 12, ends: [false, false] })
      if (way === 1) {
        box(thigh, OUTER[1], [6.4, -4.2, 0.6], [3.1, 1.9, 1.5], pouch, null, 3)
        box(thigh, OUTER[1], [2.9, -4.5, 0.9], [1.1, 1, 1.1], BLACK, null, 3)
        for (const far of [4.2, 8.2]) put(thigh, rings([[far, 4.62 - far * 0.045, 4.72 - far * 0.045, BLACK], [far + 0.8, 4.58 - far * 0.045, 4.68 - far * 0.045, BLACK]], () => [index[thigh], index[thigh], 0]), { sides: 12, ends: [false, false] })
      }
    }
    put(foot, rings([[-1.8, 2.7, 2.25, boots, { shade: 0.8 }, -0.2], [0, 2.5, 2.3, boots, {}, -0.3], [1.5, 2.46, 2.32, boots, {}, -0.35], [2, 2.54, 2.4, boots, {}, -0.35], [2.3, 1.6, 1.5, boots, { shade: 0.7 }, -0.35]], () => [index[foot], index[foot], 0], true), { sides: 10, axes: UPWARD, ends: [false, true] })
    const shoe = (rows: readonly (readonly [number, number, number, number])[], paint: Paint, power: number): Ring[] => rows.map(([x, z, thick, wide]) => ({ at: [x, 0, z], half: [thick, wide], paint, power }))
    put(foot, shoe([[-3.2, -1.9, 0.5, 1], [-2.9, -1.55, 1.3, 1.9], [-2, -1.2, 1.65, 2.15], [0.5, -1.1, 1.75, 2.25], [2.6, -1.4, 1.45, 2.35], [4.6, -1.8, 1.05, 2.4], [6.3, -1.9, 0.95, 2.2], [7.2, -2, 0.85, 1.8], [7.65, -2.1, 0.6, 1.1]], boots, 3), { sides: 8 })
    put(foot, shoe([[-3.3, -3.08, 0.32, 1.9], [-0.3, -3.08, 0.32, 2.4], [0.3, -2.94, 0.18, 2.15], [1.5, -2.94, 0.18, 2.2], [2.1, -3.08, 0.32, 2.45], [5.4, -3.08, 0.32, 2.58], [7.8, -3.06, 0.3, 1.6]], BLACK, 4), { sides: 8 })
  }
  return pieces
}

function rigid(geometry: BufferGeometry, bone: number): BufferGeometry {
  const count = geometry.getAttribute('position').count
  const indices = new Uint16Array(count * 4)
  const weights = new Float32Array(count * 4)
  for (let vertex = 0; vertex < count; vertex++) {
    indices[vertex * 4] = bone
    weights[vertex * 4] = 1
  }
  geometry.setAttribute('skinIndex', new BufferAttribute(indices, 4))
  geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4))
  return geometry
}

const bodies = new Map<string, BufferGeometry>()

export function bodyOf(outfit: Outfit): BufferGeometry {
  const key = `${outfit.side}${outfit.isMe}${outfit.helmet}`
  let body = bodies.get(key)
  if (!body) bodies.set(key, (body = joined(sculptBody(outfit))))
  return body
}
