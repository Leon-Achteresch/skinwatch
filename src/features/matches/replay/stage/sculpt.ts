import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, ExtrudeGeometry, LatheGeometry, Matrix4, Quaternion, Shape, SphereGeometry, TubeGeometry, Vector2, Vector3 } from 'three'
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Point3 } from '../world/rays'

export type Paint = readonly [color: number, rough: number, metal: number]
export type Spot = readonly [x: number, z: number]

export type Tint = Paint | ((angle: number) => Paint)

export interface Ring {
  at: Point3
  half: readonly [number, number]
  paint: Tint
  power?: number
  ahead?: Point3
  tilt?: number
  shade?: number | ((angle: number) => number)
  wave?: (angle: number) => number
  skin?: readonly [bone: number, other: number, share: number]
}

export type Axes = readonly [Point3, Point3]

export interface Lofting {
  sides?: number
  axes?: Axes
  ends?: readonly [boolean, boolean]
  bone?: number
}

const CREASE = (40 * Math.PI) / 180
const X = new Vector3(1, 0, 0)
export const ALONG: Axes = [[0, 0, 1], [0, 1, 0]]
export const UPWARD: Axes = [[1, 0, 0], [0, 1, 0]]
const tones = new Map<number, Color>()

function toneOf(color: number) {
  let tone = tones.get(color)
  if (!tone) tones.set(color, (tone = new Color(color)))
  return tone
}

export function loft(rings: readonly Ring[], { sides = 12, axes = ALONG, ends = [true, true], bone }: Lofting = {}): BufferGeometry {
  const rows = rings.length
  const [base, [bx, by, bz]] = axes
  const spots = new Float32Array((rows * sides + 2) * 3)
  const normals = new Float32Array((rows * sides + 2) * 3)
  const shades = new Float32Array(rows * sides + 2)
  const across = new Float32Array(rows * 3)
  rings.forEach(({ at, half, power = 2, ahead, tilt, shade = 1, wave }, row) => {
    let [ax, ay, az] = base
    if (ahead) {
      ;[ax, ay, az] = [ahead[1] * bz - ahead[2] * by, ahead[2] * bx - ahead[0] * bz, ahead[0] * by - ahead[1] * bx]
      const long = Math.hypot(ax, ay, az) || 1
      ;[ax, ay, az] = [ax / long, ay / long, az / long]
    }
    let [cx, cy, cz] = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
    if (tilt) {
      const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)]
      ;[ax, ay, az, cx, cy, cz] = [ax * cos + cx * sin, ay * cos + cy * sin, az * cos + cz * sin, cx * cos - ax * sin, cy * cos - ay * sin, cz * cos - az * sin]
    }
    across.set([cx, cy, cz], row * 3)
    const bulge = 2 / power
    for (let side = 0; side < sides; side++) {
      const turn = (side / sides) * Math.PI * 2
      const angle = turn > Math.PI ? turn - Math.PI * 2 : turn
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
      const grow = wave ? wave(angle) : 1
      const u = Math.sign(cos) * Math.abs(cos) ** bulge * half[0] * grow
      const v = Math.sign(sin) * Math.abs(sin) ** bulge * half[1] * grow
      const spot = (row * sides + side) * 3
      spots[spot] = at[0] + ax * u + bx * v
      spots[spot + 1] = at[1] + ay * u + by * v
      spots[spot + 2] = at[2] + az * u + bz * v
      shades[row * sides + side] = typeof shade === 'number' ? shade : shade(angle)
    }
  })
  const ways = new Float32Array(rows)
  for (let row = 0; row < rows; row++) {
    const [from, to] = [rings[Math.max(0, row - 1)]!.at, rings[Math.min(rows - 1, row + 1)]!.at]
    const way = across[row * 3]! * (to[0] - from[0]) + across[row * 3 + 1]! * (to[1] - from[1]) + across[row * 3 + 2]! * (to[2] - from[2])
    ways[row] = way > 1e-6 ? 1 : way < -1e-6 ? -1 : 0
  }
  for (let row = 1; row < rows; row++) if (!ways[row]) ways[row] = ways[row - 1]!
  for (let row = rows - 2; row >= 0; row--) if (!ways[row]) ways[row] = ways[row + 1]!
  for (let row = 0; row < rows; row++) {
    const [before, after, at] = [Math.max(0, row - 1), Math.min(rows - 1, row + 1), rings[row]!.at]
    for (let side = 0; side < sides; side++) {
      const spot = (row * sides + side) * 3
      const [left, right] = [(row * sides + ((side + 1) % sides)) * 3, (row * sides + ((side + sides - 1) % sides)) * 3]
      const [up, down] = [(after * sides + side) * 3, (before * sides + side) * 3]
      const [ux, uy, uz] = [spots[left]! - spots[right]!, spots[left + 1]! - spots[right + 1]!, spots[left + 2]! - spots[right + 2]!]
      const [vx, vy, vz] = [spots[up]! - spots[down]!, spots[up + 1]! - spots[down + 1]!, spots[up + 2]! - spots[down + 2]!]
      let [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      let long = Math.hypot(nx, ny, nz) * (ways[row] || 1)
      if (Math.abs(long) < 1e-12) {
        ;[nx, ny, nz] = [spots[spot]! - at[0], spots[spot + 1]! - at[1], spots[spot + 2]! - at[2]]
        long = Math.hypot(nx, ny, nz) || 1
      }
      normals[spot] = nx / long
      normals[spot + 1] = ny / long
      normals[spot + 2] = nz / long
    }
  }
  const caps = [rows * sides, rows * sides + 1] as const
  for (const [cap, row, way] of [[caps[0], 0, -1], [caps[1], rows - 1, 1]] as const) {
    const turn = way * (ways[row] || 1)
    spots.set(rings[row]!.at, cap * 3)
    normals.set([across[row * 3]! * turn, across[row * 3 + 1]! * turn, across[row * 3 + 2]! * turn], cap * 3)
    let shade = 0
    for (let side = 0; side < sides; side++) shade += shades[row * sides + side]! / sides
    shades[cap] = shade
  }
  const count = ((rows - 1) * sides * 2 + (ends[0] ? sides : 0) + (ends[1] ? sides : 0)) * 3
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const color = new Float32Array(count * 3)
  const finish = new Float32Array(count * 2)
  const skinIndex = bone === undefined ? null : new Uint16Array(count * 4)
  const skinWeight = bone === undefined ? null : new Float32Array(count * 4)
  let next = 0
  const put = (vertex: number, row: number, [hue, rough, metal]: Paint) => {
    const { r, g, b } = toneOf(hue)
    const shade = shades[vertex]!
    const [from, to] = [vertex * 3, next * 3]
    position[to] = spots[from]!
    position[to + 1] = spots[from + 1]!
    position[to + 2] = spots[from + 2]!
    normal[to] = normals[from]!
    normal[to + 1] = normals[from + 1]!
    normal[to + 2] = normals[from + 2]!
    color[to] = r * shade
    color[to + 1] = g * shade
    color[to + 2] = b * shade
    finish[next * 2] = rough
    finish[next * 2 + 1] = metal
    if (skinIndex && skinWeight) {
      const skin = rings[row]!.skin
      skinIndex[next * 4] = skin ? skin[0] : bone!
      skinIndex[next * 4 + 1] = skin ? skin[1] : bone!
      skinWeight[next * 4] = skin ? 1 - skin[2] : 1
      skinWeight[next * 4 + 1] = skin ? skin[2] : 0
    }
    next++
  }
  const paintOf = (row: number, side: number) => {
    const { paint } = rings[row]!
    if (typeof paint !== 'function') return paint
    const turn = ((side + 0.5) / sides) * Math.PI * 2
    return paint(turn > Math.PI ? turn - Math.PI * 2 : turn)
  }
  for (let row = 0; row < rows - 1; row++) {
    const isTurned = (ways[row] || 1) < 0
    for (let side = 0; side < sides; side++) {
      const paint = paintOf(row, side)
      const other = (side + 1) % sides
      const [a, b, c, d] = [row * sides + side, row * sides + other, (row + 1) * sides + other, (row + 1) * sides + side]
      put(a, row, paint)
      put(isTurned ? c : b, isTurned ? row + 1 : row, paint)
      put(isTurned ? b : c, isTurned ? row : row + 1, paint)
      put(a, row, paint)
      put(isTurned ? d : c, row + 1, paint)
      put(isTurned ? c : d, row + 1, paint)
    }
  }
  for (const [isClosed, cap, row, way] of [[ends[0], caps[0], 0, -1], [ends[1], caps[1], rows - 1, 1]] as const) {
    if (!isClosed) continue
    const isTurned = way * (ways[row] || 1) < 0
    for (let side = 0; side < sides; side++) {
      const paint = paintOf(Math.max(0, row === 0 ? 0 : row - 1), side)
      const [a, b] = [row * sides + side, row * sides + ((side + 1) % sides)]
      put(cap, row, paint)
      put(isTurned ? b : a, row, paint)
      put(isTurned ? a : b, row, paint)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(position, 3))
  geometry.setAttribute('normal', new BufferAttribute(normal, 3))
  geometry.setAttribute('color', new BufferAttribute(color, 3))
  geometry.setAttribute('finish', new BufferAttribute(finish, 2))
  if (skinIndex && skinWeight) {
    geometry.setAttribute('skinIndex', new BufferAttribute(skinIndex, 4))
    geometry.setAttribute('skinWeight', new BufferAttribute(skinWeight, 4))
  }
  return geometry
}

export function orb(at: Point3, size: Point3, paint: Tint, rows = 4, [a, b]: Axes = UPWARD, more: Partial<Ring> = {}): Ring[] {
  const c: Point3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  return Array.from({ length: rows + 2 }, (_, row) => {
    const angle = (row / (rows + 1)) * Math.PI
    const [far, wide] = [-Math.cos(angle) * size[2], Math.max(1e-3, Math.sin(angle))]
    return { at: [at[0] + c[0] * far, at[1] + c[1] * far, at[2] + c[2] * far], half: [size[0] * wide, size[1] * wide], paint, ...more }
  })
}

export function strung(points: readonly Point3[], ring: (part: number, index: number) => Omit<Ring, 'at' | 'ahead'>): Ring[] {
  return points.map((at, index) => {
    const [from, to] = [points[Math.max(0, index - 1)]!, points[Math.min(points.length - 1, index + 1)]!]
    return { at, ahead: [to[0] - from[0], to[1] - from[1], to[2] - from[2]], ...ring(index / (points.length - 1), index) }
  })
}

export class Sculpt {
  private readonly parts: BufferGeometry[] = []

  get isEmpty() {
    return this.parts.length === 0
  }

  add(geometry: BufferGeometry, [color, rough, metal]: Paint, place?: Matrix4): this {
    const part = toCreasedNormals(geometry.index ? geometry.toNonIndexed() : geometry, CREASE)
    for (const name of Object.keys(part.attributes)) if (name !== 'position' && name !== 'normal') part.deleteAttribute(name)
    if (place) part.applyMatrix4(place)
    const count = part.getAttribute('position').count
    const { r, g, b } = new Color(color)
    const colors = new Float32Array(count * 3)
    const finish = new Float32Array(count * 2)
    for (let vertex = 0; vertex < count; vertex++) {
      colors.set([r, g, b], vertex * 3)
      finish.set([rough, metal], vertex * 2)
    }
    part.setAttribute('color', new BufferAttribute(colors, 3))
    part.setAttribute('finish', new BufferAttribute(finish, 2))
    this.parts.push(part)
    return this
  }

  loft(rings: readonly Ring[], lofting?: Lofting, place?: Matrix4): this {
    const part = loft(rings, lofting)
    if (place) part.applyMatrix4(place)
    this.parts.push(part)
    return this
  }

  side(points: readonly Spot[], width: number, paint: Paint, bevel = 0.1, y = 0): this {
    const edge = Math.min(bevel, width * 0.45)
    const shape = new Shape(points.map(([x, z]) => new Vector2(x, z)))
    const geometry = new ExtrudeGeometry(shape, { depth: width - edge * 2, bevelEnabled: edge > 0, bevelSize: edge, bevelThickness: edge, bevelOffset: -edge, bevelSegments: 2, steps: 1, curveSegments: 6 })
    geometry.translate(0, 0, -(width - edge * 2) / 2)
    geometry.rotateX(Math.PI / 2)
    geometry.translate(0, y, 0)
    return this.add(geometry, paint)
  }

  block(x: Spot, z: Spot, width: number, paint: Paint, bevel = 0.08, y = 0): this {
    return this.side([[x[0], z[0]], [x[1], z[0]], [x[1], z[1]], [x[0], z[1]]], width, paint, bevel, y)
  }

  turn(profile: readonly Spot[], z: number, paint: Paint, y = 0, segments = 20): this {
    const [first, last] = [profile[0]!, profile.at(-1)!]
    const points = [[first[0], 0] as Spot, ...profile, [last[0], 0] as Spot].map(([x, radius]) => new Vector2(Math.max(radius, 1e-4), x))
    const geometry = new LatheGeometry(points, segments)
    geometry.rotateZ(-Math.PI / 2)
    geometry.translate(0, y, z)
    return this.add(geometry, paint)
  }

  rod(from: Point3, to: Point3, radius: number, paint: Paint, end = radius, segments = 14): this {
    const [a, b] = [new Vector3(...from), new Vector3(...to)]
    const way = b.clone().sub(a)
    const length = way.length()
    const points = [new Vector2(1e-4, 0), new Vector2(radius, 0), new Vector2(end, length), new Vector2(1e-4, length)]
    const geometry = new LatheGeometry(points, segments)
    geometry.rotateZ(-Math.PI / 2)
    return this.add(geometry, paint, new Matrix4().compose(a, new Quaternion().setFromUnitVectors(X, way.normalize()), new Vector3(1, 1, 1)))
  }

  capsule(from: Point3, to: Point3, radius: number, paint: Paint, end = radius, segments = 14): this {
    const [a, b] = [new Vector3(...from), new Vector3(...to)]
    const way = b.clone().sub(a)
    const length = way.length()
    const arc = 6
    const points: Vector2[] = []
    for (let step = 0; step <= arc; step++) {
      const angle = (step / arc) * (Math.PI / 2)
      points.push(new Vector2(Math.max(1e-4, Math.sin(angle) * radius), -Math.cos(angle) * radius))
    }
    for (let step = 0; step <= arc; step++) {
      const angle = (step / arc) * (Math.PI / 2)
      points.push(new Vector2(Math.max(1e-4, Math.cos(angle) * end), length + Math.sin(angle) * end))
    }
    const geometry = new LatheGeometry(points, segments)
    geometry.rotateZ(-Math.PI / 2)
    return this.add(geometry, paint, new Matrix4().compose(a, new Quaternion().setFromUnitVectors(X, way.normalize()), new Vector3(1, 1, 1)))
  }

  wire(points: readonly Point3[], radius: number, paint: Paint, detail = 5): this {
    const curve = new CatmullRomCurve3(points.map((point) => new Vector3(...point)), false, 'catmullrom', 0.4)
    return this.add(new TubeGeometry(curve, points.length * detail, radius, 7), paint)
  }

  ball(at: Point3, size: Point3, paint: Paint, detail = 18): this {
    const geometry = new SphereGeometry(1, detail, Math.round(detail * 0.7))
    return this.add(geometry, paint, new Matrix4().compose(new Vector3(...at), new Quaternion(), new Vector3(...size)))
  }

  build(place?: Matrix4): BufferGeometry {
    const geometry = this.parts.length ? mergeGeometries(this.parts)! : new BufferGeometry()
    if (place && this.parts.length) geometry.applyMatrix4(place)
    return geometry
  }
}

export const joined = (geometries: BufferGeometry[]) => mergeGeometries(geometries.filter((geometry) => geometry.getAttribute('position')))!
