import { Bone, DataTexture, FloatType, Quaternion, RGBAFormat, Skeleton, Vector3 } from 'three'
import type { ArmsSkeleton } from 'viewer/lib/viewer/skeleton'
import { attach, type Pose, STRIDE } from './motion'

const IN_FLIGHT = 3

export class Palette extends Skeleton {
  private readonly waiting: DataTexture[]

  constructor(count: number) {
    super(Array.from({ length: count }, () => new Bone()))
    this.computeBoneTexture()
    const { data, width, height } = this.boneTexture!.image
    this.waiting = Array.from({ length: IN_FLIGHT - 1 }, () => new DataTexture(data, width, height, RGBAFormat, FloatType))
  }

  override update() {
    this.waiting.push(this.boneTexture!)
    this.boneTexture = this.waiting.shift()!
    this.boneTexture.needsUpdate = true
  }

  override dispose() {
    super.dispose()
    for (const texture of this.waiting) texture.dispose()
  }
}

interface Twist {
  target: number
  over: number
  axis: number
  along: number
  weight: number
  before: Quaternion
  rest: number
}

const AXES = ['x', 'y', 'z'] as const
const [one, two, turn] = [new Quaternion(), new Quaternion(), new Quaternion()]
const [from, to] = [new Vector3(), new Vector3()]
const lone = new Float32Array(STRIDE)

const turnOf = (pose: Pose, bone: number, out: Quaternion) => out.fromArray(pose, bone * STRIDE + 3)
const placeOf = (pose: Pose, bone: number, out: Vector3) => out.fromArray(pose, bone * STRIDE)
const angleOf = (value: Quaternion, axis: number) => 2 * Math.atan2(value[AXES[axis]!], value.w)

function invert(pose: Pose, at: number, out: Pose, into: number) {
  one.fromArray(pose, at + 3).conjugate()
  from.fromArray(pose, at).applyQuaternion(one).negate()
  from.toArray(out, into)
  one.toArray(out, into + 3)
}

export class Binding {
  readonly palette: Palette
  readonly posed: Pose
  private readonly rest: Pose
  private readonly back: Pose
  private readonly bind: Pose
  private readonly order: number[] = []
  private readonly twists: (Twist | null)[]
  private readonly aims: number[]
  private readonly sources: number[]

  constructor(private readonly skeleton: ArmsSkeleton, animated: readonly string[]) {
    const { bones, parents, pos, rot, twists = [] } = skeleton
    const count = bones.length
    this.palette = new Palette(count)
    this.rest = new Float32Array(count * STRIDE)
    this.bind = new Float32Array(count * STRIDE)
    this.back = new Float32Array(count * STRIDE)
    this.posed = new Float32Array(count * STRIDE)
    this.sources = bones.map((name) => animated.indexOf(name))
    bones.forEach((_, bone) => this.rest.set([...pos[bone]!, ...rot[bone]!], bone * STRIDE))
    const done = new Set<number>()
    const settle = (bone: number) => {
      if (done.has(bone)) return
      done.add(bone)
      const parent = parents[bone]!
      if (parent >= 0) settle(parent)
      if (parent < 0) this.bind.set(this.rest.subarray(bone * STRIDE, (bone + 1) * STRIDE), bone * STRIDE)
      else attach(this.bind, bone * STRIDE, this.bind, parent * STRIDE, this.rest, bone * STRIDE)
      invert(this.bind, bone * STRIDE, this.back, bone * STRIDE)
    }
    bones.forEach((_, bone) => settle(bone))
    this.twists = bones.map((name, bone) => {
      const known = twists.find((twist) => twist.bone === name)
      const target = known ? bones.indexOf(known.target) : -1
      if (!known || target < 0 || this.sources[bone]! >= 0) return null
      const over = parents[target]!
      const local = this.localTurn(this.bind, target, over, new Quaternion())
      const before = known.offset && over >= 0 ? new Quaternion(...known.offset).normalize().conjugate() : local.clone().conjugate()
      return { target, over, axis: known.targetAxis, along: known.axis, weight: known.weight, before, rest: angleOf(before.clone().multiply(local), known.targetAxis) }
    })
    this.aims = bones.map((name, bone) => {
      const side = this.sources[bone]! < 0 ? /^scapula_([LR])$/.exec(name)?.[1] : undefined
      return side ? bones.indexOf(`scap_${side}_AIMAT`) : -1
    })
    const queued = new Set<number>()
    const queue = (bone: number) => {
      if (bone < 0 || queued.has(bone)) return
      queued.add(bone)
      if (this.sources[bone]! < 0) queue(parents[bone]!)
      const twist = this.twists[bone]
      if (twist) {
        queue(twist.over)
        queue(twist.target)
      }
      queue(this.aims[bone]!)
      this.order.push(bone)
    }
    bones.forEach((_, bone) => queue(bone))
  }

  private localTurn(pose: Pose, bone: number, over: number, out: Quaternion) {
    turnOf(pose, bone, out)
    return over < 0 ? out : out.premultiply(turnOf(pose, over, two).conjugate())
  }

  place(world: Pose, without?: string) {
    const { posed, rest, bind, back, order, sources, twists, aims, palette, skeleton: { parents, bones } } = this
    const gone = without ? bones.indexOf(without) : -1
    const matrices = palette.boneMatrices!
    for (const bone of order) {
      const at = bone * STRIDE
      const source = sources[bone]!
      const parent = parents[bone]!
      if (source >= 0) for (let value = 0; value < STRIDE; value++) posed[at + value] = world[source * STRIDE + value]!
      else if (parent < 0) for (let value = 0; value < STRIDE; value++) posed[at + value] = bind[at + value]!
      else attach(posed, at, posed, parent * STRIDE, rest, at)
      const twist = twists[bone]
      if (twist) {
        const { target, over, before, axis, along, weight } = twist
        const roll = angleOf(turn.copy(before).multiply(this.localTurn(posed, target, over, one)), axis) - twist.rest
        const half = (Math.atan2(Math.sin(roll), Math.cos(roll)) * weight) / 2
        one.set(0, 0, 0, Math.cos(half))[AXES[along]!] = Math.sin(half)
        turnOf(posed, bone, two).multiply(one).toArray(posed, at + 3)
      }
      const aim = aims[bone]!
      if (aim >= 0) {
        turnOf(posed, bone, one)
        from.copy(placeOf(bind, aim, from)).sub(placeOf(bind, bone, to)).applyQuaternion(turnOf(bind, bone, two).conjugate()).applyQuaternion(one).normalize()
        to.copy(placeOf(posed, aim, to))
        to.x -= posed[at]!
        to.y -= posed[at + 1]!
        to.z -= posed[at + 2]!
        turn.setFromUnitVectors(from, to.normalize()).multiply(one).toArray(posed, at + 3)
      }
    }
    for (let bone = 0; bone < sources.length; bone++) {
      attach(lone, 0, posed, bone * STRIDE, back, bone * STRIDE)
      const [px, py, pz, x, y, z, w] = lone as unknown as [number, number, number, number, number, number, number]
      const at = bone * 16
      if (bone === gone) {
        matrices.fill(0, at, at + 16)
        continue
      }
      matrices[at] = 1 - 2 * (y * y + z * z)
      matrices[at + 1] = 2 * (x * y + z * w)
      matrices[at + 2] = 2 * (x * z - y * w)
      matrices[at + 4] = 2 * (x * y - z * w)
      matrices[at + 5] = 1 - 2 * (x * x + z * z)
      matrices[at + 6] = 2 * (y * z + x * w)
      matrices[at + 8] = 2 * (x * z + y * w)
      matrices[at + 9] = 2 * (y * z - x * w)
      matrices[at + 10] = 1 - 2 * (x * x + y * y)
      matrices[at + 12] = px
      matrices[at + 13] = py
      matrices[at + 14] = pz
      matrices[at + 15] = 1
    }
  }

  dispose() {
    this.palette.dispose()
  }
}
