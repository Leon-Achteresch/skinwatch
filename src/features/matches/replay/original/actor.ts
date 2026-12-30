import { Group, type Material, Matrix4, type SkinnedMesh } from 'three'
import { meshOf } from './first'
import type { Pose } from './motion'
import { Binding } from './rig'
import type { Dressed } from './wardrobe'

const KEPT = 5

interface Worn {
  group: Group
  bindings: Binding[]
  materials: Material[]
  ghosts: SkinnedMesh[]
  names: readonly string[]
  used: number
}

export interface Look {
  isUnseen: boolean
  isGhost: boolean
  isSilenced: boolean
  isPlain: boolean
}

export function copyOf(material: Material): Material {
  const { userData } = material
  material.userData = {}
  const copy = material.clone()
  material.userData = copy.userData = userData
  copy.onBeforeCompile = material.onBeforeCompile
  copy.customProgramCacheKey = material.customProgramCacheKey
  return copy
}

export class Actor {
  readonly root = new Group()
  private readonly worn = new Map<Dressed, Worn>()

  constructor(private readonly light: (material: Material) => Material, private readonly tint: Material, private readonly order: { ghost: number; body: number }) {
    this.root.matrixAutoUpdate = false
    this.root.visible = false
  }

  private wear(dressed: Dressed, names: readonly string[], hasGhost: boolean): Worn {
    let known = this.worn.get(dressed)
    if (known && known.names !== names) {
      this.drop(dressed, known)
      known = undefined
    }
    if (!known) {
      const group = new Group()
      group.matrixAutoUpdate = false
      const [materials, ghosts]: [Material[], SkinnedMesh[]] = [[], []]
      const bindings = dressed.layers.map(({ pieces, skeleton }) => {
        const binding = new Binding(skeleton, names)
        for (const { geometry, material } of pieces) {
          const own = this.light(copyOf(material))
          const mesh = meshOf(geometry, own, binding)
          mesh.castShadow = mesh.receiveShadow = true
          mesh.renderOrder = this.order.body
          materials.push(own)
          group.add(mesh)
          if (!hasGhost) continue
          const ghost = meshOf(geometry, this.tint, binding)
          ghost.renderOrder = this.order.ghost
          ghosts.push(ghost)
          group.add(ghost)
        }
        return binding
      })
      known = { group, bindings, materials, ghosts, names, used: performance.now() }
      this.worn.set(dressed, known)
      this.root.add(group)
      this.sweep()
    }
    known.used = performance.now()
    return known
  }

  private sweep() {
    if (this.worn.size <= KEPT) return
    const [oldest] = [...this.worn].sort(([, one], [, two]) => one.used - two.used)
    if (oldest) this.drop(...oldest)
  }

  private drop(dressed: Dressed, { group, bindings, materials }: Worn) {
    this.root.remove(group)
    for (const binding of bindings) binding.dispose()
    for (const material of materials) material.dispose()
    this.worn.delete(dressed)
  }

  show(body: Dressed, gun: Dressed | null, limbs: readonly string[], names: readonly string[], world: Pose, at: Matrix4, { isUnseen, isGhost, isSilenced, isPlain }: Look) {
    const shown = [this.wear(body, limbs, true), ...(gun ? [this.wear(gun, names, false)] : [])]
    for (const each of this.worn.values()) each.group.visible = shown.includes(each)
    for (const [index, { group, bindings, materials, ghosts }] of shown.entries()) {
      if (index) for (const mesh of group.children) mesh.castShadow = !isPlain
      for (const binding of bindings) binding.place(world, index && !isSilenced ? 'silencer' : undefined)
      for (const material of materials) material.colorWrite = material.depthWrite = !isUnseen
      for (const ghost of ghosts) ghost.visible = isGhost
    }
    this.root.matrix.copy(at)
    this.root.matrixWorldNeedsUpdate = true
    this.root.visible = true
  }

  hide() {
    this.root.visible = false
  }

  dispose() {
    for (const [dressed, worn] of [...this.worn]) this.drop(dressed, worn)
  }
}
