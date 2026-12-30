import { type BufferGeometry, Group, type Material, Matrix4, Mesh, Vector3 } from 'three'
import type { Pose } from '../decode'
import { type Dyes } from '../world/shading'
import { ARM, dye, FORE, glovesOf, type Outfit, sleeveOf } from './body'
import type { Holding } from './figure'
import { type Facts, factsOf, modelOf } from './guns'
import { GRASPS, type Grasp, sculptHand } from './hand'
import { aimOf, bend, eyesOf, RADIANS, smooth } from './posture'
import { type Paint, Sculpt } from './sculpt'
import type { Steel } from './steel'

const TICKS = 64
const FALL = 800 / TICKS / TICKS
const BRASS: Paint = [0xd6a848, 0.28, 0.9]
const HOLES: Record<Facts['hold'], readonly [number, number, number]> = {
  long: [15.5, -7.3, -7.8], short: [15.8, -7, -7.5], pistol: [19, -7.3, -6.6], twin: [18, -6.4, -6.8], zap: [18, -6.4, -6.6],
  knife: [17.5, -10.2, -7.8], throw: [14.5, -5.4, -4.6], bomb: [15.5, 0, -7.2],
}

export interface Moves {
  sinceShot: number
  shots: number
  reload: number | null
  throwing: number | null
  thrown: boolean
  swing: number | null
  planting: number | null
  landed: number | null
  time: number
  lagYaw: number
  lagPitch: number
  shells: { since: number; seed: number }[]
}

function forearm(side: Outfit['side'], isMe: boolean, isLeft: boolean): BufferGeometry {
  const sleeve = sleeveOf(side)
  const { glove, pad, accent, bare } = glovesOf({ side, isMe })
  const fold = (seed: number, deep: number) => (angle: number) => 1 + deep * Math.sin(3 * angle + seed * 1.7)
  const ring = (x: number, thick: number, wide: number, paint: Paint, shade = 1, wave?: (angle: number) => number) => ({ at: [x, 0, 0] as [number, number, number], half: [thick, wide] as const, paint, power: 2.3, shade, wave })
  const mark = (x: number, thick: number, wide: number, under: Paint) => (isLeft ? [ring(x, thick, wide, under), ring(x + 0.02, thick + 0.12, wide + 0.12, accent), ring(x + 0.62, thick + 0.1, wide + 0.1, accent), ring(x + 0.64, thick - 0.03, wide - 0.03, under)] : [])
  const upper = [ring(-8, 2.7, 3.1, sleeve), ring(-4, 2.68, 3.02, sleeve, 1, fold(1, 0.03)), ring(-1.4, 2.56, 2.9, sleeve, 1, fold(2, 0.04)), ring(0, 2.5, 2.84, sleeve, 1, fold(3, 0.03))]
  const lower = bare
    ? [
        ring(0.5, 2.46, 2.78, sleeve), ring(0.62, 2.72, 3.04, sleeve, 0.92), ring(1.2, 2.8, 3.1, sleeve, 1, fold(4, 0.03)), ring(1.9, 2.74, 3.04, sleeve, 0.9), ring(2.02, 2.36, 2.62, bare, 0.62),
        ring(2.6, 2.34, 2.6, bare, 0.85), ring(3.8, 2.22, 2.48, bare), ring(5.2, 1.98, 2.24, bare), ...mark(6.2, 1.8, 2.06, bare), ring(7.2, 1.58, 1.9, bare), ring(8.4, 1.36, 1.66, bare, 0.85), ring(9.4, 1.2, 1.5, bare, 0.7), ring(10.4, 1.08, 1.4, bare, 0.6),
      ]
    : [
        ring(1.4, 2.42, 2.72, sleeve, 1, fold(4, 0.035)), ring(2.8, 2.28, 2.54, sleeve, 1, fold(5, 0.03)), ring(4, 2.14, 2.38, sleeve, 1, fold(6, 0.03)), ...mark(4.5, 2.08, 2.32, sleeve), ring(5.3, 1.96, 2.2, sleeve, 0.92),
        ring(5.6, 2.08, 2.32, sleeve), ring(5.95, 1.88, 2.12, sleeve, 0.86), ring(6.3, 2, 2.24, sleeve), ring(6.65, 1.8, 2.04, sleeve, 0.86), ring(6.95, 1.9, 2.14, sleeve), ring(7.12, 1.72, 1.98, sleeve, 0.8),
        ring(7.16, 1.9, 2.14, sleeve), ring(7.5, 1.94, 2.18, sleeve), ring(7.72, 1.86, 2.1, sleeve, 0.85), ring(7.76, 1.4, 1.66, sleeve, 0.5), ring(9, 1.26, 1.54, sleeve, 0.5), ring(10.4, 1.08, 1.4, sleeve, 0.5),
      ]
  const cuff = [
    ring(8.6, 1.34, 1.62, glove, 0.4), ring(8.1, 1.48, 1.76, glove, 0.5), ring(8.06, 1.64, 1.92, glove), ring(8.3, 1.66, 1.94, glove), ring(9.3, 1.48, 1.76, glove, 0.9), ring(9.34, 1.58, 1.86, pad),
    ring(9.86, 1.5, 1.78, pad), ring(9.9, 1.4, 1.68, glove, 0.85), ring(10.5, 1.24, 1.56, glove, 0.8),
  ]
  return new Sculpt().loft([...upper, ...lower], { sides: 18, ends: [false, true] }).loft(cuff, { sides: 14, ends: [false, true] }).build()
}

const geometries = new Map<string, BufferGeometry>()
const cached = (key: string, make: () => BufferGeometry) => {
  let geometry = geometries.get(key)
  if (!geometry) geometries.set(key, (geometry = make()))
  return geometry
}

const place = (x: number, y: number, z: number) => new Vector3(x, y, z)

function basis(ahead: Vector3, thumbward: Vector3, at: Vector3): Matrix4 {
  const one = ahead.clone().normalize()
  const third = one.clone().cross(thumbward).normalize()
  return new Matrix4().makeBasis(one, third.clone().cross(one).normalize(), third).setPosition(at)
}

const eased = (from: number, to: number, value: number) => smooth(from, to, value)
const bump = (from: number, top: number, to: number, value: number) => smooth(from, top, value) * (1 - smooth(top, to, value))

export const shellShape = () => new Sculpt().rod([-0.55, 0, 0], [0.35, 0, 0], 0.19, BRASS, 0.19, 10).rod([0.35, 0, 0], [0.6, 0, 0], 0.19, BRASS, 0.12, 10).build()

export class ViewModel {
  readonly root = new Group()
  private readonly gun = new Group()
  private readonly body: Mesh
  private readonly mag: Mesh
  private readonly slide: Mesh
  private readonly second: Mesh
  private readonly hands: [Mesh, Mesh]
  private readonly arms: [Mesh, Mesh]
  private readonly shells: Mesh[]
  readonly muzzle = new Vector3()

  constructor(material: Material, private readonly steel: Steel, private readonly dyes: Dyes) {
    const mesh = (of: Material = material) => {
      const made = new Mesh(undefined, of)
      made.frustumCulled = false
      made.matrixAutoUpdate = false
      return made
    }
    this.body = mesh(steel.material)
    this.mag = mesh(steel.material)
    this.slide = mesh(steel.material)
    this.second = mesh(steel.material)
    this.hands = [mesh(), mesh()]
    this.arms = [mesh(), mesh()]
    const shell = shellShape()
    this.shells = Array.from({ length: 5 }, () => {
      const made = mesh()
      made.geometry = shell
      return made
    })
    this.gun.matrixAutoUpdate = false
    this.root.matrixAutoUpdate = false
    this.gun.add(this.body, this.mag, this.slide)
    this.root.add(this.gun, this.second, ...this.hands, ...this.arms, ...this.shells)
  }

  private fit({ name, look, gloves: worn }: Holding, { side, isMe }: Outfit, facts: Facts) {
    const { body, mag, slide } = modelOf(name)
    dye(this.dyes, side, worn)
    if (!body.boundingBox) body.computeBoundingBox()
    this.steel.dress(look, body.boundingBox!.min.x, body.boundingBox!.max.x, facts.hold === 'knife')
    this.body.geometry = body
    this.second.geometry = body
    this.mag.visible = !!mag
    this.slide.visible = !!slide
    if (mag) this.mag.geometry = mag
    if (slide) this.slide.geometry = slide
    const grasps: Record<Facts['hold'], readonly [Grasp, Grasp]> = {
      long: [GRASPS.trigger, GRASPS.hold], short: [GRASPS.trigger, GRASPS.hold], pistol: [GRASPS.trigger, GRASPS.hold], twin: [GRASPS.trigger, GRASPS.trigger],
      zap: [GRASPS.trigger, GRASPS.open], knife: [GRASPS.fist, GRASPS.open], throw: [GRASPS.round, GRASPS.open], bomb: [GRASPS.hold, GRASPS.hold],
    }
    const gloves = glovesOf({ side, isMe })
    const key = `${side}${isMe}`
    const [right, left] = grasps[facts.hold]
    const nameOf = (grasp: Grasp) => Object.entries(GRASPS).find(([, each]) => each === grasp)![0]
    this.hands[0].geometry = cached(`R${key}${nameOf(right)}`, () => sculptHand(new Sculpt(), 1, right, gloves, 16).build())
    this.hands[1].geometry = cached(`L${key}${nameOf(left)}`, () => sculptHand(new Sculpt(), -1, left, gloves, 16).build())
    this.arms[0].geometry = cached(`r${key}`, () => forearm(side, isMe, false))
    this.arms[1].geometry = cached(`l${key}`, () => forearm(side, isMe, true))
  }

  show(pose: Pose, holding: Holding, outfit: Outfit, moves: Moves) {
    const facts = factsOf(holding.name)
    this.fit(holding, outfit, facts)
    const { ahead, left, up } = aimOf(pose.yaw, pose.pitch)
    this.root.matrix.makeBasis(ahead, left, up).setPosition(eyesOf(pose))
    this.root.matrixWorldNeedsUpdate = true

    const { hold } = facts
    const drawn = Math.min(1, pose.drawn / (hold === 'long' ? 44 : 30))
    const speed = Math.hypot(pose.vx, pose.vy)
    const pace = smooth(10, 230, speed) * (pose.airborne ? 0.2 : 1) * (1 - pose.duck * 0.5)
    const beat = pose.steps * Math.PI * 2
    const kick = moves.sinceShot < 40 ? facts.kick * Math.exp(-moves.sinceShot / 3.4) * smooth(-0.8, 0.8, moves.sinceShot) : 0
    const spray = Math.min(1, moves.shots / 9) * Math.exp(-moves.sinceShot / 14)
    const reload = moves.reload
    const tilt = reload === null ? 0 : eased(0, 0.13, reload) * (1 - eased(0.84, 1, reload))
    const down = (1 - drawn) ** 2
    const planting = moves.planting === null ? 0 : smooth(0, 0.15, moves.planting)
    const breath = Math.sin(moves.time * 1.6) * (1 - pace)
    const dip = moves.landed === null ? 0 : bump(0, 5, 18, moves.landed)

    const home = place(...HOLES[hold])
    home.x += -kick * 1.15 - pose.duck * 0.5
    home.y += Math.sin(beat) * 0.34 * pace + moves.lagYaw * 0.05
    home.z += -Math.abs(Math.cos(beat)) * 0.4 * pace + 0.12 * pace - pose.duck * 0.25 - down * 9 + kick * 0.16 - moves.lagPitch * 0.05 + Math.max(-1.6, Math.min(1.6, pose.vz * -0.006)) + spray * 0.2 + breath * 0.06 - dip * 0.9
    if (hold === 'bomb') home.z += -planting * 2
    if (pose.defusing) home.z -= 12
    const pistol = hold === 'pistol' || hold === 'twin' || hold === 'zap'
    home.add(place(tilt * (pistol ? -2 : 1), tilt * (pistol ? 0.6 : 0.4), tilt * (pistol ? 3 : 3.4)))

    let nod = (pistol ? 0.6 : 2.4) + kick * (pistol ? 7 : 1.7) + down * -34 + tilt * (pistol ? 16 : 9) - moves.lagPitch * 0.16 + breath * 0.14 - dip * 2.2
    let turn = (pistol ? 6.5 : 5.6) + moves.lagYaw * 0.2 + tilt * (pistol ? 14 : 10) + spray * Math.sin(moves.shots * 1.7) * 0.6
    let roll = tilt * (pistol ? 30 : 36) + Math.sin(beat) * 1.4 * pace + moves.lagYaw * 0.18
    if (hold === 'knife') {
      turn = 46
      nod = 29 - down * 40
      roll = -18
      const swing = moves.swing ?? 1
      const slash = bump(0, 0.3, 1, swing)
      home.add(place(slash * 5, slash * 9 - eased(0, 0.12, swing) * (1 - eased(0.12, 0.3, swing)) * 3, slash * 2.6))
      turn += slash * 44
      nod -= slash * 34
    }
    if (hold === 'throw') {
      const wind = moves.throwing === null ? 0 : moves.throwing
      home.add(place(-3.4 * bump(0, 0.62, 0.86, wind) + 9 * eased(0.7, 0.95, wind), -1.4 * bump(0, 0.6, 0.9, wind) + 2 * eased(0.75, 1, wind), 3.8 * bump(0, 0.62, 1, wind) - 5 * eased(0.86, 1, wind)))
      nod = 6 + 40 * bump(0, 0.6, 0.85, wind) - 60 * eased(0.74, 1, wind)
      turn = 14
      roll = -12
    }
    if (hold === 'bomb') {
      nod = 24 - planting * 30
      turn = 0
      roll = 0
    }

    const gun = new Matrix4().makeRotationZ(turn * RADIANS).multiply(new Matrix4().makeRotationY(-nod * RADIANS)).multiply(new Matrix4().makeRotationX(roll * RADIANS)).setPosition(home)
    this.gun.matrix.copy(gun)
    this.gun.visible = !(hold === 'throw' && moves.thrown) && !pose.defusing
    this.gun.matrixWorldNeedsUpdate = true
    const at = (x: number, y: number, z: number) => place(x, y, z).applyMatrix4(gun)
    const way = (x: number, y: number, z: number) => place(x, y, z).transformDirection(gun)
    this.muzzle.copy(at(...facts.muzzle))

    const pull = reload === null ? 0 : eased(0.18, 0.34, reload) - eased(0.44, 0.6, reload)
    const rack = reload === null ? 0 : bump(0.68, 0.76, 0.86, reload)
    const cycle = facts.bolt ? moves.sinceShot / Math.max(24, facts.gap * 0.72) : 2
    const stroke = facts.bolt ? bump(0.24, 0.5, 0.82, cycle) : 0
    this.mag.matrix.makeTranslation(pistol ? pull * -2 : pull * -0.8, 0, facts.shells ? 0 : -pull * (pistol ? 7 : 11))
    const isEmpty = pose.ammo === 0 && reload === null && pistol
    const back = facts.bolt ? 0 : Math.max(kick > 0.02 ? Math.exp(-moves.sinceShot / 1.6) : 0, rack, isEmpty ? 1 : 0)
    const lift = facts.bolt && !facts.shells && hold === 'long' ? bump(0.12, 0.4, 0.95, cycle) : 0
    const travel = facts.bolt ? (hold === 'long' && facts.zooms ? 3 : 2.4) : pistol ? 1.35 : 1.7
    this.slide.matrix.makeRotationX(lift * 0.9)
    if (lift) this.slide.matrix.multiply(new Matrix4().makeTranslation(0, 0, 0)).setPosition(-stroke * travel, -Math.sin(lift * 0.9) * -3.8, 3.8 * (1 - Math.cos(lift * 0.9)))
    else this.slide.matrix.setPosition(-(facts.bolt ? stroke : back) * travel, 0, 0)

    const wristR = lift ? at(-1.4 - stroke * travel, -3.4, 1.4) : at(-3, -1.05, -0.2)
    const right = hold === 'throw' ? basis(way(0.86, 0.32, 0.4), way(0, 0.5, 0.9), at(-2.8, -0.6, -1.1))
      : hold === 'knife' ? basis(way(0.34, 0, -0.94), way(1, 0, 0), at(-2.16, -1.25, 3.76))
      : hold === 'bomb' ? basis(way(0.9, 0.3, 0.1), way(0, 0, 1), at(-2.6, -4.7, 0))
      : basis(way(1, 0, -0.06), way(0.06, 0, 1), wristR)
    this.hands[0].matrix.copy(right)
    const typing = planting ? Math.sin(moves.planting! * 40) * 0.5 : 0
    let wrist: Matrix4
    if (hold === 'long' || hold === 'short') {
      const [x, y, z] = facts.fore
      const busy = reload === null ? 0 : eased(0.03, 0.15, reload) - eased(0.84, 0.97, reload)
      const toBolt = reload === null ? 0 : eased(0.6, 0.68, reload) - eased(0.82, 0.9, reload)
      const pump = facts.bolt && !facts.zooms ? stroke * travel : 0
      const spot = place(x - pump, y, z).lerp(place(facts.shells ? 5.4 : 5.4 - pull, 0, facts.shells ? 0.6 - Math.abs(Math.sin(reload! * Math.PI)) * 1.4 : -2.4 - pull * 11), busy).lerp(place(4.6 - rack * 1.6, 1.6, 4.4), toBolt)
      const fingers = place(0.62, -1, 0.1).normalize()
      wrist = basis(way(...fingers.toArray()), way(-1, -0.62, 0), at(spot.x - fingers.x * 3.1, spot.y - fingers.y * 3.1, spot.z - 1.75))
    } else if (hold === 'pistol' || hold === 'zap') {
      const busy = reload === null ? 0 : eased(0.02, 0.16, reload) - eased(0.66, 0.84, reload)
      const spot = place(-1.9, 2.3, -0.9).lerp(place(-2.6 - pull * 2, 1.8, -4.4 - pull * 6.4), busy)
      wrist = basis(way(0.86, -0.5, 0.12), way(0.1, 0, -1), at(spot.x - 0.6, spot.y, spot.z))
    } else if (hold === 'twin') wrist = right
    else if (hold === 'bomb') wrist = basis(way(0.9, -0.36, 0.2 - typing * 0.2), way(0, 0, -1), at(-2.4 + planting * 1.4, 4.7 - planting * 2.4, planting * (2.4 + typing)))
    else if (hold === 'throw') {
      const wind = moves.throwing ?? 0
      wrist = basis(place(0.8, -0.62, 0.3), place(0, 0.3, -1), place(12.5 - wind * 5, 3.8 + wind * 3, -8.4 - down * 9 - wind * 2))
    } else wrist = basis(place(0.86, -0.5, 0.34), place(0.1, 0.4, -1), place(11, 6.6, -10.6 - down * 9 + Math.sin(beat) * 0.3 * pace))
    if (pose.defusing) {
      const work = Math.sin(pose.drawn * 0.24) * 0.5
      this.hands[0].matrix.copy(basis(place(1, 0.24, -0.34), place(0.2, 0.3, 1), place(13 + work, -4.6, -8)))
      wrist = basis(place(1, -0.24, -0.34), place(0.2, -0.3, -1), place(13 - work, 4.6, -8))
    }
    this.second.visible = hold === 'twin'
    if (hold === 'twin') {
      const other = gun.clone()
      other.setPosition(home.x, -home.y, home.z)
      this.second.matrix.copy(other)
      const mirrored = basis(way(1, 0, -0.06), way(0.06, 0, -1), place(-3, 1.05, -0.2).applyMatrix4(other))
      wrist = mirrored
    }
    this.hands[1].matrix.copy(wrist)
    this.arm(this.arms[0], this.hands[0].matrix, hold === 'knife' ? place(-7, -8.6, -10.4) : place(-5, -9.5, -9.5), hold === 'knife' ? place(0, -0.2, -1) : place(0, -1, -0.7))
    this.arm(this.arms[1], this.hands[1].matrix, hold === 'long' || hold === 'short' ? place(3, 7.5, -17.5) : place(-5, 8.6, -12), place(0, 0.7, -1))
    this.throwShells(facts, moves, at, way)
  }

  private arm(arm: Mesh, hand: Matrix4, shoulder: Vector3, pole: Vector3) {
    const wrist = new Vector3().setFromMatrixPosition(hand)
    const elbow = bend(shoulder, wrist, ARM, FORE, pole)
    const ahead = wrist.clone().sub(elbow).normalize()
    const third = new Vector3().setFromMatrixColumn(hand, 2)
    third.addScaledVector(ahead, -third.dot(ahead)).normalize()
    arm.matrix.makeBasis(ahead, third.clone().cross(ahead), third).setPosition(wrist.clone().addScaledVector(ahead, -FORE + 0.4))
  }

  private throwShells(facts: Facts, { shells }: Moves, at: (x: number, y: number, z: number) => Vector3, way: (x: number, y: number, z: number) => Vector3) {
    for (const [index, mesh] of this.shells.entries()) {
      const shell = shells[index]
      const time = shell ? shell.since - (facts.bolt ? 26 : 0) : -1
      mesh.visible = !!shell && time >= 0 && time < 30 && facts.hold !== 'zap'
      if (!mesh.visible) continue
      const { seed } = shell!
      const out = way(-0.12 - seed * 0.16, -1, 0.42 + seed * 0.3)
      const spot = at(...facts.eject).addScaledVector(out, time * (1.25 + seed * 0.4))
      spot.z -= FALL * 0.9 * time * time
      mesh.matrix.makeRotationZ(time * (0.5 + seed)).multiply(new Matrix4().makeRotationY(time * 0.7 + seed * 3)).setPosition(spot)
    }
  }
}
