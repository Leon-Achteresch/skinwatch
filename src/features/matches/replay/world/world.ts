import { Box3, BufferAttribute, BufferGeometry, Color, DataArrayTexture, Group, InterleavedBuffer, InterleavedBufferAttribute, LinearFilter, LinearMipmapLinearFilter, type Material, Mesh, type MeshStandardMaterial, NoColorSpace, RepeatWrapping, RGBAFormat, type Scene, Sphere, SRGBColorSpace, Vector3 } from 'three'
import { SunLight } from 'three/addons/lights/SunLight.js'
import { LIGHT_SCALE } from './light'
import { type Layer, LAYERS, type Mood, moodOf } from './moods'
import { type RayData, Rays } from './rays'
import { Shade } from './shade'
import { type Air, airOf, type Around, mapMaterial } from './shading'
import { newSky } from './sky'
import { SURFACE_PIXELS, type SurfaceData } from './surfaces'
import type { MapShape, News } from './worker'

export const SHADOW_REACH = 1_700
const SHADOW_PIXELS = { large: 2_208, small: 1_104 } as const
const PROBE = 96
const HIGH = 100_000
const LAYER = 15
const STAIR = 24
const TOUCH = 4
const FLAT = 0.36
const EDGE = 0.02

function layered(data: Uint8Array<ArrayBuffer>, isColor: boolean, sharpness: number): DataArrayTexture {
  const texture = new DataArrayTexture(data, SURFACE_PIXELS, SURFACE_PIXELS, LAYERS.length)
  texture.format = RGBAFormat
  texture.colorSpace = isColor ? SRGBColorSpace : NoColorSpace
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = sharpness
  texture.needsUpdate = true
  return texture
}

const cellOf = (x: number, y: number, z: number) => (Math.floor(x / PROBE) + 512) * 2 ** 20 + (Math.floor(y / PROBE) + 512) * 2 ** 10 + Math.floor(z / PROBE) + 256

export class World {
  readonly mood: Mood
  readonly air: Air
  readonly sun: SunLight
  private readonly shade = new Shade()
  readonly group = new Group()
  readonly time = { value: 0 }
  readonly detail: { value: DataArrayTexture | null } = { value: null }
  rays: Rays | null = null
  isShown = false
  private readonly sky: Mesh
  private readonly reach = { value: SHADOW_REACH }
  private readonly cut = { value: HIGH }
  private readonly probes = new Map<number, Float32Array>()
  private readonly meshes: Mesh[] = []
  private materials: { whole: MeshStandardMaterial; open: MeshStandardMaterial } | null = null
  private color: DataArrayTexture | null = null
  private shape: MapShape | null = null

  constructor(map: string, scene: Scene, private readonly sharpness: number, private readonly hasShadows: boolean) {
    this.mood = moodOf(map)
    this.air = airOf(this.mood)
    const { sun, sunlight } = this.mood
    this.sun = new SunLight(new Color(...sunlight), Math.PI)
    this.sun.position.set(...sun)
    this.sun.castShadow = true
    this.sun.shadow = this.shade
    this.shade.mapSize.setScalar(hasShadows ? SHADOW_PIXELS.large : SHADOW_PIXELS.small)
    this.shade.camera.far = SHADOW_REACH
    this.shade.normalBias = 1.1
    this.shade.radius = 1.6
    this.shade.bias = -0.0004
    this.sky = newSky(this.mood, this.air, this.detail, this.time)
    this.group.add(this.sky)
    scene.add(this.group, this.sun)
  }

  take(news: News) {
    if ('surfaces' in news) this.dress(news.surfaces)
    else if ('rays' in news) this.trace(news.rays)
    else if ('shape' in news) {
      this.shape = news.shape
      this.measure(news.shape)
    }
    if (this.shape && this.materials && !this.isShown) this.raise(this.shape, this.materials.whole)
  }

  private dress({ color, detail }: SurfaceData) {
    this.color = layered(color, true, this.sharpness)
    this.detail.value = layered(detail, false, Math.min(4, this.sharpness))
    const look = { color: this.color, detail: this.detail.value, air: this.air, reach: this.reach, cut: this.cut }
    this.materials = { whole: mapMaterial(look, false, this.hasShadows), open: mapMaterial(look, true, this.hasShadows) }
  }

  private trace(rays: RayData) {
    this.rays = new Rays(rays)
  }

  private raise({ position, normal, uv, skin, light, chunks }: MapShape, material: Material) {
    const facing = new InterleavedBuffer(normal, 4)
    const shared = {
      position: new BufferAttribute(position, 3),
      normal: new InterleavedBufferAttribute(facing, 3, 0, true),
      above: new InterleavedBufferAttribute(facing, 1, 3, true),
      uv: new BufferAttribute(uv, 2),
      skin: new BufferAttribute(skin, 4, true),
      light: new BufferAttribute(light, 4, true),
    }
    for (const { index, low, high } of chunks) {
      const geometry = new BufferGeometry()
      for (const [name, attribute] of Object.entries(shared)) geometry.setAttribute(name, attribute)
      geometry.setIndex(new BufferAttribute(index, 1))
      geometry.boundingBox = new Box3(new Vector3(...low), new Vector3(...high))
      geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere())
      const mesh = new Mesh(geometry, material)
      mesh.castShadow = this.hasShadows
      mesh.receiveShadow = true
      mesh.matrixAutoUpdate = false
      this.meshes.push(mesh)
      this.group.add(mesh)
    }
    this.isShown = true
    this.renew()
  }

  renew() {
    this.shade.renew()
  }

  private measure({ position, normal, light }: MapShape) {
    for (let vertex = 0; vertex < position.length / 3; vertex++) {
      if (light[vertex * 4 + 3] === 0) continue
      const isFloor = normal[vertex * 4 + 2]! > 80
      const weight = isFloor ? 3 : normal[vertex * 4 + 2]! < -80 ? 0.4 : 1
      const key = cellOf(position[vertex * 3]! + normal[vertex * 4]! * 0.1, position[vertex * 3 + 1]! + normal[vertex * 4 + 1]! * 0.1, position[vertex * 3 + 2]! + 8)
      let cell = this.probes.get(key)
      if (!cell) this.probes.set(key, (cell = new Float32Array(5)))
      for (let axis = 0; axis < 3; axis++) cell[axis]! += (light[vertex * 4 + axis]! / 255) ** 2 * LIGHT_SCALE * weight
      cell[3]! += ((light[vertex * 4 + 3]! - 1) / 254) * weight
      cell[4]! += weight
    }
  }

  layerAt({ x, y, z }: Vector3, isFloor: boolean): Layer | null {
    if (!this.shape) return null
    const { position: p, skin, chunks } = this.shape
    let nearest = isFloor ? STAIR : TOUCH
    let found: Layer | null = null
    for (const { index, low, high } of chunks) {
      if (x < low[0] - TOUCH || x > high[0] + TOUCH || y < low[1] - TOUCH || y > high[1] + TOUCH || z < low[2] - nearest || z > high[2] + nearest) continue
      for (let at = 0; at < index.length; at += 3) {
        const a = index[at]! * 3
        const b = index[at + 1]! * 3
        const c = index[at + 2]! * 3
        const ax = p[a]!
        const ux = p[b]! - ax
        const vx = p[c]! - ax
        if (x < ax + Math.min(0, ux, vx) - TOUCH || x > ax + Math.max(0, ux, vx) + TOUCH) continue
        const ay = p[a + 1]!
        const uy = p[b + 1]! - ay
        const vy = p[c + 1]! - ay
        if (y < ay + Math.min(0, uy, vy) - TOUCH || y > ay + Math.max(0, uy, vy) + TOUCH) continue
        const az = p[a + 2]!
        const [uz, vz] = [p[b + 2]! - az, p[c + 2]! - az]
        const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
        const size = nx * nx + ny * ny + nz * nz
        if (isFloor && nz * nz < size * FLAT) continue
        const [wx, wy, wz] = [x - ax, y - ay, z - az]
        const away = Math.abs(wx * nx + wy * ny + wz * nz) / Math.sqrt(size)
        if (!(away < nearest)) continue
        const right = ((wy * vz - wz * vy) * nx + (wz * vx - wx * vz) * ny + (wx * vy - wy * vx) * nz) / size
        const up = ((uy * wz - uz * wy) * nx + (uz * wx - ux * wz) * ny + (ux * wy - uy * wx) * nz) / size
        if (right < -EDGE || up < -EDGE || right + up > 1 + EDGE) continue
        nearest = away
        found = LAYERS[skin[(a / 3) * 4 + 3]! & LAYER]!
      }
    }
    return found
  }

  around(x: number, y: number, z: number, into: Around, pace = 1) {
    const sum = [0, 0, 0, 0, 0]
    for (const [dx, dy] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const) {
      const [cx, cy] = [Math.floor(x / PROBE + dx) + 0.5, Math.floor(y / PROBE + dy) + 0.5]
      const near = Math.max(0.02, 1 - Math.abs(x / PROBE - cx)) * Math.max(0.02, 1 - Math.abs(y / PROBE - cy))
      for (const down of [0, -1, 1]) {
        const cell = this.probes.get(cellOf(cx * PROBE, cy * PROBE, z + down * PROBE))
        if (!cell) continue
        for (let axis = 0; axis < 4; axis++) sum[axis]! += (cell[axis]! / cell[4]!) * near
        sum[4]! += near
        break
      }
    }
    const { bounce, sunlight } = this.mood
    const share = sum[4] ? 1 / sum[4]! : 0
    const tint = (axis: 0 | 1 | 2) => (share ? sum[axis]! * share : 0.5)
    const sunny = share ? sum[3]! * share : 1
    const above = [tint(0), tint(1), tint(2)] as const
    into.uAbove.value.lerp(new Color(...above), pace)
    into.uBelow.value.lerp(new Color(...([0, 1, 2] as const).map((axis) => bounce[axis] * (above[axis] * 0.8 + sunlight[axis] * sunny * 0.32)) as [number, number, number]), pace)
    if (!this.hasShadows) into.uSunny.value += (sunny - into.uSunny.value) * pace
  }

  open(height: number | null) {
    this.cut.value = height ?? HIGH
    this.sky.visible = height === null
    this.air.uHaze.value = height === null ? this.mood.haze : 0
    const material = height === null ? this.materials?.whole : this.materials?.open
    if (material && this.meshes[0]?.material !== material) for (const mesh of this.meshes) mesh.material = material
  }

  dispose() {
    for (const { geometry } of this.meshes) geometry.dispose()
    for (const material of Object.values(this.materials ?? {})) material.dispose()
    this.color?.dispose()
    this.detail.value?.dispose()
    this.sun.dispose()
  }
}
