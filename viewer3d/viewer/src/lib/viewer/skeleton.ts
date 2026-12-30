import * as THREE from 'three'

export interface BonePose { bones: string[]; parents: number[]; pose: [number[], number[], number][] }
export interface ArmsSkeleton { bones: string[]; parents: number[]; pos: number[][]; rot: number[][]; twists?: TwistConstraint[] }
export interface TwistConstraint { bone: string; target: string; weight: number; targetAxis: number; axis: number; offset?: number[] }

const K = 0.0254
const CM = new THREE.Matrix4().set(0, K, 0, 0, 0, 0, K, 0, K, 0, 0, 0, 0, 0, 0, 1)
export const CM_INV = CM.clone().invert()
export const toGltf = (m: THREE.Matrix4) => CM.clone().multiply(m).multiply(CM_INV)

export const local = (t: number[], q: number[]) => new THREE.Matrix4().compose(new THREE.Vector3(...t), new THREE.Quaternion(...q), new THREE.Vector3(1, 1, 1))

export function worlds(pose: BonePose): THREE.Matrix4[] {
  const out: THREE.Matrix4[] = []
  pose.pose.forEach(([t, q], i) => {
    const m = local(t, q)
    out.push(pose.parents[i]! < 0 ? m : out[pose.parents[i]!]!.clone().multiply(m))
  })
  return out
}

export function anchorTorsoToArms(g: THREE.BufferGeometry, skeleton: ArmsSkeleton): void {
  const idx = g.getAttribute('skinIndex'), wt = g.getAttribute('skinWeight'), position = g.getAttribute('position')
  const upper = [skeleton.bones.indexOf('arm_upper_L'), skeleton.bones.indexOf('arm_upper_R')]
  if (!idx || !wt || upper.some((i) => i < 0)) return
  const side = skeleton.bones.map((_, i) => {
    for (let b = i; b >= 0; b = skeleton.parents[b]!) {
      const s = upper.indexOf(b)
      if (s >= 0) return s
    }
    return -1
  })
  if (!side.includes(-1)) return
  const bind: THREE.Matrix4[] = []
  skeleton.bones.forEach((_, i) => {
    const m = local(skeleton.pos[i]!, skeleton.rot[i]!)
    bind.push(skeleton.parents[i]! < 0 ? m : bind[skeleton.parents[i]!]!.clone().multiply(m))
  })
  const shoulders = upper.map((i) => new THREE.Vector3().setFromMatrixPosition(toGltf(bind[i]!)))
  const p = new THREE.Vector3()
  for (let v = 0; v < idx.count; v++) {
    const arm = [0, 0]
    for (let k = 0; k < 4; k++) {
      const s = side[idx.getComponent(v, k)]!
      if (s >= 0) arm[s]! += wt.getComponent(v, k)
    }
    let s = arm[0] === arm[1] ? -1 : arm[0]! > arm[1]! ? 0 : 1
    for (let k = 0; k < 4; k++) {
      if (wt.getComponent(v, k) === 0 || side[idx.getComponent(v, k)]! >= 0) continue
      if (s < 0) {
        p.fromBufferAttribute(position, v)
        s = p.distanceToSquared(shoulders[0]!) <= p.distanceToSquared(shoulders[1]!) ? 0 : 1
      }
      idx.setComponent(v, k, upper[s]!)
    }
  }
  idx.needsUpdate = true
}

export function adoptAncestors(part: ArmsSkeleton, full: ArmsSkeleton): ArmsSkeleton {
  const out: ArmsSkeleton = { ...part, bones: [...part.bones], parents: [...part.parents], pos: part.pos.map((p) => [...p]), rot: part.rot.map((r) => [...r]) }
  const fullIndex = new Map(full.bones.map((n, i) => [n, i]))
  const fullWorld: THREE.Matrix4[] = []
  full.bones.forEach((_, i) => {
    const m = local(full.pos[i]!, full.rot[i]!)
    fullWorld.push(full.parents[i]! < 0 ? m : fullWorld[full.parents[i]!]!.clone().multiply(m))
  })
  const partWorld: THREE.Matrix4[] = []
  part.bones.forEach((_, i) => {
    const m = local(part.pos[i]!, part.rot[i]!)
    partWorld.push(part.parents[i]! < 0 ? m : partWorld[part.parents[i]!]!.clone().multiply(m))
  })
  const adopt = (fi: number): number => {
    const name = full.bones[fi]!
    const have = out.bones.indexOf(name)
    if (have >= 0) return have
    const parent = full.parents[fi]! < 0 ? -1 : adopt(full.parents[fi]!)
    out.bones.push(name)
    out.parents.push(parent)
    out.pos.push([...full.pos[fi]!])
    out.rot.push([...full.rot[fi]!])
    return out.bones.length - 1
  }
  part.bones.forEach((name, i) => {
    const fi = fullIndex.get(name)
    if (part.parents[i]! >= 0 || fi === undefined || full.parents[fi]! < 0) return
    const parentFull = full.parents[fi]!
    out.parents[i] = adopt(parentFull)
    const t = new THREE.Vector3(), q = new THREE.Quaternion()
    fullWorld[parentFull]!.clone().invert().multiply(partWorld[i]!).decompose(t, q, new THREE.Vector3())
    out.pos[i] = t.toArray()
    out.rot[i] = q.toArray()
  })
  return out
}
