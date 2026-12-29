import * as THREE from 'three'
import type { StickerSpot } from '@/lib/data/catalog'
import type { ModelLoader } from '@/lib/viewer/model-loader'

export interface Sticker {
  name: string
  slot: number
  x: number
  y: number
  rotation: number
  wear: number
}

const PICTURE = { width: 0.75, left: 0.125 }
const MOST = 10

const NOISE = `
float grain(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 cell = floor(p), part = smoothstep(0.0, 1.0, fract(p));
  return mix(mix(grain(cell), grain(cell + vec2(1.0, 0.0)), part.x), mix(grain(cell + vec2(0.0, 1.0)), grain(cell + 1.0), part.x), part.y);
}`

const ON_STICKER = `
if (min(vSticker.x, vSticker.y) < 0.0 || max(vSticker.x, vSticker.y) > 1.0) discard;
#include <map_fragment>
if (uWear > 0.0) {
  float scratch = mix(noise(vSticker * vec2(5.0, 7.0)), noise(mat2(0.94, 0.34, -0.34, 0.94) * vSticker * vec2(16.0, 70.0)), 0.55);
  float gone = 0.12 + 0.88 * pow(uWear, 3.0);
  diffuseColor.a *= smoothstep(gone - 0.04, gone + 0.04, scratch);
}`

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export function readStickers(text: string | undefined): Sticker[] {
  if (!text) return []
  const given: unknown = JSON.parse(text)
  if (!Array.isArray(given)) return []
  return given
    .filter((each): each is Sticker => typeof each?.name === 'string' && [each.slot, each.x, each.y, each.rotation, each.wear].every(isNumber))
    .slice(0, MOST)
}

export function onSticker(spot: StickerSpot, { x, y, rotation }: Pick<Sticker, 'x' | 'y' | 'rotation'>): THREE.Matrix3 {
  return new THREE.Matrix3()
    .translate(-(0.5 + spot.at[0] + x), -(0.5 + spot.at[1] + y))
    .rotate(-spot.turn * Math.PI * 2 - THREE.MathUtils.degToRad(rotation))
    .scale(1 / spot.size, 1 / spot.size)
    .translate(0.5, 0.5)
}

function decal(from: THREE.BufferGeometry, matrix: THREE.Matrix3): THREE.BufferGeometry | null {
  const side = from.getAttribute('uv1')
  if (!side) return null
  const at = new THREE.Vector2()
  const places = new Float32Array(side.count * 2)
  for (let i = 0; i < side.count; i++) at.set(side.getX(i), side.getY(i)).applyMatrix3(matrix).toArray(places, i * 2)
  const corners = from.index?.count ?? side.count
  const corner = (i: number) => from.index?.getX(i) ?? i
  const kept: number[] = []
  for (let i = 0; i < corners; i += 3) {
    const triangle = [corner(i), corner(i + 1), corner(i + 2)]
    const touches = [0, 1].every((axis) => {
      const values = triangle.map((n) => places[n * 2 + axis])
      return Math.max(...values) > 0 && Math.min(...values) < 1
    })
    if (touches) kept.push(...triangle)
  }
  if (!kept.length) return null
  const geometry = new THREE.BufferGeometry()
  for (const name of ['position', 'normal']) geometry.setAttribute(name, from.getAttribute(name))
  geometry.setAttribute('sticker', new THREE.BufferAttribute(places, 2))
  geometry.setAttribute('uv', new THREE.BufferAttribute(places.map((value, i) => (i % 2 ? value : value * PICTURE.width + PICTURE.left)), 2))
  geometry.setIndex(kept)
  return geometry
}

function paper(map: THREE.Texture, wear: number, layer: number): THREE.Material {
  const material = new THREE.MeshStandardMaterial({
    map, roughness: 0.45, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 - layer, polygonOffsetUnits: -1 - layer,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWear = { value: wear }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 sticker; varying vec2 vSticker;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvSticker = sticker;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSticker; uniform float uWear;\n' + NOISE)
      .replace('#include <map_fragment>', ON_STICKER)
  }
  material.customProgramCacheKey = () => 'sticker'
  return material
}

export async function addStickers(loader: ModelLoader, weapon: THREE.Object3D, spots: (StickerSpot | null)[], stickers: Sticker[]): Promise<void> {
  const meshes: THREE.Mesh[] = []
  weapon.traverse((node) => {
    if (node instanceof THREE.Mesh && node.visible) meshes.push(node)
  })
  await Promise.all(stickers.map(async (sticker, layer) => {
    const spot = spots[sticker.slot]
    if (!spot) return
    const map = await loader.textures.load(`sticker/${encodeURIComponent(sticker.name)}`, true, [THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping]).catch(() => null)
    if (!map) return
    const material = paper(map, sticker.wear, layer)
    const matrix = onSticker(spot, sticker)
    for (const mesh of meshes) {
      const geometry = decal(mesh.geometry, matrix)
      if (!geometry) continue
      const shown = new THREE.Mesh(geometry, material)
      shown.renderOrder = 1 + layer
      shown.frustumCulled = false
      mesh.add(shown)
    }
  }))
}
