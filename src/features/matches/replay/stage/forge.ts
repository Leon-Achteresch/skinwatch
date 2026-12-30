import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, Matrix4, Quaternion, ShapeUtils, SphereGeometry, TubeGeometry, Vector2, Vector3 } from 'three'
import type { Point3 } from '../world/rays'

export type Coat = readonly [color: number, rough: number, metal: number, zone?: number]
export type Spot = readonly [x: number, z: number]
export type Ring = readonly [x: number, points: readonly Spot[]]

const CREASE = Math.cos((38 * Math.PI) / 180)
const X = new Vector3(1, 0, 0)
const ONE = new Vector3(1, 1, 1)

class Raw {
  readonly at: number[] = []
  readonly facing: number[] = []

  tri(a: Point3, b: Point3, c: Point3, na: Point3, nb: Point3, nc: Point3) {
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const [gx, gy, gz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    if (gx * gx + gy * gy + gz * gz < 1e-12) return
    if (gx * (na[0] + nb[0] + nc[0]) + gy * (na[1] + nb[1] + nc[1]) + gz * (na[2] + nb[2] + nc[2]) < 0) {
      this.at.push(...a, ...c, ...b)
      this.facing.push(...na, ...nc, ...nb)
    } else {
      this.at.push(...a, ...b, ...c)
      this.facing.push(...na, ...nb, ...nc)
    }
  }

  quad(a: Point3, b: Point3, c: Point3, d: Point3, na: Point3, nb: Point3, nc: Point3, nd: Point3) {
    this.tri(a, b, c, na, nb, nc)
    this.tri(b, d, c, nb, nd, nc)
  }

  flat(a: Point3, b: Point3, c: Point3, hint: Point3) {
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    let [gx, gy, gz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const long = Math.hypot(gx, gy, gz)
    if (long < 1e-6) return
    const sign = gx * hint[0] + gy * hint[1] + gz * hint[2] < 0 ? -1 : 1
    ;[gx, gy, gz] = [(gx * sign) / long, (gy * sign) / long, (gz * sign) / long]
    const normal: Point3 = [gx, gy, gz]
    this.tri(a, b, c, normal, normal, normal)
  }

  soften() {
    const { at, facing } = this
    const corners = at.length / 3
    const weights = new Float32Array(corners * 3)
    const groups = new Map<number, number[]>()
    for (let corner = 0; corner < corners; corner++) {
      const face = corner - (corner % 3)
      const [next, last] = [face + ((corner + 1) % 3), face + ((corner + 2) % 3)]
      const [ux, uy, uz] = [at[next * 3]! - at[corner * 3]!, at[next * 3 + 1]! - at[corner * 3 + 1]!, at[next * 3 + 2]! - at[corner * 3 + 2]!]
      const [vx, vy, vz] = [at[last * 3]! - at[corner * 3]!, at[last * 3 + 1]! - at[corner * 3 + 1]!, at[last * 3 + 2]! - at[corner * 3 + 2]!]
      const [gx, gy, gz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      const area = Math.hypot(gx, gy, gz)
      const angle = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / Math.max(1e-9, Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz)))))
      weights.set([(gx / area) * angle, (gy / area) * angle, (gz / area) * angle], corner * 3)
      const key = (Math.round(at[corner * 3]! * 500) + 60_000) * 14_400_000_000 + (Math.round(at[corner * 3 + 1]! * 500) + 60_000) * 120_000 + Math.round(at[corner * 3 + 2]! * 500) + 60_000
      const group = groups.get(key)
      if (group) group.push(corner)
      else groups.set(key, [corner])
    }
    for (const group of groups.values()) {
      for (const corner of group) {
        const [ox, oy, oz] = [weights[corner * 3]!, weights[corner * 3 + 1]!, weights[corner * 3 + 2]!]
        const own = Math.hypot(ox, oy, oz)
        let [x, y, z] = [0, 0, 0]
        for (const other of group) {
          const [px, py, pz] = [weights[other * 3]!, weights[other * 3 + 1]!, weights[other * 3 + 2]!]
          if (ox * px + oy * py + oz * pz < CREASE * own * Math.hypot(px, py, pz)) continue
          x += px
          y += py
          z += pz
        }
        const long = Math.hypot(x, y, z) || 1
        facing[corner * 3] = x / long
        facing[corner * 3 + 1] = y / long
        facing[corner * 3 + 2] = z / long
      }
    }
    return this
  }

  move(place: Matrix4) {
    const { at, facing } = this
    const [point, way] = [new Vector3(), new Vector3()]
    for (let index = 0; index < at.length; index += 3) {
      point.set(at[index]!, at[index + 1]!, at[index + 2]!).applyMatrix4(place)
      way.set(facing[index]!, facing[index + 1]!, facing[index + 2]!).transformDirection(place)
      at[index] = point.x
      at[index + 1] = point.y
      at[index + 2] = point.z
      facing[index] = way.x
      facing[index + 1] = way.y
      facing[index + 2] = way.z
    }
    return this
  }
}

const wound = (points: readonly Spot[], isLeftward: boolean): Spot[] => {
  const clean = points.filter(([x, z], index) => {
    const [px, pz] = points[(index + points.length - 1) % points.length]!
    return Math.hypot(x - px, z - pz) > 1e-5
  })
  let area = 0
  clean.forEach(([x, z], index) => {
    const [nx, nz] = clean[(index + 1) % clean.length]!
    area += x * nz - nx * z
  })
  return area > 0 === isLeftward ? clean : clean.reverse()
}

interface Loop {
  points: Spot[]
  normals: Spot[]
  from: Spot[]
  to: Spot[]
  inset: Spot[]
}

function loopOf(points: Spot[], edge: number): Loop {
  const count = points.length
  const normals = points.map(([x, z], index): Spot => {
    const [nx, nz] = points[(index + 1) % count]!
    const long = Math.hypot(nx - x, nz - z) || 1
    return [(nz - z) / long, -(nx - x) / long]
  })
  const blend = (one: Spot, two: Spot): Spot => {
    const long = Math.hypot(one[0] + two[0], one[1] + two[1])
    return long < 1e-4 ? two : [(one[0] + two[0]) / long, (one[1] + two[1]) / long]
  }
  const joint = points.map((_, index) => {
    const [before, after] = [normals[(index + count - 1) % count]!, normals[index]!]
    return before[0] * after[0] + before[1] * after[1] > CREASE ? blend(before, after) : null
  })
  return {
    points,
    normals,
    from: normals.map((normal, index) => joint[index] ?? normal),
    to: normals.map((normal, index) => joint[(index + 1) % count] ?? normal),
    inset: points.map(([x, z], index) => {
      const [before, after] = [normals[(index + count - 1) % count]!, normals[index]!]
      const mitre = blend(before, after)
      const reach = edge / Math.max(0.36, mitre[0] * after[0] + mitre[1] * after[1])
      return [x - mitre[0] * reach, z - mitre[1] * reach]
    }),
  }
}

function lathe(raw: Raw, profile: readonly Spot[], segments: number, ends: number) {
  const count = profile.length
  const normals: Spot[] = []
  for (let index = 0; index + 1 < count; index++) {
    const [dx, dr] = [profile[index + 1]![0] - profile[index]![0], profile[index + 1]![1] - profile[index]![1]]
    const long = Math.hypot(dx, dr) || 1
    normals.push([-dr / long, dx / long])
  }
  const blend = (one: Spot, two: Spot | undefined): Spot => {
    if (!two || one[0] * two[0] + one[1] * two[1] <= CREASE) return one
    const long = Math.hypot(one[0] + two[0], one[1] + two[1])
    return [(one[0] + two[0]) / long, (one[1] + two[1]) / long]
  }
  const turns = Array.from({ length: segments + 1 }, (_, step) => [Math.cos((step / segments) * Math.PI * 2), Math.sin((step / segments) * Math.PI * 2)] as const)
  for (let index = 0; index + 1 < count; index++) {
    const [[ax, ar], [bx, br]] = [profile[index]!, profile[index + 1]!]
    if (Math.hypot(bx - ax, br - ar) < 1e-5) continue
    const [na, nb] = [blend(normals[index]!, normals[index - 1]), blend(normals[index]!, normals[index + 1])]
    for (let step = 0; step < segments; step++) {
      const [[c0, s0], [c1, s1]] = [turns[step]!, turns[step + 1]!]
      raw.quad([ax, ar * c0, ar * s0], [ax, ar * c1, ar * s1], [bx, br * c0, br * s0], [bx, br * c1, br * s1], [na[0], na[1] * c0, na[1] * s0], [na[0], na[1] * c1, na[1] * s1], [nb[0], nb[1] * c0, nb[1] * s0], [nb[0], nb[1] * c1, nb[1] * s1])
    }
  }
  const lid = ([x, radius]: Spot, way: Point3) => {
    if (radius < 1e-3) return
    for (let step = 0; step < segments; step++) {
      const [[c0, s0], [c1, s1]] = [turns[step]!, turns[step + 1]!]
      raw.tri([x, 0, 0], [x, radius * c0, radius * s0], [x, radius * c1, radius * s1], way, way, way)
    }
  }
  if (!(ends & 2)) lid(profile[0]!, [-1, 0, 0])
  if (!(ends & 1)) lid(profile[count - 1]!, [1, 0, 0])
}

const along = (from: Point3, to: Point3) => {
  const [a, b] = [new Vector3(...from), new Vector3(...to)]
  const way = b.sub(a)
  const length = way.length()
  return { length, place: new Matrix4().compose(a, new Quaternion().setFromUnitVectors(X, way.normalize()), ONE) }
}

export const arc = (x: number, z: number, radius: number, from: number, to: number, steps = 6, flat = 1): Spot[] =>
  Array.from({ length: steps + 1 }, (_, step) => {
    const angle = ((from + ((to - from) * step) / steps) * Math.PI) / 180
    return [x + Math.cos(angle) * radius, z + Math.sin(angle) * radius * flat]
  })

export const curve = (points: readonly Spot[], per = 4, isClosed = false): Spot[] => {
  const line = new CatmullRomCurve3(points.map(([x, z]) => new Vector3(x, 0, z)), isClosed, 'centripetal')
  const count = (isClosed ? points.length : points.length - 1) * per
  return Array.from({ length: isClosed ? count : count + 1 }, (_, step) => {
    const { x, z } = line.getPoint(step / count)
    return [x, z]
  })
}

export const oval = (wide: number, low: number, high: number, top: number, bottom = top, steps = 3, y = 0): Spot[] => {
  const half = wide / 2
  const [over, under] = [Math.min(top, half, (high - low) / 2), Math.min(bottom, half, (high - low) / 2)]
  return [
    ...arc(y + half - under, low + under, under, -90, 0, steps),
    ...arc(y + half - over, high - over, over, 0, 90, steps),
    ...arc(y - half + over, high - over, over, 90, 180, steps),
    ...arc(y - half + under, low + under, under, 180, 270, steps),
  ]
}

export class Forge {
  private readonly parts: { raw: Raw; coat: Coat }[] = []

  get isEmpty() {
    return this.parts.length === 0
  }

  private keep(raw: Raw, coat: Coat): this {
    if (raw.at.length) this.parts.push({ raw, coat })
    return this
  }

  add(geometry: BufferGeometry, coat: Coat, place?: Matrix4): this {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry
    if (place) plain.applyMatrix4(place)
    const raw = new Raw()
    raw.at.push(...(plain.getAttribute('position').array as Float32Array))
    raw.facing.push(...(plain.getAttribute('normal').array as Float32Array))
    return this.keep(raw, coat)
  }

  side(points: readonly Spot[], width: number, coat: Coat, bevel = 0.1, y = 0, holes: readonly (readonly Spot[])[] = []): this {
    const half = width / 2
    const edge = Math.max(0, Math.min(bevel, half * 0.9))
    const wall = half - edge
    const loops = [wound(points, true), ...holes.map((hole) => wound(hole, false))].map((loop) => loopOf(loop, edge))
    const raw = new Raw()
    for (const { points: outline, from, to, inset } of loops) {
      outline.forEach(([ax, az], index) => {
        const next = (index + 1) % outline.length
        const [bx, bz] = outline[next]!
        const [na, nb]: [Point3, Point3] = [[from[index]![0], 0, from[index]![1]], [to[index]![0], 0, to[index]![1]]]
        raw.quad([ax, y - wall, az], [ax, y + wall, az], [bx, y - wall, bz], [bx, y + wall, bz], na, na, nb, nb)
        if (!edge) return
        const [[qx, qz], [rx, rz]] = [inset[index]!, inset[next]!]
        for (const sign of [-1, 1]) raw.quad([ax, y + wall * sign, az], [qx, y + half * sign, qz], [bx, y + wall * sign, bz], [rx, y + half * sign, rz], na, [0, sign, 0], nb, [0, sign, 0])
      })
    }
    const lids = loops.map(({ inset }) => inset.map(([x, z]) => new Vector2(x, z)))
    const flat = lids.flat()
    for (const [a, b, c] of ShapeUtils.triangulateShape(lids[0]!, lids.slice(1))) {
      for (const sign of [-1, 1]) {
        const corner = (index: number): Point3 => [flat[index]!.x, y + half * sign, flat[index]!.y]
        raw.tri(corner(a!), corner(b!), corner(c!), [0, sign, 0], [0, sign, 0], [0, sign, 0])
      }
    }
    return this.keep(raw, coat)
  }

  block(x: Spot, z: Spot, width: number, coat: Coat, bevel = 0.08, y = 0): this {
    return this.side([[x[0], z[0]], [x[1], z[0]], [x[1], z[1]], [x[0], z[1]]], width, coat, bevel, y)
  }

  band(path: readonly Spot[], thick: number, width: number, coat: Coat, bevel = 0.04, y = 0, isClosed = false): this {
    const count = path.length
    const sides: [Spot[], Spot[]] = [[], []]
    path.forEach(([x, z], index) => {
      const before = path[isClosed ? (index + count - 1) % count : Math.max(0, index - 1)]!
      const after = path[isClosed ? (index + 1) % count : Math.min(count - 1, index + 1)]!
      const turn = (from: Spot, to: Spot): Spot => {
        const long = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1
        return [(to[1] - from[1]) / long, -(to[0] - from[0]) / long]
      }
      const [one, two] = [before === path[index] ? turn(path[index]!, after) : turn(before, path[index]!), after === path[index] ? turn(before, path[index]!) : turn(path[index]!, after)]
      const long = Math.hypot(one[0] + two[0], one[1] + two[1]) || 1
      const mitre: Spot = [(one[0] + two[0]) / long, (one[1] + two[1]) / long]
      const reach = thick / 2 / Math.max(0.5, mitre[0] * two[0] + mitre[1] * two[1])
      sides[0].push([x + mitre[0] * reach, z + mitre[1] * reach])
      sides[1].push([x - mitre[0] * reach, z - mitre[1] * reach])
    })
    return isClosed ? this.side(sides[0], width, coat, bevel, y, [sides[1]]) : this.side([...sides[0], ...sides[1].reverse()], width, coat, bevel, y)
  }

  turn(profile: readonly Spot[], z: number, coat: Coat, y = 0, segments = 20, ends = 0): this {
    const raw = new Raw()
    lathe(raw, profile, segments, ends)
    return this.keep(raw.move(new Matrix4().makeTranslation(0, y, z)), coat)
  }

  rod(from: Point3, to: Point3, radius: number, coat: Coat, end = radius, segments = 14): this {
    const { length, place } = along(from, to)
    const raw = new Raw()
    lathe(raw, [[0, radius], [length, end]], segments, 0)
    return this.keep(raw.move(place), coat)
  }

  capsule(from: Point3, to: Point3, radius: number, coat: Coat, end = radius, segments = 14): this {
    const { length, place } = along(from, to)
    const raw = new Raw()
    lathe(raw, [...arc(0, 0, 1, 180, 90, 5).map(([x, z]): Spot => [x * radius, z * radius]), ...arc(0, 0, 1, 90, 0, 5).map(([x, z]): Spot => [length + x * end, z * end])], segments, 3)
    return this.keep(raw.move(place), coat)
  }

  wire(points: readonly Point3[], radius: number, coat: Coat, detail = 5, sides = 7): this {
    const line = new CatmullRomCurve3(points.map((point) => new Vector3(...point)), false, 'catmullrom', 0.4)
    return this.add(new TubeGeometry(line, points.length * detail, radius, sides), coat)
  }

  ball(at: Point3, size: Point3, coat: Coat, detail = 18): this {
    return this.add(new SphereGeometry(1, detail, Math.round(detail * 0.7)), coat, new Matrix4().compose(new Vector3(...at), new Quaternion(), new Vector3(...size)))
  }

  loft(rings: readonly Ring[], coat: Coat): this {
    const raw = new Raw()
    const middle = ([x, points]: Ring): Point3 => [x, points.reduce((sum, [y]) => sum + y, 0) / points.length, points.reduce((sum, [, z]) => sum + z, 0) / points.length]
    const centres = rings.map(middle)
    const none: Point3 = [0, 0, 0]
    const tri = (a: Point3, b: Point3, c: Point3, hint: Point3) => {
      const before = raw.at.length
      raw.tri(a, b, c, hint, hint, hint)
      if (raw.at.length === before) return
      raw.facing.length = before
      raw.facing.push(...none, ...none, ...none)
    }
    rings.forEach(([x, points], index) => {
      const centre = centres[index]!
      const count = points.length
      const spot = (ring: Ring, at: number): Point3 => [ring[0], ring[1][at % count]![0], ring[1][at % count]![1]]
      if (index === 0 || index === rings.length - 1) {
        const way: Point3 = [index === 0 ? -1 : 1, 0, 0]
        for (let at = 0; at < count; at++) tri(centre, spot([x, points], at), spot([x, points], at + 1), way)
      }
      const next = rings[index + 1]
      if (!next) return
      for (let at = 0; at < count; at++) {
        const [a, b, c, d] = [spot([x, points], at), spot([x, points], at + 1), spot(next, at), spot(next, at + 1)]
        const hint: Point3 = [0, (a[1] + b[1]) / 2 - centre[1], (a[2] + b[2]) / 2 - centre[2]]
        tri(a, b, c, hint)
        tri(b, d, c, hint)
      }
    })
    return this.keep(raw.soften(), coat)
  }

  blade(spine: readonly Spot[], edge: readonly Spot[], thick: number, flat: Coat, ground: Coat, grind = 0.5, y = 0): this {
    const count = spine.length
    const [faces, bevels] = [new Raw(), new Raw()]
    const half = (index: number) => (thick / 2) * Math.min(1, 0.2 + ((count - 1 - index) / (count - 1)) * 2.6)
    const mid = spine.map(([x, z], index): Spot => [x + (edge[index]![0] - x) * grind, z + (edge[index]![1] - z) * grind])
    const cut = (index: number, sign: number): Point3 => {
      const [before, after] = [mid[Math.max(0, index - 1)]!, mid[Math.min(count - 1, index + 1)]!]
      const [tx, tz] = [after[0] - before[0], after[1] - before[1]]
      const [vx, vy, vz] = [edge[index]![0] - mid[index]![0], -half(index) * sign, edge[index]![1] - mid[index]![1]]
      const [nx, ny, nz] = [-tz * vy, tz * vx - tx * vz, tx * vy]
      const long = (Math.hypot(nx, ny, nz) || 1) * Math.sign(ny * sign || 1)
      return [nx / long, ny / long, nz / long]
    }
    for (let index = 0; index + 1 < count; index++) {
      for (const sign of [-1, 1]) {
        const out: Point3 = [0, sign, 0]
        const lift = (spot: Spot, at: number, share = 1): Point3 => [spot[0], y + half(at) * sign * share, spot[1]]
        const [s0, s1, g0, g1] = [lift(spine[index]!, index), lift(spine[index + 1]!, index + 1), lift(mid[index]!, index), lift(mid[index + 1]!, index + 1)]
        faces.quad(s0, s1, g0, g1, out, out, out, out)
        const [e0, e1] = [lift(edge[index]!, index, 0), lift(edge[index + 1]!, index + 1, 0)]
        bevels.quad(g0, g1, e0, e1, cut(index, sign), cut(index + 1, sign), cut(index, sign), cut(index + 1, sign))
      }
      const [ax, az, bx, bz] = [spine[index]![0], spine[index]![1], spine[index + 1]![0], spine[index + 1]![1]]
      const up: Point3 = [-(bz - az), 0, bx - ax]
      const back: Point3 = edge[index]![1] > az ? [-up[0], 0, -up[2]] : up
      faces.flat([ax, y - half(index), az], [ax, y + half(index), az], [bx, y - half(index + 1), bz], back)
      faces.flat([ax, y + half(index), az], [bx, y + half(index + 1), bz], [bx, y - half(index + 1), bz], back)
    }
    return this.keep(faces, flat).keep(bevels, ground)
  }

  get triangles() {
    return this.parts.reduce((sum, { raw }) => sum + raw.at.length / 9, 0)
  }

  build(place?: Matrix4): BufferGeometry {
    const geometry = new BufferGeometry()
    const corners = this.parts.reduce((sum, { raw }) => sum + raw.at.length / 3, 0)
    if (!corners) return geometry
    const [position, normal, color, finish, paint] = [new Float32Array(corners * 3), new Float32Array(corners * 3), new Float32Array(corners * 3), new Float32Array(corners * 2), new Float32Array(corners)]
    let at = 0
    const tone = new Color()
    for (const { raw, coat: [hue, rough, metal, zone = 0] } of this.parts) {
      position.set(raw.at, at * 3)
      normal.set(raw.facing, at * 3)
      const { r, g, b } = tone.set(hue)
      for (let corner = at; corner < at + raw.at.length / 3; corner++) {
        color.set([r, g, b], corner * 3)
        finish.set([rough, metal], corner * 2)
        paint[corner] = zone
      }
      at += raw.at.length / 3
    }
    geometry.setAttribute('position', new BufferAttribute(position, 3))
    geometry.setAttribute('normal', new BufferAttribute(normal, 3))
    geometry.setAttribute('color', new BufferAttribute(color, 3))
    geometry.setAttribute('finish', new BufferAttribute(finish, 2))
    geometry.setAttribute('paint', new BufferAttribute(paint, 1))
    if (place) geometry.applyMatrix4(place)
    return geometry
  }
}
