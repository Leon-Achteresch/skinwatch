import * as THREE from 'three'
import { handIK, type ViewmodelPose } from './firstperson'
import { worlds, type BonePose } from './skeleton'

export const PASSAGE: Record<string, number> = { tir: 0.05, coup: 0.1, 'coup-lourd': 0.1, inspect: 0.2, secret: 0.2, recharge: 0.18, silencieux: 0.18, gants: 0.16, sortie: 0, repos: 0.22 }

export type Sens = Map<string, number[]>

function tourner(a: ArrayLike<number>, b: ArrayLike<number>, w: number, os: string, sens?: Sens): [number, number, number, number] {
  const avant = sens?.get(os) ?? a, s = (avant[0] * b[0] + avant[1] * b[1] + avant[2] * b[2] + avant[3] * b[3] < 0) ? -1 : 1
  const v = [b[0] * s, b[1] * s, b[2] * s, b[3] * s]
  sens?.set(os, v)
  const cos = Math.min(1, Math.max(-1, a[0] * v[0] + a[1] * v[1] + a[2] * v[2] + a[3] * v[3])), angle = Math.acos(cos), sin = Math.sin(angle)
  const ka = sin < 1e-4 ? 1 - w : Math.sin((1 - w) * angle) / sin, kb = sin < 1e-4 ? w : Math.sin(w * angle) / sin
  const q = [0, 1, 2, 3].map((i) => a[i] * ka + v[i] * kb), n = Math.hypot(...q) || 1
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

export function melangerPose(a: BonePose, b: BonePose, w: number, sens?: Sens, nom = ''): BonePose {
  const memeOrdre = a.bones === b.bones || (a.bones.length === b.bones.length && a.bones.every((n, i) => n === b.bones[i]))
  const rang = memeOrdre ? null : new Map(a.bones.map((n, i) => [n, i]))
  return {
    ...b,
    pose: b.pose.map(([t, r, s], i) => {
      const p = a.pose[rang ? rang.get(b.bones[i]) ?? -1 : i]
      if (!p) return [t, r, s]
      return [[0, 1, 2].map((k) => p[0][k] * (1 - w) + t[k] * w), tourner(p[1], r, w, nom + b.bones[i], sens), s] as [number[], number[], number]
    }),
  }
}

export function decaler(a: BonePose, b0: BonePose, b: BonePose): BonePose {
  if (a.bones.length !== b.bones.length) return a
  const q = new THREE.Quaternion(), d = new THREE.Quaternion()
  return { ...b, pose: b.pose.map(([t, r, s], i) => [
    t.map((x, k) => x + a.pose[i][0][k] - b0.pose[i][0][k]),
    q.fromArray(r).multiply(d.fromArray(b0.pose[i][1]).invert()).multiply(new THREE.Quaternion().fromArray(a.pose[i][1])).toArray(),
    s,
  ] as [number[], number[], number]) }
}

const m1 = new THREE.Matrix4(), echelle = new THREE.Vector3()
const enPose = (m: THREE.Matrix4): [THREE.Vector3, THREE.Quaternion] => { const t = new THREE.Vector3(), r = new THREE.Quaternion(); m.decompose(t, r, echelle); return [t, r] }

export function melangerCouteau(a: BonePose, b: BonePose, w: number, sens?: Sens): BonePose {
  const out = melangerPose(a, b, w, sens), wpn = b.bones.indexOf('wpn'), main = b.bones.indexOf('hand_R')
  if (wpn < 0 || main < 0 || !a.bones.includes('wpn') || !a.bones.includes('hand_R')) return out
  const tenue = (p: BonePose) => { const W = worlds(p); return enPose(m1.copy(W[p.bones.indexOf('hand_R')]).invert().multiply(W[p.bones.indexOf('wpn')])) }
  const [ta, ra] = tenue(a), [tb, rb] = tenue(b), W = worlds(out), parent = b.parents[wpn]
  const m = new THREE.Matrix4().compose(ta.lerp(tb, w), new THREE.Quaternion(...tourner(ra.toArray(), rb.toArray(), w, 'tenue', sens)), new THREE.Vector3(1, 1, 1)).premultiply(W[main])
  if (parent >= 0) m.premultiply(m1.copy(W[parent]).invert())
  const [t, r] = enPose(m)
  out.pose[wpn] = [t.toArray(), r.toArray(), b.pose[wpn][2]]
  return out
}

export class Enchainement {
  private depart: ViewmodelPose | null = null
  private debut = 0
  private duree = 0
  private readonly sens: Sens = new Map()
  private elan = false
  private premiere: ViewmodelPose | null = null
  private montree: ViewmodelPose | null = null

  commencer(t: number, secondes: number, elan = false): void {
    this.elan = elan
    this.premiere = null
    this.sens.clear()
    this.depart = secondes > 0 ? this.montree : null
    this.debut = t
    this.duree = secondes * 1000
  }

  get actif(): boolean {
    return !!this.depart
  }

  poser(pose: ViewmodelPose, t: number, couteau = false): ViewmodelPose {
    const vers = couteau ? handIK(pose) : pose, fini = (p: ViewmodelPose): ViewmodelPose => (couteau ? p : handIK(p))
    const x = this.depart ? Math.min(1, Math.max(0, (t - this.debut) / this.duree)) : 1
    if (x >= 1) { this.depart = null; return fini((this.montree = vers)) }
    const w = x * x * (3 - 2 * x)
    let d = this.depart!
    const memeSquelette = vers.weapon && d.weapon && vers.weapon.skeleton === d.weapon.skeleton
    if (this.elan) {
      const p = (this.premiere ??= vers)
      d = { ...d, viewmodel: decaler(d.viewmodel, p.viewmodel, vers.viewmodel), ...(memeSquelette && { weapon: { ...decaler(d.weapon!, p.weapon!, vers.weapon!), skeleton: d.weapon!.skeleton } }) }
    }
    return fini((this.montree = {
      clip: vers.clip,
      viewmodel: (couteau ? melangerCouteau : melangerPose)(d.viewmodel, vers.viewmodel, w, this.sens),
      ...(vers.weapon && { weapon: memeSquelette ? { ...melangerPose(d.weapon!, vers.weapon, w, this.sens, 'arme '), skeleton: vers.weapon.skeleton } : vers.weapon }),
    }))
  }

  oublier(): void {
    this.depart = this.montree = null
  }
}
