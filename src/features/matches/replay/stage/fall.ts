import { Matrix4, Vector3 } from 'three'
import type { Rays } from '../world/rays'
import { ARM, FORE, SHIN, THIGH } from './body'
import { type JointName, JOINTS, type Posture } from './posture'

const STEPS = 104
const ROUNDS = 9
const PULL = 800 / 64 / 64
const SLOW = 0.992
const GRIP = 0.5
const COUNT = JOINTS.length
const place = Object.fromEntries(JOINTS.map((name, index) => [name, index])) as Record<JointName, number>

type Link = [JointName, JointName, number?]

const LINKS: Link[] = [
  ['shoulderR', 'elbowR', ARM], ['elbowR', 'wristR', FORE], ['shoulderL', 'elbowL', ARM], ['elbowL', 'wristL', FORE],
  ['hipR', 'kneeR', THIGH], ['kneeR', 'ankleR', SHIN], ['hipL', 'kneeL', THIGH], ['kneeL', 'ankleL', SHIN],
  ['head', 'neck'], ['head', 'chest'], ['neck', 'chest'], ['chest', 'pelvis'], ['neck', 'pelvis'],
  ['shoulderR', 'shoulderL'], ['neck', 'shoulderR'], ['neck', 'shoulderL'], ['chest', 'shoulderR'], ['chest', 'shoulderL'],
  ['pelvis', 'hipR'], ['pelvis', 'hipL'], ['hipR', 'hipL'], ['chest', 'hipR'], ['chest', 'hipL'],
  ['shoulderR', 'hipR'], ['shoulderL', 'hipL'], ['shoulderR', 'hipL'], ['shoulderL', 'hipR'],
]
const APART: [JointName, JointName, number][] = [
  ['hipR', 'ankleR', 15], ['hipL', 'ankleL', 15], ['shoulderR', 'wristR', 9], ['shoulderL', 'wristL', 9], ['kneeR', 'kneeL', 6.5], ['ankleR', 'ankleL', 6],
  ['wristR', 'pelvis', 8], ['wristL', 'pelvis', 8], ['head', 'shoulderR', 8.5], ['head', 'shoulderL', 8.5], ['kneeR', 'chest', 13], ['kneeL', 'chest', 13],
]
const SIZE: Partial<Record<JointName, number>> = { head: 4.6, neck: 4, chest: 6, pelvis: 6, shoulderR: 3.6, shoulderL: 3.6, ankleR: 3, ankleL: 3 }

export interface Fall {
  from: number
  frames: Float32Array
  start: Posture
  gun: { from: Vector3; way: Vector3; low: number; turn: number }
}

export function simulate(start: Posture, tick: number, speed: Vector3, push: Vector3, isHead: boolean, floor: number, rays: Rays | null): Fall {
  const now = new Float32Array(COUNT * 3)
  const old = new Float32Array(COUNT * 3)
  const frames = new Float32Array(STEPS * COUNT * 3)
  JOINTS.forEach((name, index) => {
    const at = start.at[name]
    const share = name === 'head' ? (isHead ? 1.9 : 0.8) : ['neck', 'chest', 'shoulderR', 'shoulderL'].includes(name) ? 1 : name === 'pelvis' ? 0.5 : 0.25
    now.set([at.x, at.y, at.z], index * 3)
    old.set([at.x - speed.x / 64 - push.x * share, at.y - speed.y / 64 - push.y * share, at.z - speed.z / 64 - push.z * share], index * 3)
  })
  const links = LINKS.map(([a, b, length]) => [place[a] * 3, place[b] * 3, length ?? start.at[a].distanceTo(start.at[b])] as const)
  const apart = APART.map(([a, b, length]) => [place[a] * 3, place[b] * 3, length] as const)
  const sizes = JOINTS.map((name) => SIZE[name] ?? 2.4)
  const draw = (a: number, b: number, length: number, onlyNear: boolean, stiff: number) => {
    const x = now[b]! - now[a]!
    const y = now[b + 1]! - now[a + 1]!
    const z = now[b + 2]! - now[a + 2]!
    const far = Math.sqrt(x * x + y * y + z * z) || 0.01
    if (onlyNear && far >= length) return
    const move = ((far - length) / far) * 0.5 * stiff
    now[a]! += x * move
    now[a + 1]! += y * move
    now[a + 2]! += z * move
    now[b]! -= x * move
    now[b + 1]! -= y * move
    now[b + 2]! -= z * move
  }
  for (let step = 0; step < STEPS; step++) {
    for (let at = 0; at < now.length; at++) {
      const before = now[at]!
      now[at] = before + (before - old[at]!) * SLOW - (at % 3 === 2 ? PULL : 0)
      old[at] = before
    }
    for (let round = 0; round < ROUNDS; round++) {
      for (const [a, b, length] of links) draw(a, b, length, false, 1)
      for (const [a, b, length] of apart) draw(a, b, length, true, 0.6)
    }
    for (let joint = 0; joint < COUNT; joint++) {
      const at = joint * 3
      const size = sizes[joint]!
      if (rays) {
        const dx = now[at]! - old[at]!
        const dy = now[at + 1]! - old[at + 1]!
        const way = Math.hypot(dx, dy)
        if (way > 0.35 && rays.far(old[at]!, old[at + 1]!, old[at + 2]! + 1, dx / way, dy / way, 0, way + size) !== Infinity) {
          now[at] = old[at]!
          now[at + 1] = old[at + 1]!
        }
      }
      const lift = 14
      const far = rays ? rays.far(now[at]!, now[at + 1]!, now[at + 2]! + lift, 0, 0, -1, lift + size + 40) : Infinity
      const low = (far === Infinity ? (rays ? -Infinity : floor) : now[at + 2]! + lift - far) + size
      if (now[at + 2]! >= low) continue
      now[at + 2] = low
      old[at + 2] = low
      old[at] = now[at]! - (now[at]! - old[at]!) * GRIP
      old[at + 1] = now[at + 1]! - (now[at + 1]! - old[at + 1]!) * GRIP
    }
    frames.set(now, step * COUNT * 3)
  }
  const from = new Vector3().setFromMatrixPosition(start.gun)
  const way = new Vector3(speed.x, speed.y, 0).multiplyScalar(0.7 / 64).addScaledVector(push, 0.7)
  const far = rays ? rays.far(from.x + way.x * 24, from.y + way.y * 24, from.z, 0, 0, -1, 600) : from.z - floor
  return { from: tick, frames, start, gun: { from, way, low: Math.min(from.z, from.z - (far === Infinity ? from.z - floor : far) + 0.9), turn: Math.atan2(start.headAhead.y, start.headAhead.x) + 0.6 } }
}

export function fallen({ from, frames, start, gun }: Fall, tick: number): Posture {
  const exact = Math.min(STEPS - 1.001, Math.max(0, tick - from))
  const step = Math.floor(exact)
  const part = exact - step
  const at = { ...start.at }
  JOINTS.forEach((name, index) => {
    const [one, two] = [(step * COUNT + index) * 3, ((step + 1) * COUNT + index) * 3]
    at[name] = new Vector3(
      frames[one]! + (frames[two]! - frames[one]!) * part,
      frames[one + 1]! + (frames[two + 1]! - frames[one + 1]!) * part,
      frames[one + 2]! + (frames[two + 2]! - frames[one + 2]!) * part,
    )
  })
  const spine = at.neck.clone().sub(at.pelvis).normalize()
  const chestAhead = at.shoulderL.clone().sub(at.shoulderR).cross(spine).normalize()
  const pelvisAhead = at.hipL.clone().sub(at.hipR).cross(spine).normalize()
  const headUp = at.head.clone().sub(at.neck).addScaledVector(chestAhead, -0.3).normalize()
  const headAhead = chestAhead.clone().addScaledVector(headUp, -chestAhead.dot(headUp)).normalize()
  const hands = (['R', 'L'] as const).map((side) => {
    const way = at[`wrist${side}`].clone().sub(at[`elbow${side}`]).normalize()
    const third = chestAhead.clone().addScaledVector(way, -chestAhead.dot(way)).normalize()
    return new Matrix4().makeBasis(way, third.clone().cross(way), third).setPosition(at[`wrist${side}`])
  }) as [Matrix4, Matrix4]
  const toe = (side: 'R' | 'L') => {
    const shin = at[`ankle${side}`].clone().sub(at[`knee${side}`]).normalize()
    return pelvisAhead.clone().addScaledVector(shin, 0.5 - pelvisAhead.dot(shin)).normalize()
  }
  const drop = Math.min(gun.from.z - gun.low, (PULL / 2) * exact * exact)
  const isDown = drop >= gun.from.z - gun.low
  const time = Math.min(exact, Math.sqrt(((gun.from.z - gun.low) * 2) / PULL))
  const lying = Math.min(1, drop / Math.max(1, gun.from.z - gun.low))
  const tilt = new Matrix4().makeRotationZ(gun.turn + time * 0.02).multiply(new Matrix4().makeRotationX((Math.PI / 2) * (isDown ? 1 : lying)))
  tilt.setPosition(gun.from.x + gun.way.x * time, gun.from.y + gun.way.y * time, gun.from.z - drop)
  return { at, chestAhead, pelvisAhead, headAhead, headUp, feet: [toe('R'), toe('L')], hands, gun: tilt }
}
