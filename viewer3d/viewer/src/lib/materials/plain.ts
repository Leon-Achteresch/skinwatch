import * as THREE from 'three'
import { GAME_ROOT } from '../asset-layout'
import type { DrawCall } from '../data/catalog'
import type { LoadTexture } from './composite'
import { gameNormalScale } from './normal-map'

const GLOWING = 3
const GLASS = `
  float glass = smoothstep(2.0, 3.5, diffuseColor.g / max(diffuseColor.b, 0.001));
  float facing = abs(dot(normal, normalize(vViewPosition)));
  diffuseColor.rgb *= mix(vec3(1.0), mix(0.8, 3.0, facing) * vec3(1.3, 1.0, 0.8), glass);
  roughnessFactor = mix(0.7, 0.12, glass);
  metalnessFactor = 0.0;
`

export function plainFinish(call: DrawCall, load: LoadTexture): { material: THREE.MeshPhysicalMaterial; ready: Promise<unknown> } {
  const [character, bottle] = [call.shader === 'csgo_character.vfx', call.shader === 'csgo_simple_liquid.vfx']
  const material = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 1, normalScale: gameNormalScale(), name: call.material.split('/').pop() })
  if (call.tint) material.color.setRGB(...call.tint, THREE.SRGBColorSpace)
  if (call.glow) {
    Object.assign(material, { blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide })
    material.color.set(0)
    material.emissive.setRGB(...call.glow, THREE.SRGBColorSpace).multiplyScalar(GLOWING)
  }
  const set = async (keys: ('map' | 'emissiveMap' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap')[], path: string | null | undefined, srgb: boolean) => {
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
      .replace('#include <lights_physical_fragment>', `${bottle ? GLASS : ''}\n#include <lights_physical_fragment>`)
  }
  material.customProgramCacheKey = () => (character ? 'character' : bottle ? 'bottle' : 'plain')
  const ready = Promise.allSettled([
    set(call.glow ? ['emissiveMap'] : ['map'], call.color, true),
    set(['normalMap'], call.normal, false),
    set(['roughnessMap', 'metalnessMap'], call.rough, false),
    set(['aoMap'], call.ao, false),
  ])
  return { material, ready }
}
