import * as THREE from 'three'
import { GAME_ROOT } from '../asset-layout'
import type { DrawCall } from '../data/catalog'
import type { LoadTexture } from './composite'
import { gameNormalScale } from './normal-map'

export function plainFinish(call: DrawCall, load: LoadTexture): { material: THREE.MeshPhysicalMaterial; ready: Promise<unknown> } {
  const character = call.shader === 'csgo_character.vfx'
  const material = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 1, normalScale: gameNormalScale(), name: call.material.split('/').pop() })
  if (call.tint) material.color.setRGB(...call.tint, THREE.SRGBColorSpace)
  const set = async (keys: ('map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap')[], path: string | null | undefined, srgb: boolean) => {
    if (!path) return
    const texture = await load(GAME_ROOT + path, srgb)
    for (const key of keys) material[key] = texture
    material.needsUpdate = true
  }
  material.onBeforeCompile = (shader) => {
    const own = character
      ? '#ifdef USE_NORMALMAP\nroughnessFactor = clamp(texture2D(normalMap, vNormalMapUv).a, 0.04, 1.0);\n#endif'
      : '#ifdef USE_ROUGHNESSMAP\nroughnessFactor = texture2D(roughnessMap, vRoughnessMapUv).r;\n#endif'
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${own}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
          #ifdef USE_METALNESSMAP
            metalnessFactor = texture2D(metalnessMap, vMetalnessMapUv).${character ? 'r' : 'g'};
          #endif`)
  }
  material.customProgramCacheKey = () => (character ? 'character' : 'plain')
  const ready = Promise.allSettled([
    set(['map'], call.color, true),
    set(['normalMap'], call.normal, false),
    set(['roughnessMap', 'metalnessMap'], call.rough, false),
    set(['aoMap'], call.ao, false),
  ])
  return { material, ready }
}
