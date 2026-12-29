import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, ExtrudeGeometry, LatheGeometry, Matrix4, Quaternion, Shape, SphereGeometry, TubeGeometry, Vector2, Vector3 } from 'three'
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Point3 } from '../world/rays'

export type Paint = readonly [color: number, rough: number, metal: number]
export type Spot = readonly [x: number, z: number]

const CREASE = (40 * Math.PI) / 180
const X = new Vector3(1, 0, 0)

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
