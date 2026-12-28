import * as THREE from 'three'
import { GAME_ROOT } from '@/lib/asset-layout'
import { readData, type DrawCall, type WeaponItem } from '@/lib/data/catalog'
import type { ModelLoader } from '@/lib/viewer/model-loader'

const DIGITS = 6
const ATLAS_COLUMNS = 16
const INCH = 0.0254
const MODEL_TO_MESH = new THREE.Matrix4().set(0, INCH, 0, 0, 0, 0, INCH, 0, INCH, 0, 0, 0, 0, 0, 0, 1)

interface Digits {
  uv: THREE.BufferAttribute
  slots: { digit: number; u: number; v: number }[]
}

async function materials(loader: ModelLoader, drawCalls: DrawCall[], knife: boolean): Promise<{ body: THREE.Material; screen: THREE.Material }> {
  const load = (file: string, srgb: boolean) => loader.textures.load(GAME_ROOT + file, srgb)
  const display = drawCalls.find(({ material }) => /display/.test(material))!
  const map = await load(display.color!, true)
  if (knife) {
    const engraved = new THREE.MeshStandardMaterial({
      map, normalMap: await load(display.normal!, false), color: 0x5c5c5c, metalness: 0.85, roughness: 0.45, side: THREE.DoubleSide, transparent: true,
    })
    return { body: engraved, screen: engraved }
  }
  return { body: loader.plainMaterial(drawCalls.find((call) => call !== display)!), screen: new THREE.MeshBasicMaterial({ map, toneMapped: false }) }
}

export async function addStatTrak(loader: ModelLoader, weapon: THREE.Object3D, { pos, rot, knife }: NonNullable<WeaponItem['stattrak']>): Promise<(kills: number) => void> {
  const { glb, drawCalls } = (await readData<Record<string, { glb: string; drawCalls: DrawCall[] }>>('stattrak.json'))[knife ? 'knife' : 'weapon']
  const [{ scene }, { body, screen }] = await Promise.all([loader.gltf.loadAsync(GAME_ROOT + glb), materials(loader, drawCalls, knife)])
  const digits: Digits[] = []
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    const uv = node.geometry.getAttribute('uv') as THREE.BufferAttribute
    const columns = Array.from({ length: uv.count }, (_, i) => uv.getX(i))
    const counts = Math.max(...columns) > 1.5
    node.material = counts ? screen : body
    if (!counts) return
    const slots = columns.map((u, i) => {
      const digit = Math.floor(u + 1e-4)
      return { digit, u: u - digit - (digit - 1) / ATLAS_COLUMNS, v: uv.getY(i) + 1 }
    })
    digits.push({ uv, slots })
  })
  let mesh: THREE.Object3D = weapon
  weapon.traverse((node) => {
    if (mesh === weapon && node instanceof THREE.Mesh && node.visible) mesh = node
  })
  const holder = new THREE.Group()
  const place = new THREE.Matrix4().compose(new THREE.Vector3().fromArray(pos), new THREE.Quaternion().fromArray(rot), new THREE.Vector3(1, 1, 1))
  holder.matrixAutoUpdate = false
  holder.matrix.copy(MODEL_TO_MESH).multiply(place).multiply(MODEL_TO_MESH.clone().invert())
  holder.add(scene)
  mesh.add(holder)
  return (kills) => {
    const text = String(kills).padStart(DIGITS, ' ')
    for (const { uv, slots } of digits) {
      slots.forEach(({ digit, u, v }, i) => {
        const character = text[Math.max(0, Math.min(DIGITS - 1, digit - 1))]
        uv.setXY(i, (character === ' ' ? 0 : 1 + Number(character)) / ATLAS_COLUMNS + u, v)
      })
      uv.needsUpdate = true
    }
  }
}
