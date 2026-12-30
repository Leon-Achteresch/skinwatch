import { type Bone, Matrix4, Vector3 } from 'three'
import type { Rays } from '../world/rays'
import { type Pose, RUN } from '../decode'
import { ANKLE, ARM, BONES, type BoneName, FORE, SHIN, THIGH } from './body'
import type { Facts } from './guns'

export const EYES = 64
export const EYES_DUCKED = 46
export const RADIANS = Math.PI / 180
const UP = new Vector3(0, 0, 1)
const STAND = 37.4
const SQUAT = 20.5
const STEP_UP = 18
const REACH = 17
const NOD = 0.68
const LONGEST = ARM + FORE - 0.6

export const JOINTS = ['head', 'neck', 'chest', 'pelvis', 'shoulderR', 'elbowR', 'wristR', 'shoulderL', 'elbowL', 'wristL', 'hipR', 'kneeR', 'ankleR', 'hipL', 'kneeL', 'ankleL'] as const
export type JointName = (typeof JOINTS)[number]

export interface Posture {
  at: Record<JointName, Vector3>
  chestAhead: Vector3
  pelvisAhead: Vector3
  headAhead: Vector3
  headUp: Vector3
  feet: [Vector3, Vector3]
  hands: [Matrix4, Matrix4]
  gun: Matrix4
  muzzle?: Vector3
}

export interface Doing {
  facts: Facts
  sinceShot: number
  reload: number | null
  throwing: number | null
  stab: number | null
}

export const eyesOf = ({ x, y, z, duck }: Pick<Pose, 'x' | 'y' | 'z' | 'duck'>) => new Vector3(x, y, z + EYES + (EYES_DUCKED - EYES) * duck)

export function aimOf(yaw: number, pitch: number) {
  const [a, b] = [yaw * RADIANS, pitch * RADIANS]
  const ahead = new Vector3(Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), -Math.sin(b))
  const left = new Vector3(-Math.sin(a), Math.cos(a), 0)
  return { ahead, left, up: ahead.clone().cross(left) }
}

export const smooth = (from: number, to: number, value: number) => {
  const part = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return part * part * (3 - 2 * part)
}
const mix = (from: number, to: number, part: number) => from + (to - from) * part
const along = (start: Vector3, ...ways: [Vector3, number][]) => ways.reduce((sum, [way, far]) => sum.addScaledVector(way, far), start.clone())

export function bend(root: Vector3, end: Vector3, one: number, two: number, pole: Vector3): Vector3 {
  const way = end.clone().sub(root)
  const far = Math.min(way.length(), (one + two) * 0.999)
  way.normalize()
  const share = (one * one - two * two + far * far) / (2 * Math.max(far, 0.01))
  const out = Math.sqrt(Math.max(0, one * one - share * share))
  const side = pole.clone().addScaledVector(way, -pole.dot(way))
  if (side.lengthSq() < 1e-6) side.set(way.y, -way.x, 0.01)
  return along(root, [way, share], [side.normalize(), out])
}

export const HOLDS: Record<Facts['hold'], { grip: readonly [number, number, number]; turn: number }> = {
  long: { grip: [11, -5, -8.6], turn: -30 },
  short: { grip: [12, -4.2, -8.4], turn: -24 },
  pistol: { grip: [18, -1, -6.6], turn: -8 },
  twin: { grip: [17, -4.6, -6.8], turn: 0 },
  zap: { grip: [17, -2.6, -6.8], turn: -12 },
  knife: { grip: [13, -7.4, -13], turn: -16 },
  throw: { grip: [9, -8, -6], turn: -26 },
  bomb: { grip: [13, 0, -17], turn: 0 },
}

function handBasis(ahead: Vector3, thumbward: Vector3, at: Vector3): Matrix4 {
  const third = ahead.clone().cross(thumbward).normalize()
  return new Matrix4().makeBasis(ahead, third.clone().cross(ahead).normalize(), third).setPosition(at)
}

export function standing(pose: Pose, { facts, sinceShot, reload, throwing, stab }: Doing, rays: Rays | null): Posture {
  const { ahead, left, up } = aimOf(pose.yaw, pose.pitch)
  const flat = new Vector3(Math.cos(pose.yaw * RADIANS), Math.sin(pose.yaw * RADIANS), 0)
  const { duck } = pose
  const speed = Math.hypot(pose.vx, pose.vy)
  const pace = smooth(18, 120, speed)
  const fast = Math.min(1, speed / RUN)
  const air = pose.airborne ? 1 : 0
  const way = speed > 1 ? new Vector3(pose.vx / speed, pose.vy / speed, 0) : flat.clone()
  let turned = Math.atan2(way.dot(left), way.dot(flat))
  if (Math.abs(turned) > 1.8) turned -= Math.sign(turned) * Math.PI
  const spin = (vector: Vector3, angle: number) => vector.clone().applyAxisAngle(UP, angle)
  const pelvisAhead = spin(flat, turned * 0.62 * pace)
  const pelvisLeft = UP.clone().cross(pelvisAhead)
  const eyes = eyesOf(pose)
  const neck = along(eyes, [flat, -3.6], [UP, -5.8])
  const facing = aimOf(pose.yaw, pose.pitch * NOD)
  const head = along(neck, [facing.ahead, 2], [facing.up, 5.8])
  const ground = new Vector3(pose.x, pose.y, pose.z)
  const cycle = pose.steps * Math.PI * 2
  const height = mix(STAND, SQUAT, duck) - pace * 1.4 + Math.abs(Math.sin(cycle)) * 1.4 * pace * (1 - duck * 0.5)

  const step = mix(0.6, 0.34, fast)
  const wide = 5 + duck * 1.8
  const stands = [along(ground, [left, -wide], [flat, -4 - duck * 8]), along(ground, [left, wide], [flat, 4 + duck * 4])] as const
  const feet = ([0, 1] as const).map((side) => {
    const phase = (((pose.steps + side * 0.5) % 1) + 1) % 1
    const isDown = phase < step
    const part = isDown ? phase / step : (phase - step) / (1 - step)
    const reach = Math.min(REACH, mix(9, 24, fast)) * (1 - duck * 0.35)
    const forth = isDown ? reach * (1 - 2 * part) : reach * (2 * smooth(0, 1, part) - 1)
    const lift = isDown ? smooth(0.7, 1, part) * 2.6 : Math.sin(part * Math.PI) * mix(4, 12, fast) * (1 - duck * 0.4)
    const walking = along(ground, [way, forth], [pelvisLeft, side ? 3.4 : -3.4])
    const foot = stands[side].clone().lerp(walking, pace)
    let low = pose.z
    if (rays && !air) {
      const far = rays.far(foot.x, foot.y, pose.z + STEP_UP, 0, 0, -1, STEP_UP * 2)
      if (far !== Infinity) low = pose.z + STEP_UP - far
    }
    foot.z = low + ANKLE + lift * pace
    if (air) foot.copy(along(ground, [flat, side ? 7 : -7], [pelvisLeft, side ? 4 : -4], [UP, ANKLE + (side ? 11 : 6)]))
    const tilt = (isDown ? -smooth(0.7, 1, part) * 0.6 : Math.sin(part * Math.PI) * -0.5 + smooth(0.7, 1, part) * 0.35) * pace - air * 0.5
    const toe = spin(flat, turned * pace * 0.7 + (side ? 0.22 : -0.3) * (1 - pace))
    return { foot, toe: along(toe, [UP, tilt]).normalize() }
  }) as [{ foot: Vector3; toe: Vector3 }, { foot: Vector3; toe: Vector3 }]
  const lowest = Math.min(feet[0].foot.z, feet[1].foot.z) - ANKLE - pose.z
  const pelvis = along(ground, [flat, -1 - duck * 6], [way, -2.4 * pace], [UP, height + Math.min(0, lowest) * 0.7 + air * 2])
  const spine = neck.clone().sub(pelvis).normalize()
  const chest = along(pelvis.clone().lerp(neck, 0.64), [flat, -0.8 - duck])

  const { grip, turn } = HOLDS[facts.hold]
  const chestAhead = spin(flat, turn * RADIANS)
  chestAhead.z -= Math.sin(pose.pitch * RADIANS) * 0.4 + duck * 0.12
  chestAhead.addScaledVector(spine, -chestAhead.dot(spine)).normalize()
  const chestLeft = spine.clone().cross(chestAhead)
  const [shoulderR, shoulderL] = [along(chest, [spine, 5.2], [chestLeft, -7.4]), along(chest, [spine, 5.2], [chestLeft, 7.4])]

  const kick = facts.kick * Math.exp(-sinceShot / 4)
  const drop = reload === null ? 0 : Math.sin(Math.min(1, reload) * Math.PI) ** 0.6
  const [nod, twist] = [kick * 0.02 - drop * 0.28, drop * 0.35]
  const gunAhead = along(ahead, [up, nod], [left, twist * 0.5]).normalize()
  const gunLeft = along(left, [up, twist * 0.7]).addScaledVector(gunAhead, -left.dot(gunAhead)).normalize()
  const gunUp = gunAhead.clone().cross(gunLeft).normalize()
  gunLeft.crossVectors(gunUp, gunAhead)
  const swing = stab === null ? 0 : Math.sin(Math.min(1, stab) * Math.PI)
  const hurl = throwing === null ? 0 : throwing
  const hand = along(eyes, [facing.ahead, grip[0] - kick * 1.1 + swing * 9 + hurl * 12], [left, grip[1] + swing * 6 + hurl * 5], [facing.up, grip[2] - drop * 2 + hurl * 3])
  const isBall = facts.hold === 'throw'
  const [behind, beside, below] = isBall ? [2.6, 0, 1.4] : [3, 1.05, 0.2]
  const wristOf = () => along(hand, [gunAhead, -behind], [gunLeft, -beside], [gunUp, -below])
  const stretched = wristOf().sub(shoulderR)
  hand.addScaledVector(stretched, Math.min(1, LONGEST / stretched.length()) - 1)
  const gun = new Matrix4().makeBasis(gunAhead, gunLeft, gunUp).setPosition(hand)
  const handR = isBall ? handBasis(gunUp.clone().multiplyScalar(0.3).add(gunAhead).normalize(), gunLeft, wristOf()) : handBasis(gunAhead, gunUp, wristOf())

  let handL: Matrix4
  if (facts.hold === 'long' || facts.hold === 'short') {
    const [x, y, z] = facts.fore
    const busy = reload === null ? 0 : smooth(0, 0.12, reload) - smooth(0.82, 0.96, reload)
    const pull = reload === null ? 0 : smooth(0.14, 0.32, reload) - smooth(0.42, 0.6, reload)
    const spot = along(hand, [gunAhead, mix(x, 4.6, busy)], [gunLeft, y], [gunUp, mix(z, -2.6, busy) - pull * 9])
    const fingers = along(gunAhead, [gunLeft, -1.5]).normalize()
    handL = handBasis(fingers, along(gunAhead, [gunLeft, 0.67]).multiplyScalar(-1).normalize(), along(spot, [fingers, -3.1], [gunUp, -1.6]))
  } else if (facts.hold === 'pistol') {
    handL = handBasis(along(gunAhead, [gunLeft, -0.75]).normalize(), gunUp.clone().multiplyScalar(-1), along(hand, [gunAhead, -2.2 - drop * 3], [gunLeft, 2.7], [gunUp, -0.8 - drop * 7]))
  } else if (facts.hold === 'bomb') {
    handL = handBasis(along(gunAhead, [gunLeft, -0.5]).normalize(), gunUp.clone().multiplyScalar(-1), along(hand, [gunAhead, -2], [gunLeft, 4.6]))
  } else {
    const isTwin = facts.hold === 'twin'
    const at = isTwin ? along(eyes, [ahead, grip[0]], [left, -grip[1]], [up, grip[2]]) : along(eyes, [flat, 11], [left, 7], [UP, -15])
    handL = isTwin ? handBasis(gunAhead, gunUp.clone().multiplyScalar(-1), along(at, [gunAhead, -3], [gunLeft, 1.05], [gunUp, -0.2])) : handBasis(along(flat, [left, -0.4], [UP, 0.3]).normalize(), along(UP, [flat, -0.2]).multiplyScalar(-1).normalize(), at)
  }
  if (pose.defusing) handL = handBasis(along(flat, [UP, -0.9]).normalize(), left.clone().multiplyScalar(-1), along(ground, [flat, 17], [left, 4], [UP, 12]))

  const wristL = new Vector3().setFromMatrixPosition(handL)
  const realR = new Vector3().setFromMatrixPosition(handR)
  const elbowR = bend(shoulderR, realR, ARM, FORE, along(UP, [flat, 0.35], [left, 0.75]).multiplyScalar(-1))
  const elbowL = bend(shoulderL, wristL, ARM, FORE, along(UP, [flat, -0.1], [left, -0.4]).multiplyScalar(-1))
  const [hipR, hipL] = [along(pelvis, [pelvisLeft, -3.9], [UP, -1.6]), along(pelvis, [pelvisLeft, 3.9], [UP, -1.6])]
  const kneeR = bend(hipR, feet[0].foot, THIGH, SHIN, along(pelvisAhead, [pelvisLeft, -0.28 - duck * 0.3], [UP, duck * 0.4]))
  const kneeL = bend(hipL, feet[1].foot, THIGH, SHIN, along(pelvisAhead, [pelvisLeft, 0.28 + duck * 0.3], [UP, duck * 0.4]))
  return {
    at: { head, neck, chest, pelvis, shoulderR, elbowR, wristR: realR, shoulderL, elbowL, wristL, hipR, kneeR, ankleR: feet[0].foot, hipL, kneeL, ankleL: feet[1].foot },
    chestAhead, pelvisAhead, headAhead: facing.ahead, headUp: facing.up, feet: [feet[0].toe, feet[1].toe], hands: [handR, handL], gun,
  }
}

const [axisX, axisY, axisZ] = [new Vector3(), new Vector3(), new Vector3()]

function upright(into: Matrix4, at: Vector3, up: Vector3, ahead: Vector3) {
  axisZ.copy(up).normalize()
  axisX.copy(ahead).addScaledVector(axisZ, -ahead.dot(axisZ)).normalize()
  axisY.crossVectors(axisZ, axisX)
  into.makeBasis(axisX, axisY, axisZ).setPosition(at)
}

function limb(into: Matrix4, from: Vector3, to: Vector3, front: Vector3) {
  axisX.copy(to).sub(from).normalize()
  axisZ.copy(front).addScaledVector(axisX, -front.dot(axisX))
  if (axisZ.lengthSq() < 1e-6) axisZ.set(-axisX.z, 0.01, axisX.x)
  axisZ.normalize()
  axisY.crossVectors(axisZ, axisX)
  into.makeBasis(axisX, axisY, axisZ).setPosition(from)
}

function pointed(into: Matrix4, at: Vector3, ahead: Vector3, up: Vector3) {
  axisX.copy(ahead).normalize()
  axisZ.copy(up).addScaledVector(axisX, -up.dot(axisX)).normalize()
  axisY.crossVectors(axisZ, axisX)
  into.makeBasis(axisX, axisY, axisZ).setPosition(at)
}

export function dress(bones: Record<BoneName, Bone>, { at, chestAhead, pelvisAhead, headAhead, headUp, feet, hands }: Posture) {
  const spine = at.neck.clone().sub(at.pelvis).normalize()
  upright(bones.pelvis.matrixWorld, at.pelvis, along(spine, [UP, 0.8]), pelvisAhead)
  upright(bones.belly.matrixWorld, at.pelvis.clone().lerp(at.chest, 0.5), spine, along(pelvisAhead, [chestAhead, 1]))
  upright(bones.chest.matrixWorld, at.chest, spine, chestAhead)
  pointed(bones.head.matrixWorld, at.head, headAhead, headUp)
  for (const [side, arm, fore, hand] of [['R', 'armR', 'foreR', 'handR'], ['L', 'armL', 'foreL', 'handL']] as const) {
    const [shoulder, elbow, wrist] = [at[`shoulder${side}`], at[`elbow${side}`], at[`wrist${side}`]]
    const inward = shoulder.clone().add(wrist).multiplyScalar(0.5).sub(elbow)
    limb(bones[arm].matrixWorld, shoulder, elbow, inward)
    limb(bones[fore].matrixWorld, elbow, wrist, inward)
    bones[hand].matrixWorld.copy(hands[side === 'R' ? 0 : 1])
  }
  for (const [side, thigh, shin, foot, index] of [['R', 'thighR', 'shinR', 'footR', 0], ['L', 'thighL', 'shinL', 'footL', 1]] as const) {
    const [hip, knee, ankle] = [at[`hip${side}`], at[`knee${side}`], at[`ankle${side}`]]
    const outward = knee.clone().sub(hip.clone().add(ankle).multiplyScalar(0.5)).addScaledVector(feet[index], 0.5)
    limb(bones[thigh].matrixWorld, hip, knee, outward)
    limb(bones[shin].matrixWorld, knee, ankle, outward)
    pointed(bones[foot].matrixWorld, ankle, feet[index], ankle.clone().sub(knee).multiplyScalar(-1))
  }
}

export const BONE_COUNT = BONES.length
