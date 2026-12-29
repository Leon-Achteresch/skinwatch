import * as THREE from 'three'
import { dataPath } from '@/lib/asset-layout'
import { fitAffine } from '@/lib/viewer/geometry'
import { suivreLeCorps } from './prolongement'

export interface BonePose { bones: string[]; parents: number[]; pose: [number[], number[], number][] }
export interface ViewmodelPose { clip: string; viewmodel: BonePose; weapon?: BonePose & { skeleton: string } }
export interface ArmsSkeleton { bones: string[]; parents: number[]; pos: number[][]; rot: number[][]; twists?: TwistConstraint[] }
export interface TwistConstraint { bone: string; target: string; weight: number; targetAxis: number; axis: number; offset?: number[] }

const K = 0.0254
const CM = new THREE.Matrix4().set(0, K, 0, 0, 0, 0, K, 0, K, 0, 0, 0, 0, 0, 0, 1)
const CM_INV = CM.clone().invert()
const toGltf = (m: THREE.Matrix4) => CM.clone().multiply(m).multiply(CM_INV)

const local = (t: number[], q: number[]) => new THREE.Matrix4().compose(new THREE.Vector3(...t), new THREE.Quaternion(...q), new THREE.Vector3(1, 1, 1))

export function worlds(pose: BonePose): THREE.Matrix4[] {
  const out: THREE.Matrix4[] = []
  pose.pose.forEach(([t, q], i) => {
    const m = local(t, q)
    out.push(pose.parents[i] < 0 ? m : out[pose.parents[i]].clone().multiply(m))
  })
  return out
}

export function anchorTorsoToArms(g: THREE.BufferGeometry, skeleton: ArmsSkeleton): void {
  const idx = g.getAttribute('skinIndex'), wt = g.getAttribute('skinWeight'), position = g.getAttribute('position')
  const upper = [skeleton.bones.indexOf('arm_upper_L'), skeleton.bones.indexOf('arm_upper_R')]
  if (!idx || !wt || upper.some((i) => i < 0)) return
  const side = skeleton.bones.map((_, i) => {
    for (let b = i; b >= 0; b = skeleton.parents[b]) {
      const s = upper.indexOf(b)
      if (s >= 0) return s
    }
    return -1
  })
  if (!side.includes(-1)) return
  const bind: THREE.Matrix4[] = []
  skeleton.bones.forEach((_, i) => {
    const m = local(skeleton.pos[i], skeleton.rot[i])
    bind.push(skeleton.parents[i] < 0 ? m : bind[skeleton.parents[i]].clone().multiply(m))
  })
  const shoulders = upper.map((i) => new THREE.Vector3().setFromMatrixPosition(toGltf(bind[i])))
  const p = new THREE.Vector3()
  for (let v = 0; v < idx.count; v++) {
    const arm = [0, 0]
    for (let k = 0; k < 4; k++) {
      const s = side[idx.getComponent(v, k)]
      if (s >= 0) arm[s] += wt.getComponent(v, k)
    }
    let s = arm[0] === arm[1] ? -1 : arm[0] > arm[1] ? 0 : 1
    for (let k = 0; k < 4; k++) {
      if (wt.getComponent(v, k) === 0 || side[idx.getComponent(v, k)] >= 0) continue
      if (s < 0) {
        p.fromBufferAttribute(position, v)
        s = p.distanceToSquared(shoulders[0]) <= p.distanceToSquared(shoulders[1]) ? 0 : 1
      }
      idx.setComponent(v, k, upper[s])
    }
  }
  idx.needsUpdate = true
}

export function adoptAncestors(part: ArmsSkeleton, full: ArmsSkeleton): ArmsSkeleton {
  const out: ArmsSkeleton = { ...part, bones: [...part.bones], parents: [...part.parents], pos: part.pos.map((p) => [...p]), rot: part.rot.map((r) => [...r]) }
  const fullIndex = new Map(full.bones.map((n, i) => [n, i]))
  const fullWorld: THREE.Matrix4[] = []
  full.bones.forEach((_, i) => {
    const m = local(full.pos[i], full.rot[i])
    fullWorld.push(full.parents[i] < 0 ? m : fullWorld[full.parents[i]].clone().multiply(m))
  })
  const partWorld: THREE.Matrix4[] = []
  part.bones.forEach((_, i) => {
    const m = local(part.pos[i], part.rot[i])
    partWorld.push(part.parents[i] < 0 ? m : partWorld[part.parents[i]].clone().multiply(m))
  })
  const adopt = (fi: number): number => {
    const name = full.bones[fi]
    const have = out.bones.indexOf(name)
    if (have >= 0) return have
    const parent = full.parents[fi] < 0 ? -1 : adopt(full.parents[fi])
    out.bones.push(name)
    out.parents.push(parent)
    out.pos.push([...full.pos[fi]])
    out.rot.push([...full.rot[fi]])
    return out.bones.length - 1
  }
  part.bones.forEach((name, i) => {
    const fi = fullIndex.get(name)
    if (part.parents[i] >= 0 || fi === undefined || full.parents[fi] < 0) return
    const parentFull = full.parents[fi]
    out.parents[i] = adopt(parentFull)
    const t = new THREE.Vector3(), q = new THREE.Quaternion()
    fullWorld[parentFull].clone().invert().multiply(partWorld[i]).decompose(t, q, new THREE.Vector3())
    out.pos[i] = t.toArray()
    out.rot[i] = q.toArray()
  })
  return out
}

const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]

function twistAngle(q: THREE.Quaternion, axis: THREE.Vector3): number {
  const p = axis.x * q.x + axis.y * q.y + axis.z * q.z
  return 2 * Math.atan2(p, q.w)
}

export function skinMatrices(arms: ArmsSkeleton, vm: ViewmodelPose): THREE.Matrix4[] {
  const bind: THREE.Matrix4[] = []
  const bindOf = (i: number): THREE.Matrix4 => {
    if (!bind[i]) {
      const m = local(arms.pos[i], arms.rot[i])
      bind[i] = arms.parents[i] < 0 ? m : bindOf(arms.parents[i]).clone().multiply(m)
    }
    return bind[i]
  }
  arms.bones.forEach((_, i) => bindOf(i))
  const vmWorld = worlds(vm.viewmodel)
  const index = new Map(arms.bones.map((name, i) => [name, i]))
  const twist = new Map((arms.twists ?? []).map((c) => [c.bone, c]))
  const posed: (THREE.Matrix4 | undefined)[] = []
  const deform = (i: number) => pose(i).clone().multiply(bind[i].clone().invert())

  const pose = (i: number): THREE.Matrix4 => {
    const known = posed[i]
    if (known) return known
    const name = arms.bones[i]
    const j = vm.viewmodel.bones.indexOf(name)
    const parent = arms.parents[i]
    let m: THREE.Matrix4
    if (j >= 0) m = vmWorld[j].clone()
    else m = parent < 0 ? bind[i].clone() : deform(parent).multiply(bind[i])
    const c = j < 0 ? twist.get(name) : undefined
    const t = c && index.get(c.target)
    if (c && t !== undefined) {
      const tp = arms.parents[t]
      const offset = c.offset && new THREE.Quaternion(...c.offset).normalize()
      let roll: number
      if (offset && tp >= 0) {
        const local = (m4: THREE.Matrix4) => new THREE.Quaternion().setFromRotationMatrix(m4)
        const posedLocal = local(pose(tp).clone().invert().multiply(pose(t)))
        const bindLocal = local(bind[tp].clone().invert().multiply(bind[t]))
        const rest = offset.clone().invert()
        roll = twistAngle(rest.clone().multiply(posedLocal), AXES[c.targetAxis]) - twistAngle(rest.multiply(bindLocal), AXES[c.targetAxis])
        roll = Math.atan2(Math.sin(roll), Math.cos(roll))
      } else {
        const relative = tp < 0 ? deform(t) : deform(tp).invert().multiply(deform(t))
        const delta = bind[t].clone().invert().multiply(relative).multiply(bind[t])
        roll = twistAngle(new THREE.Quaternion().setFromRotationMatrix(delta), AXES[c.targetAxis])
      }
      m.multiply(new THREE.Matrix4().makeRotationAxis(AXES[c.axis], roll * c.weight))
    }
    const side = j < 0 ? /^scapula_([LR])$/.exec(name)?.[1] : undefined
    const aim = side !== undefined ? index.get(`scap_${side}_AIMAT`) : undefined
    if (aim !== undefined) {
      const at = (mat: THREE.Matrix4) => new THREE.Vector3().setFromMatrixPosition(mat)
      const from = at(bind[aim]).sub(at(bind[i])).transformDirection(m.clone().multiply(bind[i].clone().invert()))
      const to = at(pose(aim)).sub(at(m)).normalize()
      const turn = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(from, to))
      const position = at(m)
      m = turn.multiply(m.setPosition(0, 0, 0)).setPosition(position)
    }
    posed[i] = m
    return m
  }

  return arms.bones.map((_, i) => toGltf(pose(i).clone().multiply(bind[i].clone().invert())))
}

export type WeaponBind = [number[], number[]]

export function weaponMatrix(vm: ViewmodelPose, bind?: WeaponBind): THREE.Matrix4 {
  const posed = worlds(vm.viewmodel)
  const m = posed[vm.viewmodel.bones.indexOf('wpn')].clone()
  if (vm.weapon) {
    const w = worlds(vm.weapon)
    const i = vm.weapon.bones.indexOf('weapon_offset')
    m.multiply(w[i >= 0 ? i : 0])
  }
  if (bind) m.multiply(local(bind[0], bind[1]).invert())
  return toGltf(m)
}

export class SkinnedGeometry {
  private readonly pos: Float32Array
  private readonly nor: Float32Array | null
  private readonly tan: Float32Array | null
  private readonly joints: Uint16Array
  private readonly weights: Float32Array

  constructor(readonly geometry: THREE.BufferGeometry) {
    const g = geometry
    const copy = (name: string, size: number) => {
      const a = g.getAttribute(name)
      if (!a) return null
      const out = new Float32Array(a.count * size)
      for (let v = 0; v < a.count; v++) for (let k = 0; k < size; k++) out[v * size + k] = a.getComponent(v, k)
      return out
    }
    this.pos = copy('position', 3)!
    this.nor = copy('normal', 3)
    this.tan = copy('tangent', 4)
    const idx = g.getAttribute('skinIndex'), wt = g.getAttribute('skinWeight')
    const n = this.pos.length / 3
    this.joints = new Uint16Array(n * 4)
    this.weights = new Float32Array(n * 4)
    if (idx && wt) for (let v = 0; v < n; v++) for (let k = 0; k < 4; k++) {
      this.joints[v * 4 + k] = idx.getComponent(v, k)
      this.weights[v * 4 + k] = wt.getComponent(v, k)
    }
  }

  fitAround(near: THREE.Vector3): THREE.Matrix4 {
    const posed = this.geometry.getAttribute('position')
    const raw = (i: number, v: THREE.Vector3) => { v.fromArray(this.pos, i * 3) }
    if (!this.fitPicks || !this.fitPicks.near.equals(near)) {
      const picks: number[] = []
      fitAffine(this.pos.length / 3, near, raw, (i) => { picks.push(i) })
      this.fitPicks = { near: near.clone(), picks }
    }
    return fitAffine(this.pos.length / 3, near, raw, (i, v) => { v.fromBufferAttribute(posed, i) }, this.fitPicks.picks)
  }
  private fitPicks?: { near: THREE.Vector3; picks: number[] }

  pose(skin: THREE.Matrix4[]): void {
    const g = this.geometry
    const pos = g.getAttribute('position') as THREE.BufferAttribute
    const nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined
    const tan = g.getAttribute('tangent') as THREE.BufferAttribute | undefined
    const e = new Float32Array(16)
    const P = pos.array as Float32Array, N = nor?.array as Float32Array | undefined, T = tan?.array as Float32Array | undefined
    const tanSize = tan?.itemSize ?? 4
    for (let v = 0, n = this.pos.length / 3; v < n; v++) {
      e.fill(0)
      let total = 0
      for (let k = 0; k < 4; k++) {
        const w = this.weights[v * 4 + k]
        if (w <= 0) continue
        const s = skin[this.joints[v * 4 + k]].elements
        for (let r = 0; r < 16; r++) e[r] += s[r] * w
        total += w
      }
      const x = this.pos[v * 3], y = this.pos[v * 3 + 1], z = this.pos[v * 3 + 2]
      if (total <= 0) { P[v * 3] = x; P[v * 3 + 1] = y; P[v * 3 + 2] = z; continue }
      P[v * 3] = e[0] * x + e[4] * y + e[8] * z + e[12]
      P[v * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]
      P[v * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
      const dir = (src: Float32Array, srcSize: number, dst: Float32Array, dstSize: number) => {
        const a = src[v * srcSize], b = src[v * srcSize + 1], c = src[v * srcSize + 2]
        let X = e[0] * a + e[4] * b + e[8] * c, Y = e[1] * a + e[5] * b + e[9] * c, Z = e[2] * a + e[6] * b + e[10] * c
        const l = Math.hypot(X, Y, Z) || 1
        X /= l; Y /= l; Z /= l
        dst[v * dstSize] = X; dst[v * dstSize + 1] = Y; dst[v * dstSize + 2] = Z
      }
      if (N && this.nor) dir(this.nor, 3, N, 3)
      if (T && this.tan) dir(this.tan, 4, T, tanSize)
    }
    suivreLeCorps(g)
    pos.needsUpdate = true
    if (nor) nor.needsUpdate = true
    if (tan) tan.needsUpdate = true
    g.computeBoundingSphere()
  }
}

export interface InspectTracks { bones: string[]; parents: number[]; tracks: [number[], number[]][] }
export interface InspectClip { clip: string; duration: number; frames: number;  additive?: boolean;  de?: number; a?: number; viewmodel: InspectTracks; weapon?: InspectTracks & { skeleton: string } }

function sampleTracks(t: InspectTracks, frame: number, frames: number): BonePose {
  const f0 = Math.min(frames - 1, Math.floor(frame)), f1 = Math.min(frames - 1, f0 + 1), a = frame - f0
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion()
  return {
    bones: t.bones,
    parents: t.parents,
    pose: t.tracks.map(([tr, rot]) => {
      const pos = tr.length === 3 ? tr : [0, 1, 2].map((k) => tr[f0 * 3 + k] * (1 - a) + tr[f1 * 3 + k] * a)
      let q = rot
      if (rot.length !== 4) {
        qa.fromArray(rot, f0 * 4)
        qb.fromArray(rot, f1 * 4)
        q = qa.slerp(qb, a).toArray() as number[]
      }
      return [pos, q, 1] as [number[], number[], number]
    }),
  }
}

export function addPose(base: BonePose, layer: BonePose): BonePose {
  const index = new Map(layer.bones.map((name, i) => [name, i]))
  const q = new THREE.Quaternion(), d = new THREE.Quaternion()
  return {
    ...base,
    pose: base.pose.map(([t, r, s], i) => {
      const j = index.get(base.bones[i])
      if (j === undefined) return [t, r, s]
      const [lt, lr] = layer.pose[j]
      q.set(r[0], r[1], r[2], r[3]).multiply(d.set(lr[0], lr[1], lr[2], lr[3]))
      return [[t[0] + lt[0], t[1] + lt[1], t[2] + lt[2]], q.toArray(), s]
    }),
  }
}

export function samplePose(clip: InspectClip, time: number): ViewmodelPose {
  const frame = Math.max(0, Math.min(1, time / clip.duration)) * (clip.frames - 1)
  const out: ViewmodelPose = { clip: clip.clip, viewmodel: sampleTracks(clip.viewmodel, frame, clip.frames) }
  if (clip.weapon) out.weapon = { ...sampleTracks(clip.weapon, frame, clip.frames), skeleton: clip.weapon.skeleton }
  return out
}

export function handIK(pose: ViewmodelPose): ViewmodelPose {
  const vm = pose.viewmodel
  const out: BonePose = { ...vm, pose: vm.pose.map(([t, r, s]) => [t, [...r], s]) }
  for (const side of ['R', 'L']) {
    const c = vm.bones.indexOf(`hand_${side}`), goal = vm.bones.indexOf(`wpnHand_${side}`)
    if (c < 0 || goal < 0) continue
    const b = out.parents[c], a = out.parents[b]
    if (b < 0 || a < 0) continue
    const W = worlds(out)
    const pos = (i: number) => new THREE.Vector3().setFromMatrixPosition(W[i])
    const rot = (i: number) => new THREE.Quaternion().setFromRotationMatrix(W[i])
    const pa = pos(a), pb = pos(b), pc = pos(c), pt = pos(goal)
    const lab = pa.distanceTo(pb), lbc = pb.distanceTo(pc)
    const lat = THREE.MathUtils.clamp(pa.distanceTo(pt), Math.abs(lab - lbc) + 1e-4, lab + lbc - 1e-4)
    const angle = (u: THREE.Vector3, v: THREE.Vector3) => Math.acos(THREE.MathUtils.clamp(u.clone().normalize().dot(v.clone().normalize()), -1, 1))
    const ac = pc.clone().sub(pa), ab = pb.clone().sub(pa), ba = pa.clone().sub(pb), bc = pc.clone().sub(pb)
    const axis = ac.clone().cross(ab)
    if (axis.lengthSq() < 1e-12) axis.set(0, 0, 1).cross(ac)
    axis.normalize()
    const cosA = (lab * lab + lat * lat - lbc * lbc) / (2 * lab * lat), cosB = (lab * lab + lbc * lbc - lat * lat) / (2 * lab * lbc)
    const ra = new THREE.Quaternion().setFromAxisAngle(axis, Math.acos(THREE.MathUtils.clamp(cosA, -1, 1)) - angle(ac, ab))
    const rb = new THREE.Quaternion().setFromAxisAngle(axis, Math.acos(THREE.MathUtils.clamp(cosB, -1, 1)) - angle(ba, bc))
    const qa = rot(a), qb = rot(b), qc = rot(c)
    const qb2 = rb.clone().multiply(qb)
    const pb2 = pa.clone().add(ab.clone().applyQuaternion(ra))
    const qa2 = ra.clone().multiply(qa), qb3 = ra.clone().multiply(qb2)
    const pc2 = pb2.clone().add(bc.clone().applyQuaternion(rb).applyQuaternion(ra))
    const swing = new THREE.Quaternion().setFromUnitVectors(pc2.sub(pa).normalize(), pt.clone().sub(pa).normalize())
    qa2.premultiply(swing); qb3.premultiply(swing)
    const pr = out.parents[a] < 0 ? new THREE.Quaternion() : rot(out.parents[a])
    out.pose[a][1] = pr.invert().multiply(qa2).toArray()
    out.pose[b][1] = qa2.clone().invert().multiply(qb3).toArray()
    out.pose[c][1] = qb3.clone().invert().multiply(qc).toArray()
  }
  return { ...pose, viewmodel: out }
}

export interface RigPart { skeleton: ArmsSkeleton; geometries: SkinnedGeometry[] }

export interface WeaponRig { skeleton: ArmsSkeleton; geometries: SkinnedGeometry[]; world: THREE.Matrix4 | null; model: string }

const ownTrack = (rig: WeaponRig, skeleton: string) => {
  const name = /([^/]+)\.vnmskel$/.exec(skeleton)?.[1]
  return !!name && new RegExp(`_${name === 'galil' ? 'galilar' : name}\\.glb$`).test(dataPath(rig.model))
}

export function poseRig(parts: RigPart[], pose: ViewmodelPose, weapon?: THREE.Object3D | null, bind?: WeaponBind): void {
  for (const part of parts) {
    const skin = skinMatrices(part.skeleton, pose)
    for (const g of part.geometries) g.pose(skin)
  }
  if (!weapon) return
  const rig = weapon.userData.rig as WeaponRig | undefined
  if (rig && pose.weapon && ownTrack(rig, pose.weapon.skeleton)) {
    const wpn = worlds(pose.viewmodel)[pose.viewmodel.bones.indexOf('wpn')]
    const t = new THREE.Vector3(), q = new THREE.Quaternion()
    wpn.decompose(t, q, new THREE.Vector3())
    const held: BonePose = {
      bones: ['__wpn', ...pose.weapon.bones],
      parents: [-1, ...pose.weapon.parents.map((p) => p + 1)],
      pose: [[t.toArray(), q.toArray(), 1], ...pose.weapon.pose],
    }
    const skin = skinMatrices(rig.skeleton, { clip: pose.clip, viewmodel: held })
    for (const g of rig.geometries) g.pose(skin)
    weapon.matrix.identity()
    ;(weapon.userData.onPosed as ((skin: THREE.Matrix4[]) => void) | undefined)?.(skin)
    return
  }
  weapon.matrix.copy(weaponMatrix(pose, bind))
}
