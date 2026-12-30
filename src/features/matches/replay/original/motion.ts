export const STRIDE = 7
const MAGIC = 0x314d4b53
const TURN = 1 / 32767

export interface Rig {
  name: string
  bones: string[]
  parents: number[]
  rest: number[][]
}

export interface Part {
  rig: Rig
  scale: number
  moves: string
  starts: Int32Array
}

export type Cue = readonly [at: number, kind: string, name: string, extra?: string]

export interface Clip {
  name: string
  duration: number
  frames: number
  isAdditive: boolean
  speed: number
  cues: readonly Cue[]
  sync: readonly (readonly [name: string, at: number, long: number])[]
  parts: Part[]
}

export interface Motion {
  rigs: Rig[]
  clips: ReadonlyMap<string, Clip>
  values: Int16Array
}

export type Pose = Float32Array

interface Packed {
  rigs: Rig[]
  clips: { name: string; duration: number; frames: number; additive?: boolean; events?: Cue[]; sync?: [string, number, number][]; speed?: number; parts: { rig: number; at: number; scale: number; moves: string }[] }[]
}

export function readMotion(buffer: ArrayBuffer): Motion {
  const head = new DataView(buffer, 0, 8)
  if (head.getUint32(0, true) !== MAGIC) throw new Error('not a motion pack')
  const size = head.getUint32(4, true)
  const { rigs, clips } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, size))) as Packed
  const values = new Int16Array(buffer, 8 + size)
  const read = clips.map(({ name, duration, frames, additive, events = [], sync = [], speed = 0, parts }): Clip => ({
    name, duration, frames, isAdditive: !!additive, speed, cues: events, sync,
    parts: parts.map(({ rig, at, scale, moves }) => {
      const starts = new Int32Array(moves.length * 2)
      let next = at
      for (let bone = 0; bone < moves.length; bone++) {
        const kind = moves.charCodeAt(bone) - 48
        starts[bone * 2] = next
        next += (kind & 1 ? frames : 1) * 3
        starts[bone * 2 + 1] = next
        next += (kind & 2 ? frames : 1) * 4
      }
      return { rig: rigs[rig]!, scale, moves, starts }
    }),
  }))
  return { rigs, clips: new Map(read.map((clip) => [clip.name, clip])), values }
}

export const newPose = (rig: Rig): Pose => {
  const pose = new Float32Array(rig.bones.length * STRIDE)
  rig.rest.forEach((values, bone) => pose.set(values, bone * STRIDE))
  return pose
}

function settle(out: Pose, at: number, x: number, y: number, z: number, w: number) {
  const size = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1)
  out[at] = x * size
  out[at + 1] = y * size
  out[at + 2] = z * size
  out[at + 3] = w * size
}

export function sample({ values }: Motion, clip: Clip, time: number, out: Pose, which = 0) {
  const { scale, moves, starts } = clip.parts[which]!
  const last = clip.frames - 1
  const frame = clip.duration > 0 ? Math.max(0, Math.min(last, (time / clip.duration) * last)) : 0
  const here = Math.min(last, Math.floor(frame))
  const share = frame - here
  const step = here < last ? 1 : 0
  for (let bone = 0; bone < moves.length; bone++) {
    const kind = moves.charCodeAt(bone) - 48
    const to = bone * STRIDE
    let a = starts[bone * 2]!
    let b = a
    if (kind & 1) {
      a += here * 3
      b = a + step * 3
    }
    for (let axis = 0; axis < 3; axis++) out[to + axis] = (values[a + axis]! * (1 - share) + values[b + axis]! * share) * scale
    a = starts[bone * 2 + 1]!
    b = a
    if (kind & 2) {
      a += here * 4
      b = a + step * 4
    }
    const [x, y, z, w] = [values[a]! * TURN, values[a + 1]! * TURN, values[a + 2]! * TURN, values[a + 3]! * TURN]
    const [i, j, k, l] = [values[b]! * TURN, values[b + 1]! * TURN, values[b + 2]! * TURN, values[b + 3]! * TURN]
    const way = x * i + y * j + z * k + w * l < 0 ? -share : share
    settle(out, to + 3, x * (1 - share) + i * way, y * (1 - share) + j * way, z * (1 - share) + k * way, w * (1 - share) + l * way)
  }
  return out
}

export function blend(from: Pose, to: Pose, share: number, out: Pose, weights?: ArrayLike<number>) {
  for (let bone = 0, at = 0; at < out.length; bone++, at += STRIDE) {
    const part = weights ? share * weights[bone]! : share
    for (let axis = 0; axis < 3; axis++) out[at + axis] = from[at + axis]! * (1 - part) + to[at + axis]! * part
    const [x, y, z, w] = [from[at + 3]!, from[at + 4]!, from[at + 5]!, from[at + 6]!]
    const [i, j, k, l] = [to[at + 3]!, to[at + 4]!, to[at + 5]!, to[at + 6]!]
    const way = x * i + y * j + z * k + w * l < 0 ? -part : part
    settle(out, at + 3, x * (1 - part) + i * way, y * (1 - part) + j * way, z * (1 - part) + k * way, w * (1 - part) + l * way)
  }
  return out
}

export function add(base: Pose, extra: Pose, share: number, out: Pose, weights?: ArrayLike<number>) {
  for (let bone = 0, at = 0; at < out.length; bone++, at += STRIDE) {
    const part = weights ? share * weights[bone]! : share
    for (let axis = 0; axis < 3; axis++) out[at + axis] = base[at + axis]! + extra[at + axis]! * part
    const [x, y, z, w] = [base[at + 3]!, base[at + 4]!, base[at + 5]!, base[at + 6]!]
    const way = extra[at + 6]! < 0 ? -part : part
    const [i, j, k, l] = [extra[at + 3]! * way, extra[at + 4]! * way, extra[at + 5]! * way, 1 - part + extra[at + 6]! * way]
    settle(out, at + 3, w * i + x * l + y * k - z * j, w * j - x * k + y * l + z * i, w * k + x * j - y * i + z * l, w * l - x * i - y * j - z * k)
  }
  return out
}

export function attach(out: Pose, to: number, parent: Pose, at: number, own: Pose, from: number) {
  const [x, y, z, w] = [parent[at + 3]!, parent[at + 4]!, parent[at + 5]!, parent[at + 6]!]
  const [px, py, pz] = [own[from]!, own[from + 1]!, own[from + 2]!]
  const [i, j, k, l] = [own[from + 3]!, own[from + 4]!, own[from + 5]!, own[from + 6]!]
  const [tx, ty, tz] = [2 * (y * pz - z * py), 2 * (z * px - x * pz), 2 * (x * py - y * px)]
  out[to] = parent[at]! + px + w * tx + y * tz - z * ty
  out[to + 1] = parent[at + 1]! + py + w * ty + z * tx - x * tz
  out[to + 2] = parent[at + 2]! + pz + w * tz + x * ty - y * tx
  out[to + 3] = w * i + x * l + y * k - z * j
  out[to + 4] = w * j - x * k + y * l + z * i
  out[to + 5] = w * k + x * j - y * i + z * l
  out[to + 6] = w * l - x * i - y * j - z * k
}

export function toWorld({ parents }: Pick<Rig, 'parents'>, local: Pose, out: Pose, first = 0, root = -1) {
  for (let bone = 0; bone < parents.length; bone++) {
    const parent = parents[bone]!
    const [from, to] = [bone * STRIDE, (first + bone) * STRIDE]
    if (parent < 0 && root < 0) for (let value = 0; value < STRIDE; value++) out[to + value] = local[from + value]!
    else attach(out, to, out, (parent < 0 ? root : first + parent) * STRIDE, local, from)
  }
  return out
}
