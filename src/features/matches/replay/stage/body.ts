import { type BufferGeometry, BufferAttribute, Matrix4, SphereGeometry } from 'three'
import { GRASPS, sculptHand } from './hand'
import { joined, type Paint, Sculpt } from './sculpt'

export const BONES = ['pelvis', 'belly', 'chest', 'head', 'armR', 'foreR', 'handR', 'armL', 'foreL', 'handL', 'thighR', 'shinR', 'footR', 'thighL', 'shinL', 'footL'] as const
export type BoneName = (typeof BONES)[number]

export const ARM = 11.4
export const FORE = 10.6
export const THIGH = 17.6
export const SHIN = 16.6
export const ANKLE = 3.4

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
  glove: Paint
  mask: Paint
  cap: Paint
  accent: Paint
}

const SKIN: Paint = [0xc08a63, 0.6, 0]
const BLACK: Paint = [0x18191c, 0.72, 0.05]
const VISOR: Paint = [0x1c2c40, 0.08, 0.55]
const LIME: Paint = [0xb8f03c, 0.5, 0]

const CLOTHES: Record<Outfit['side'], Cloth> = {
  t: {
    shirt: [0x9c7a4e, 0.92, 0], pants: [0x4c4436, 0.94, 0], vest: [0x5c4a30, 0.86, 0], pouch: [0x3f3424, 0.88, 0], boots: [0x33271c, 0.8, 0],
    glove: [0x2c2620, 0.84, 0], mask: [0x2a2521, 0.95, 0], cap: [0x8c5a2b, 0.9, 0], accent: [0xf5a524, 0.6, 0],
  },
  ct: {
    shirt: [0x506279, 0.9, 0], pants: [0x35404e, 0.92, 0], vest: [0x28333f, 0.86, 0.02], pouch: [0x1d252e, 0.88, 0], boots: [0x14161a, 0.72, 0],
    glove: [0x1b1f25, 0.8, 0], mask: [0x20262d, 0.92, 0], cap: [0x2a3a50, 0.86, 0], accent: [0x60a5fa, 0.6, 0],
  },
}

export const glovesOf = ({ side, isMe }: Pick<Outfit, 'side' | 'isMe'>) => {
  const { glove, pouch, accent } = CLOTHES[side]
  return { glove, pad: pouch, accent: isMe ? LIME : accent }
}
export const sleeveOf = (side: Outfit['side']) => CLOTHES[side].shirt

const dome = (s: Sculpt, size: readonly [number, number, number], at: readonly [number, number, number], share: number, paint: Paint) => {
  const geometry = new SphereGeometry(1, 26, 14, 0, Math.PI * 2, 0, Math.PI * share)
  geometry.rotateX(Math.PI / 2)
  return s.add(geometry, paint, new Matrix4().makeScale(...size).setPosition(...at))
}

function sculptBody({ side, isMe, helmet }: Outfit): Record<BoneName, Sculpt> {
  const { shirt, pants, vest, pouch, boots, mask, cap, accent: team } = CLOTHES[side]
  const accent = isMe ? LIME : team
  const gloves = glovesOf({ side, isMe })
  const parts = Object.fromEntries(BONES.map((bone) => [bone, new Sculpt()])) as Record<BoneName, Sculpt>

  parts.pelvis.ball([0, 0, -0.6], [5, 6.8, 5.2], pants).ball([0, 0, 2.9], [5.5, 7.1, 1.5], BLACK).block([4.7, 5.9], [2.2, 3.7], 1.9, pouch, 0.16)
    .block([-2.4, 2.4], [-5.2, 0.6], 2, BLACK, 0.4, -7.2).block([-1.7, 2], [0.2, 2.1], 1.1, pouch, 0.2, -7.4)
    .block([-2.2, 2.6], [-3.6, 1.4], 2.2, pouch, 0.5, 7)

  parts.belly.ball([0, 0, 0], [4.9, 6.5, 6.4], shirt).ball([0, 0, 1.6], [5.4, 6.9, 4.4], vest)

  parts.chest.ball([-0.2, 0, 0.6], [5.5, 7.7, 8.2], shirt).ball([-0.4, 0, 5.6], [4.4, 8.4, 3.4], shirt)
    .side([[1, -6.6], [6.4, -6.2], [6.8, 1.6], [5.4, 5.6], [1, 5.4]], 11.4, vest, 1.1)
    .side([[-1, -6.6], [-6.2, -6.2], [-6.6, 3], [-5.6, 6.2], [-1, 6]], 11.8, vest, 1.1)
    .ball([-0.2, 0, -2.6], [5.8, 8, 4], vest)
  for (const y of [-4.3, 4.3]) parts.chest.wire([[5.6, y, 4.6], [3, y * 1.03, 8.2], [-0.4, y * 1.05, 8.9], [-3.6, y * 1.03, 8], [-5.6, y, 5]], 0.95, vest, 4)
  for (const y of [-3.3, 0, 3.3]) parts.chest.block([6.2, 8.1], [-6.4, -1.5], 2.7, pouch, 0.34, y).block([7.7, 8.3], [-3, -2.2], 1.4, accent, 0.1, y)
  parts.chest.block([5.9, 7.2], [1.3, 4.6], 2.2, pouch, 0.26, 3.6).rod([6.4, 4.2, 4.4], [5.4, 4.6, 9.4], 0.16, BLACK).block([6.6, 7], [2, 3.4], 3, accent, 0.08, -2.9)
  if (side === 't') parts.chest.block([-11, -6.2], [-6.4, 4.4], 9, pouch, 1.6).block([-12.2, -10.6], [-5, 0.2], 6.4, vest, 0.8).ball([0, 0, 8.4], [4.6, 5, 2.3], cap)
  else parts.chest.block([-9.4, -6.2], [-6, 4.6], 7.2, pouch, 0.9).block([-8.6, -6], [4.4, 7], 3, BLACK, 0.4).ball([0, 0, 8.2], [4.1, 4.5, 2.2], mask)

  parts.head.ball([0, 0, -0.4], [4, 3.45, 4.9], mask).ball([0.4, 0, -4.4], [3, 2.9, 3], mask)
    .block([2.6, 3.95], [-0.5, 1.15], 4.7, SKIN, 0.4)
  for (const y of [-1.3, 1.3]) parts.head.ball([3.85, y, 0.36], [0.3, 0.56, 0.32], [0xf1ede4, 0.3, 0], 10).ball([4.06, y, 0.36], [0.16, 0.24, 0.24], BLACK, 8)
  if (helmet) {
    dome(parts.head, [5.2, 4.65, 5], [-0.3, 0, 0.9], 0.55, vest)
    parts.head.ball([-0.4, 4.1, -0.8], [1.7, 0.95, 2.1], BLACK).ball([-0.4, -4.1, -0.8], [1.7, 0.95, 2.1], BLACK)
      .block([3.9, 5.1], [2.2, 3.8], 1.7, BLACK, 0.2).wire([[0.4, 3.9, -2], [1.6, 2.6, -4.6], [2.2, 0, -5.2], [1.6, -2.6, -4.6], [0.4, -3.9, -2]], 0.26, BLACK)
      .block([-5.6, -4.4], [1.4, 3], 2.4, accent, 0.2)
    if (side === 'ct') parts.head.block([3.4, 4.7], [-0.7, 1.5], 5.8, VISOR, 0.5)
  } else if (side === 't') {
    dome(parts.head, [4.5, 3.95, 5], [-0.2, 0, 0.4], 0.52, cap)
    parts.head.wire([[4, 0, 1.7], [2.2, 3.4, 1.8], [-2.4, 3.6, 1.8], [-4.6, 0, 1.7], [-2.4, -3.6, 1.8], [2.2, -3.4, 1.8], [4, 0, 1.7]], 0.5, accent, 4)
  } else {
    dome(parts.head, [4.6, 4, 4.6], [-0.2, 0, 1], 0.5, cap)
    parts.head.side([[3, 1.5], [7.2, 0.9], [7.4, 1.2], [3.4, 2.4]], 5.2, cap, 0.24).block([3.9, 4.7], [2, 3.4], 1.6, accent, 0.16)
      .ball([-0.4, 3.8, -0.6], [1.5, 0.8, 1.9], BLACK).ball([-0.4, -3.8, -0.6], [1.5, 0.8, 1.9], BLACK)
  }

  for (const [arm, fore, hand, way] of [['armR', 'foreR', 'handR', 1], ['armL', 'foreL', 'handL', -1]] as const) {
    parts[arm].capsule([0, 0, 0], [ARM, 0, 0], 2.75, shirt, 2.05).ball([-0.4, 0, 0], [3.5, 3.4, 3.4], vest, 22).turn([[4.6, 2.62], [4.8, 2.72], [6.2, 2.6], [6.4, 2.5]], 0, accent)
    parts[fore].capsule([0, 0, 0], [FORE, 0, 0], 2.05, shirt, 1.45).ball([-0.2, 0, -0.5], [2, 2.05, 2.2], pouch).turn([[8.4, 1.72], [8.7, 1.86], [9.8, 1.78]], 0, shirt)
    sculptHand(parts[hand], way, way === 1 ? GRASPS.trigger : GRASPS.hold, gloves, 9)
  }
  for (const [thigh, shin, foot, way] of [['thighR', 'shinR', 'footR', -1], ['thighL', 'shinL', 'footL', 1]] as const) {
    parts[thigh].capsule([0, 0, 0], [THIGH, 0, 0], 3.8, pants, 2.8).block([5.4, 11.4], [-2.2, 2.2], 1.6, pouch, 0.4, way * 3.4)
    parts[shin].capsule([0, 0, 0], [SHIN, 0, 0], 2.85, pants, 2).ball([0.4, 0, 1.4], [3.1, 2.5, 1.8], pouch).turn([[11.4, 2.45], [11.8, 2.6], [16.6, 2.35]], 0, boots)
    parts[foot].side([[-2.7, -2.9], [7.2, -2.9], [7.7, -1.7], [4.4, -0.1], [2.5, 2.6], [-2.2, 2.6], [-3, 0]], 3.9, boots, 0.95).block([-2.9, 7.5], [-3.4, -2.6], 4, BLACK, 0.24)
  }
  return parts
}

const bodies = new Map<string, BufferGeometry>()

export function bodyOf(outfit: Outfit): BufferGeometry {
  const key = `${outfit.side}${outfit.isMe}${outfit.helmet}`
  let body = bodies.get(key)
  if (!body) {
    const parts = sculptBody(outfit)
    const geometries = BONES.map((bone, index) => {
      const geometry = parts[bone].build()
      const count = geometry.getAttribute('position').count
      const indices = new Uint16Array(count * 4)
      const weights = new Float32Array(count * 4)
      for (let vertex = 0; vertex < count; vertex++) {
        indices[vertex * 4] = index
        weights[vertex * 4] = 1
      }
      geometry.setAttribute('skinIndex', new BufferAttribute(indices, 4))
      geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4))
      return geometry
    })
    body = joined(geometries)
    bodies.set(key, body)
  }
  return body
}
