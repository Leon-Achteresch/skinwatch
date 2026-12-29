import * as THREE from 'three'
import { GAME_ROOT } from '@/lib/asset-layout'
import { loadAgents } from '@/lib/data/agents'
import { readData, type GloveItem, type WeaponItem } from '@/lib/data/catalog'
import { adoptAncestors, poseRig, samplePose, SkinnedGeometry, type InspectClip, type RigPart, type WeaponBind } from '@/lib/viewer/firstperson'
import type { ModelLoader } from '@/lib/viewer/model-loader'

export async function loadAgent(loader: ModelLoader, id: string, glove: GloveItem | null, weapon: WeaponItem | null): Promise<{ root: THREE.Object3D; held: THREE.Object3D | null; animate(now: number): void }> {
  const { agents, models } = await loadAgents()
  const { model: key, team } = agents.find((agent) => agent.id === id)!
  const model = models[key]
  const weaponName = weapon?.id.split('|')[0] ?? 'weapon_ak47'
  const poses = await readData<Record<string, Record<string, string>>>('agentposes/index.json')
  const [{ scene }, clip, binds, arms] = await Promise.all([
    loader.gltf.loadAsync(GAME_ROOT + model.body),
    readData<InspectClip>('agentposes/' + poses[team][weaponName]),
    readData<Record<string, WeaponBind>>('firstperson/weapon_binds.json'),
    glove && loader.armsSkeleton(glove),
  ])
  const root = new THREE.Group()
  scene.updateMatrixWorld(true)
  const body: SkinnedGeometry[] = []
  for (const [group, calls] of Object.entries(model.drawCalls)) {
    if (!group.startsWith('thirdperson_') || (glove && group === 'thirdperson_default_gloves')) continue
    const meshes: THREE.Mesh[] = []
    scene.traverse((node) => {
      if (node instanceof THREE.Mesh && (node.name.endsWith(group) || node.parent?.name.endsWith(group))) meshes.push(node)
    })
    meshes.forEach((mesh, i) => {
      const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
      if (geometry.getAttribute('skinIndex')) body.push(new SkinnedGeometry(geometry))
      root.add(new THREE.Mesh(geometry, loader.plainMaterial(calls[i] ?? calls[0])))
    })
  }
  const parts: RigPart[] = [{ skeleton: model.skeleton, geometries: body }]
  const held = weapon && (await loader.weapon(weapon))
  if (held) {
    await loader.rigWeapon(weapon, held)
    held.matrixAutoUpdate = false
    root.add(held)
  }
  if (glove && arms) {
    const geometries: SkinnedGeometry[] = []
    root.add(await loader.gloves(glove, { parts: geometries, group: 'worldmodel' }))
    parts.push({ skeleton: { ...adoptAncestors(arms, model.skeleton), twists: model.skeleton.twists }, geometries })
  }
  const start = performance.now()
  return { root, held, animate: (now) => poseRig(parts, samplePose(clip, ((now - start) / 1000) % clip.duration), held, binds[weaponName]) }
}
