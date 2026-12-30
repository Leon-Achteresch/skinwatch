import { type BufferGeometry, Euler, Group, type Material, Matrix4, Mesh, type MeshPhysicalMaterial, SkinnedMesh, Vector3 } from 'three'
import type { Pose as Standing, Seat } from '../decode'
import { RADIANS, smooth } from '../stage/posture'
import { chance } from '../stage/puffs'
import { type Motion, newPose, type Pose, STRIDE, toWorld } from './motion'
import { Binding } from './rig'
import { type Deeds, perform, playsOf } from './script'
import type { Dressed } from './wardrobe'

const SAME = new Matrix4()
const KEPT = 14
const STEP = 70
const LAG = 1.6
const FALL = 400
const FLYING = 0.5

export interface Worn {
  gun: Dressed
  hands: Dressed
  motion: Motion
}

export interface Lean {
  ahead: number
  left: number
  up: number
  roll: number
}

interface Rigged {
  group: Group
  bindings: Binding[]
  materials: Set<Material>
  used: number
}

interface Stand {
  rigs: [Pose, Pose]
  spare: [Pose, Pose]
  world: Pose
  names: string[]
  hold: number
}

export function meshOf(geometry: BufferGeometry, material: Material, binding: Binding): SkinnedMesh {
  const mesh = new SkinnedMesh(geometry, material)
  mesh.bindMode = 'detached'
  mesh.bind(binding.palette, SAME)
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  return mesh
}

const mirror = (material: Material, isMirrored: boolean) => {
  const { normalScale } = material as MeshPhysicalMaterial
  if (normalScale) normalScale.y = Math.abs(normalScale.y) * (isMirrored ? -1 : 1)
}

export function leanOf({ vx, vy, way, airborne, yaw, pitch }: Standing, before: Pick<Standing, 'yaw' | 'pitch'>, landed: number | null): Lean {
  const speed = Math.min(320, Math.hypot(vx, vy)) * (airborne ? 0.2 : 1)
  const wave = (long: number) => 0.3 + 0.7 * Math.sin((way / long) * Math.PI * 2)
  const [turn, nod] = [(yaw - before.yaw) * RADIANS, (pitch - before.pitch) * RADIANS]
  const dip = landed === null ? 0 : smooth(0, 5, landed) * (1 - smooth(5, 18, landed))
  const climb = speed * 0.0016 * wave(STEP)
  return {
    ahead: (Math.cos(turn) * Math.cos(nod) - 1) * LAG + climb * 0.3,
    left: -Math.max(-0.4, Math.min(0.4, Math.sin(turn))) * LAG - speed * 0.0022 * wave(STEP * 2),
    up: Math.max(-0.4, Math.min(0.4, Math.sin(nod))) * LAG + climb * 0.5 - speed * 0.0012 - dip * 0.45,
    roll: climb * 0.8,
  }
}

export class FirstPerson {
  readonly root = new Group()
  readonly muzzle = new Vector3()
  private readonly port = new Vector3()
  private readonly seat = new Matrix4()
  private readonly rigged = new Map<Dressed, Rigged>()
  private readonly stands = new WeakMap<Motion, Stand>()
  private readonly shells: Mesh[]

  constructor(shell: BufferGeometry, brass: Material) {
    this.root.matrixAutoUpdate = false
    this.shells = Array.from({ length: 5 }, () => {
      const mesh = new Mesh(shell, brass)
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      return mesh
    })
    this.root.add(...this.shells)
  }

  private rig(dressed: Dressed, names: readonly string[]): Rigged {
    let known = this.rigged.get(dressed)
    if (!known) {
      const group = new Group()
      const bindings = dressed.layers.map(({ pieces, skeleton }) => {
        const binding = new Binding(skeleton, names)
        group.add(...pieces.map(({ geometry, material }) => meshOf(geometry, material, binding)))
        return binding
      })
      group.matrixAutoUpdate = false
      known = { group, bindings, materials: new Set(dressed.layers.flatMap(({ pieces }) => pieces.map(({ material }) => material))), used: performance.now() }
      this.rigged.set(dressed, known)
      this.root.add(group)
      this.sweep()
    }
    known.used = performance.now()
    return known
  }

  private sweep() {
    if (this.rigged.size <= KEPT) return
    const [oldest] = [...this.rigged].sort(([, one], [, two]) => one.used - two.used)
    if (oldest) this.drop(...oldest)
  }

  private drop(dressed: Dressed, { group, bindings }: Rigged) {
    this.root.remove(group)
    for (const binding of bindings) binding.dispose()
    this.rigged.delete(dressed)
  }

  private standOf(motion: Motion): Stand {
    let stand = this.stands.get(motion)
    if (!stand) {
      const [body, gun] = motion.rigs as [Motion['rigs'][0], Motion['rigs'][0]]
      const names = [...body.bones, ...gun.bones]
      stand = { rigs: [newPose(body), newPose(gun)], spare: [newPose(body), newPose(gun)], world: new Float32Array(names.length * STRIDE), names, hold: body.bones.indexOf('wpn') }
      this.stands.set(motion, stand)
    }
    return stand
  }

  show({ gun, hands, motion }: Worn, eyes: Matrix4, { right, ahead, up, isLeft }: Seat, lean: Lean, deeds: Deeds, shells: readonly { since: number; seed: number }[] = []) {
    const { rigs, spare, world, names, hold } = this.standOf(motion)
    const [body, piece] = motion.rigs as [Motion['rigs'][0], Motion['rigs'][0]]
    const plays = playsOf(motion, deeds)
    perform(motion, plays, rigs[0], spare[0], 0)
    perform(motion, plays, rigs[1], spare[1], 1)
    toWorld(body, rigs[0], world)
    toWorld(piece, rigs[1], world, body.bones.length, hold)
    const shown = [this.rig(hands, names), this.rig(gun, names)]
    for (const each of this.rigged.values()) each.group.visible = shown.includes(each)
    for (const { bindings, materials } of shown) {
      for (const binding of bindings) binding.place(world, deeds.isSilenced ? undefined : 'silencer')
      for (const material of materials) mirror(material, isLeft)
    }
    const side = isLeft ? -1 : 1
    this.seat.makeScale(1, side, 1).multiply(new Matrix4().makeRotationFromEuler(new Euler(lean.roll * RADIANS, 0, 0)).setPosition(ahead + lean.ahead, lean.left * side - right, up + lean.up))
    this.root.matrix.multiplyMatrices(eyes, this.seat)
    this.root.matrixWorldNeedsUpdate = true
    const spot = (out: Vector3, ...wanted: string[]) => {
      const bone = wanted.map((name) => names.indexOf(name)).find((index) => index >= 0) ?? hold
      return out.fromArray(world, bone * STRIDE)
    }
    spot(this.muzzle, ...(deeds.isSilenced ? ['muzzle2'] : []), 'muzzle').applyMatrix4(this.seat)
    spot(this.port, 'bolt', 'slide', 'pump')
    this.eject(motion, shells)
  }

  private eject({ clips }: Motion, shells: readonly { since: number; seed: number }[]) {
    const clip = clips.get('shoot1') ?? clips.get('shoot_right1')
    const wait = (clip?.cues.findLast(([, kind]) => kind === 'Particle')?.[0] ?? 0) * (clip?.duration ?? 0)
    for (const [index, mesh] of this.shells.entries()) {
      const shell = shells[index]
      const since = (shell?.since ?? -1) - wait
      mesh.visible = !!shell && since >= 0 && since < FLYING
      if (!mesh.visible) continue
      const { seed } = shell!
      const speed = 85 + seed * 30
      const [ahead, up] = [-0.1 + chance(seed * 7) * 0.24, 0.4 + seed * 0.35]
      mesh.matrix
        .makeRotationFromEuler(new Euler(since * 9 * seed, since * 46 + seed * 3, since * (30 + seed * 40)))
        .setPosition(this.port.x + ahead * speed * since, this.port.y - speed * since, this.port.z + up * speed * since - (FALL * since * since))
      mesh.matrixWorldNeedsUpdate = true
    }
  }

  dispose() {
    for (const [dressed, rigged] of [...this.rigged]) this.drop(dressed, rigged)
  }
}
