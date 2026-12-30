import * as THREE from 'three'

const added = new WeakMap<THREE.Material, Record<string, THREE.IUniform>>()

export function addedUniforms(material: THREE.Material, uniforms: Record<string, THREE.IUniform>): void {
  added.set(material, uniforms)
}

export function disposeMaterial(material: THREE.Material): void {
  disposeMaterials([material])
}

export function disposeTextures(material: THREE.Material): void {
  for (const t of texturesOf([material])) t.dispose()
}

export function disposeMaterials(materials: Iterable<THREE.Material>): void {
  const all = [...materials]
  const textures = texturesOf(all)
  for (const m of all) m.dispose()
  for (const t of textures) t.dispose()
}

function texturesOf(materials: Iterable<THREE.Material>): Set<THREE.Texture> {
  const textures = new Set<THREE.Texture>()
  const take = (v: unknown) => { if (v instanceof THREE.Texture && !v.isRenderTargetTexture) textures.add(v) }
  for (const m of materials) {
    for (const v of Object.values(m)) take(v)
    const uniforms = [m instanceof THREE.ShaderMaterial ? m.uniforms : null, added.get(m)]
    for (const set of uniforms) {
      for (const u of Object.values(set ?? {})) {
        if (Array.isArray(u.value)) u.value.forEach(take)
        else take(u.value)
      }
    }
  }
  return textures
}
