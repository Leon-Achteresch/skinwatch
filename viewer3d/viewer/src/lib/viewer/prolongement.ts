import * as THREE from 'three'

const CORPS = new THREE.Vector3(0.18, -0.25, -0.25)
const HAUTEUR = 1.36, RAYON = 0.03, POINTS = 8

interface Raccord { cote: number; loin: number[]; de: number[] }

export function suivreLeCorps(g: THREE.BufferGeometry): void {
  const P = (g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array
  for (const { cote, loin, de } of (g.userData.raccords ?? []) as Raccord[]) {
    const vers = [CORPS.x * cote, CORPS.y, CORPS.z]
    for (let k = 0; k < 3; k++) {
      let centre = 0
      for (const v of de) centre += P[v * 3 + k]
      const d = vers[k] - centre / de.length
      loin.forEach((v, i) => { P[v * 3 + k] = P[de[i] * 3 + k] + d })
    }
  }
}

export function prolongerBras(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position')
  if (g.index || !pos) return g
  const rang = new Map<string, number>(), point = new Uint32Array(pos.count)
  for (let v = 0; v < pos.count; v++) {
    if (pos.getY(v) < HAUTEUR - 0.2) { point[v] = 0xffffffff; continue }
    const k = `${Math.round(pos.getX(v) * 2e4)},${Math.round(pos.getY(v) * 2e4)},${Math.round(pos.getZ(v) * 2e4)}`
    let i = rang.get(k)
    if (i === undefined) rang.set(k, (i = rang.size))
    point[v] = i
  }
  const aretes = new Map<string, [number, number, number] | null>()
  for (let t = 0; t < pos.count; t += 3) for (let e = 0; e < 3; e++) {
    const a = t + e, b = t + ((e + 1) % 3), c = t + ((e + 2) % 3), i = point[a], j = point[b]
    if (i === j || i === 0xffffffff || j === 0xffffffff) continue
    const k = i < j ? `${i}_${j}` : `${j}_${i}`
    aretes.set(k, aretes.has(k) ? null : [a, b, c])
  }
  const chef = new Map<number, number>()
  const tete = (i: number): number => { let r = i; while (chef.has(r) && chef.get(r) !== r) r = chef.get(r)!; return r }
  const ouvertes = [...aretes.values()].filter((x): x is [number, number, number] => !!x)
  for (const [a, b] of ouvertes) { const i = tete(point[a]), j = tete(point[b]); chef.set(i, i); chef.set(j, i) }
  const bords = new Map<number, [number, number, number][]>()
  for (const x of ouvertes) { const i = tete(point[x[0]]); if (!bords.has(i)) bords.set(i, []); bords.get(i)!.push(x) }

  const p = (v: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(pos, v)
  const ajouts: { bord: [number, number, number][]; cote: number }[] = []
  for (const bord of bords.values()) {
    const centre = bord.reduce((s, x) => s.add(p(x[0])), new THREE.Vector3()).divideScalar(bord.length)
    if (bord.length < POINTS || centre.y < HAUTEUR || Math.max(...bord.map((x) => p(x[0]).distanceTo(centre))) < RAYON) continue
    ajouts.push({ bord, cote: Math.sign(centre.x) })
  }
  if (!ajouts.length) return g

  const sources: number[] = [], raccords: Raccord[] = []
  for (const { bord, cote } of ajouts) {
    const loin: number[] = [], de: number[] = []
    for (const [a, b] of bord) for (const [s, corps] of [[b, 0], [a, 0], [a, 1], [b, 0], [a, 1], [b, 1]]) {
      if (corps) { loin.push(pos.count + sources.length); de.push(s) }
      sources.push(s)
    }
    raccords.push({ cote, loin, de })
  }
  const out = new THREE.BufferGeometry()
  for (const [nom, attr] of Object.entries(g.attributes)) {
    const n = attr.itemSize, tab = (attr as THREE.BufferAttribute).array, C = tab.constructor as Float32ArrayConstructor
    const entrelace = (attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
    const res = new THREE.BufferAttribute(entrelace ? new Float32Array((pos.count + sources.length) * n) : new C((pos.count + sources.length) * n), n, !entrelace && attr.normalized)
    const copier = (de: number, vers: number): void => { for (let k = 0; k < n; k++) res.setComponent(vers, k, attr.getComponent(de, k)) }
    for (let v = 0; v < pos.count; v++) copier(v, v)
    sources.forEach((s, i) => copier(s, pos.count + i))
    out.setAttribute(nom, res)
  }
  out.groups = g.groups.map((x) => ({ ...x }))
  out.userData = { ...g.userData, raccords }
  return out
}
