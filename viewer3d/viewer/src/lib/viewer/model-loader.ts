import * as THREE from 'three'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { dataPath, GAME_ROOT } from '@/lib/asset-layout'
import { DEFAULT_AGENT, loadAgents, type AgentModel } from '@/lib/data/agents'
import { readData, type DrawCall, type GloveItem, type Paint, type RollPlan, type Side, type WeaponItem } from '@/lib/data/catalog'
import { WeaponComposite, type LoadTexture } from '@/lib/materials/composite'
import { GloveFinish, gloveFinishes } from '@/lib/materials/glove'
import { gameNormalScale } from '@/lib/materials/normal-map'
import { WeaponFinish } from '@/lib/materials/weapon'
import { adoptAncestors, anchorTorsoToArms, SkinnedGeometry, type ArmsSkeleton, type RigPart, type WeaponRig } from '@/lib/viewer/firstperson'
import { hiddenPart, LOOSE_PIECES, nameDrawCalls, removeDetachedIslands, trianglesOnSide } from '@/lib/viewer/geometry'
import { prolongerBras } from '@/lib/viewer/prolongement'
import type { TextureSource } from '@/lib/viewer/textures'

export interface LoadSink {
  finishes: (WeaponFinish | GloveFinish)[]
  pending: Promise<unknown>[]
  disposables: (() => void)[]
  hands: { side: Side; mesh: THREE.Object3D }[]
}

export interface GloveArms {
  parts: SkinnedGeometry[]
  armCall?: DrawCall
  group?: 'viewmodel' | 'worldmodel'
}

export class ModelLoader {
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    readonly textures: TextureSource,
    readonly gltf: GLTFLoader,
    private readonly sink: LoadSink,
  ) {}

  disposeLater(dispose: () => void): void {
    this.sink.disposables.push(dispose)
  }

  async armsSkeleton({ model }: GloveItem): Promise<ArmsSkeleton> {
    const own = await readData<Record<string, ArmsSkeleton>>('firstperson/arms_models.json')
    const wanted = dataPath(model).replace(/\.glb$/, '.vmdl')
    return own[wanted] ?? readData<ArmsSkeleton>('firstperson/arms.json')
  }

  async firstPersonArms(agentId: string, glove: GloveItem | null, parts: RigPart[]): Promise<THREE.Object3D> {
    const [arms, { agents, models }] = await Promise.all([glove ? this.armsSkeleton(glove) : null, loadAgents()])
    const agent = models[(agents.find(({ id }) => id === agentId) ?? agents.find(({ id }) => id === DEFAULT_AGENT)!).model]
    const root = new THREE.Group()
    const agentParts: RigPart[] = []
    const geometries: SkinnedGeometry[] = []
    const armCalls = agent.drawCalls.firstperson_default_gloves_arms ?? []
    const armCall = armCalls.find((c) => /bare_arm/.test(c.material)) ?? armCalls[0]
    const [agentRoot, gloveRoot] = await Promise.all([
      this.agentArms(agent, agentParts, !glove),
      glove ? this.gloves(glove, { parts: geometries, armCall }) : null,
    ])
    root.add(agentRoot)
    parts.push(...agentParts)
    if (glove && gloveRoot) {
      root.add(gloveRoot)
      parts.push({ skeleton: { ...adoptAncestors(arms!, agent.skeleton), twists: agent.skeleton.twists }, geometries })
    }
    return root
  }

  private async agentArms(agent: AgentModel, parts: RigPart[], defaultGloves: boolean): Promise<THREE.Object3D> {
    const geometries: SkinnedGeometry[] = []
    parts.push({ skeleton: agent.skeleton, geometries })
    const scene = (await this.gltf.loadAsync(GAME_ROOT + agent.glb)).scene
    scene.updateMatrixWorld(true)
    const root = new THREE.Group()
    for (const [group, calls] of Object.entries(agent.drawCalls)) {
      if (group !== 'firstperson_sleeves' && !defaultGloves) continue
      const meshes: THREE.Mesh[] = []
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh && (o.name.endsWith(group) || o.parent?.name.endsWith(group))) meshes.push(o)
      })
      meshes.forEach((o, i) => {
        const call = calls[i] ?? calls[0]
        const g = prolongerBras(o.geometry.toNonIndexed().applyMatrix4(o.matrixWorld))
        anchorTorsoToArms(g, agent.skeleton)
        geometries.push(new SkinnedGeometry(g))
        const material = call ? this.plainMaterial(call) : new THREE.MeshStandardMaterial()
        root.add(new THREE.Mesh(g, material))
      })
    }
    return root
  }

  plainMaterial(call: DrawCall): THREE.Material {
    const character = call.shader === 'csgo_character.vfx'
    const m = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 1, normalScale: gameNormalScale(), name: call.material.split('/').pop() })
    if (call.tint) m.color.setRGB(call.tint[0], call.tint[1], call.tint[2], THREE.SRGBColorSpace)
    const t = this.textures
    const set = (key: 'map' | 'normalMap' | 'roughnessMap' | 'aoMap', path: string | null | undefined, srgb: boolean) => {
      if (!path) return
      this.sink.pending.push(t.load(GAME_ROOT + path, srgb).then((tex) => { m[key] = tex; if (key === 'roughnessMap') m.metalnessMap = tex; m.needsUpdate = true }).catch(() => {}))
    }
    m.onBeforeCompile = (shader) => {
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
    m.customProgramCacheKey = () => (character ? 'character' : 'plain')
    set('map', call.color, true)
    set('normalMap', call.normal, false)
    set('roughnessMap', call.rough, false)
    set('aoMap', call.ao, false)
    this.sink.disposables.push(() => m.dispose())
    return m
  }

  private readonly texture: LoadTexture = (path, srgb, wrap) => (path.endsWith('.exr') ? this.textures.exr(path) : this.textures.load(path, srgb, wrap))

  private async weaponFinish(paint: Paint, plan: RollPlan): Promise<WeaponFinish> {
    const [composite, normal, glitter] = await Promise.all([
      WeaponComposite.create(this.renderer, paint.passes, this.texture),
      paint.normal ? this.texture(paint.normal, false) : null,
      paint.glitter ? this.texture(paint.glitter, false) : null,
    ])
    const finish = new WeaponFinish(paint, plan, composite, normal, glitter)
    this.sink.finishes.push(finish)
    return finish
  }

  async rigWeapon(item: WeaponItem, root: THREE.Object3D): Promise<void> {
    const skeletons = await readData<Record<string, ArmsSkeleton>>('firstperson/weapon_skeletons.json')
    const key = dataPath(item.model)
    const skeleton = skeletons[key]
    if (!skeleton) return
    root.updateMatrixWorld(true)
    const geometries: SkinnedGeometry[] = []
    let world: THREE.Matrix4 | null = null
    root.traverse((o) => {
      if (o instanceof THREE.Mesh && /holster/.test(o.name + (o.parent?.name ?? ''))) o.visible = false
      if (!(o instanceof THREE.Mesh) || !o.visible || !o.geometry.getAttribute('skinIndex')) return
      o.geometry = o.geometry.toNonIndexed().applyMatrix4(o.matrixWorld)
      world ??= o.matrixWorld.clone()
      o.matrix.identity()
      o.matrixAutoUpdate = false
      geometries.push(new SkinnedGeometry(o.geometry))
    })
    root.userData.rig = { skeleton, geometries, world, model: key } satisfies WeaponRig
  }

  async weapon(item: WeaponItem): Promise<THREE.Object3D> {
    const model = this.gltf.loadAsync(item.model)
    model.catch(() => {})
    const materials = new Map<string, THREE.Material>()
    for (const [material, paint] of Object.entries(item.paints)) materials.set(material, (await this.weaponFinish(paint, item.rollPlan)).material)
    const root = (await model).scene
    nameDrawCalls(root, item.drawCalls)
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      const { mesh, call } = (o.userData.drawCall ?? {}) as { mesh?: string; call?: DrawCall }
      if (mesh !== item.mesh || !call || hiddenPart(item, mesh, call)) { o.visible = false; return }
      if (mesh === 'body_hd' && LOOSE_PIECES.test(item.id)) removeDetachedIslands(o.geometry)
      o.material = materials.get(call.material) ?? this.plainMaterial(call)
    })
    return root
  }

  async gloves(item: GloveItem, fp?: GloveArms): Promise<THREE.Object3D> {
    const model = this.gltf.loadAsync(item.model)
    model.catch(() => {})
    const finishes = await gloveFinishes(this.renderer, item, this.texture)
    this.sink.finishes.push(finishes.left, finishes.right)
    const scene = (await model).scene
    nameDrawCalls(scene, item.drawCalls)
    scene.updateMatrixWorld(true)
    const group = fp?.group ?? 'viewmodel'
    const pieces: { side: Side | null; geometry: THREE.BufferGeometry; call?: DrawCall }[] = []
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !(o.parent?.name + ' ' + o.name).includes(group)) return
      const name = (o.material as THREE.Material).name
      const side = (/glove_\w+_(left|right)$/.exec(name)?.[1] ?? null) as Side | null
      const arm = !!fp && name.startsWith('bare_arm')
      if (!side && !arm) return
      const geometry = o.geometry.toNonIndexed().applyMatrix4(o.matrixWorld)
      pieces.push({ side, geometry: arm ? prolongerBras(geometry) : geometry, call: o.userData.drawCall?.call })
    })
    if (!pieces.some(({ side }) => side)) throw new Error('No glove meshes in ' + item.model)
    const root = new THREE.Group()
    if (fp) {
      const arms = new Map<DrawCall | undefined, THREE.Material>()
      const armMaterial = (call: DrawCall | undefined) => {
        if (!arms.has(call)) arms.set(call, call ? this.plainMaterial(call) : new THREE.MeshStandardMaterial())
        return arms.get(call)!
      }
      for (const { side, geometry, call } of pieces) for (const sign of [1, -1] as const) {
        const half = trianglesOnSide(geometry, sign)
        if (!half) continue
        fp.parts.push(new SkinnedGeometry(half))
        root.add(new THREE.Mesh(half, side ? finishes[side].material : armMaterial(fp.armCall ?? call)))
      }
      return root
    }
    ;(['left', 'right'] as const).forEach((side, i) => {
      const hand = new THREE.Group()
      for (const piece of pieces) {
        const half = trianglesOnSide(piece.geometry, side === 'left' ? 1 : -1)
        if (half) hand.add(new THREE.Mesh(half, finishes[piece.side!].material))
      }
      if (!hand.children.length) return
      const box = new THREE.Box3().setFromObject(hand)
      const c = box.getCenter(new THREE.Vector3())
      for (const child of hand.children) (child as THREE.Mesh).geometry.translate(-c.x, -c.y, -c.z)
      this.sink.hands.push({ side, mesh: hand })
      const slot = new THREE.Group()
      slot.add(hand)
      slot.position.x = (i - 0.5) * box.getSize(new THREE.Vector3()).x * 1.35
      root.add(slot)
    })
    return root
  }
}
