import * as THREE from 'three'
import { addressOf, GAME_ROOT } from '@/lib/asset-layout'
import { readData, type DrawCall, type Place } from '@/lib/data/catalog'
import type { ModelLoader } from '@/lib/viewer/model-loader'
import { attach } from './stattrak'

const TEXT = { x: 0.04, y: 0.038, size: 0.09, width: 0.91, color: 'rgb(241, 241, 241)', font: '"Arial Narrow", Arial, sans-serif' }

async function written(file: string, text: string): Promise<THREE.Texture> {
  const plate = await new THREE.ImageLoader().loadAsync(addressOf(GAME_ROOT + file.replace(/\.png$/, '.webp')))
  const canvas = document.createElement('canvas')
  const size = (canvas.width = canvas.height = plate.width)
  const context = canvas.getContext('2d')!
  context.drawImage(plate, 0, 0)
  context.font = `${TEXT.size * size}px ${TEXT.font}`
  context.fillStyle = TEXT.color
  context.textBaseline = 'top'
  context.fillText(text, TEXT.x * size, TEXT.y * size, TEXT.width * size)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.flipY = false
  texture.anisotropy = 16
  return texture
}

export async function addNameTag(loader: ModelLoader, weapon: THREE.Object3D, place: Place, text: string): Promise<void> {
  const { glb, drawCalls: [call] } = await readData<{ glb: string; drawCalls: DrawCall[] }>('nametag.json')
  const [{ scene }, map] = await Promise.all([loader.gltf.loadAsync(GAME_ROOT + glb), written(call.color!, text)])
  const material = loader.plainMaterial({ ...call, color: null }) as THREE.MeshPhysicalMaterial
  material.map = map
  loader.disposeLater(() => map.dispose())
  scene.traverse((node) => {
    if (node instanceof THREE.Mesh) node.material = material
  })
  attach(weapon, scene, place)
}
