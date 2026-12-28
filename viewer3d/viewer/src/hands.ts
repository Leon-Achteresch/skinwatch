import * as THREE from 'three'
import { readData, type GloveItem, type WeaponItem } from '@/lib/data/catalog'
import { boucleDeRepos, poseDuClip } from '@/lib/viewer/armes-en-main'
import { Enchainement, PASSAGE } from '@/lib/viewer/enchainement'
import { poseRig, samplePose, type InspectClip, type RigPart, type ViewmodelPose, type WeaponBind } from '@/lib/viewer/firstperson'
import type { ModelLoader } from '@/lib/viewer/model-loader'

const INCH = 0.0254
const OFFSET = new THREE.Vector3(-0.75, 2, -1).multiplyScalar(INCH)
const GAME_FOV = 54

const read = <T>(file: string) => readData<T>('firstperson/' + file)

const clipOf = async (index: string, folder: string, name: string): Promise<InspectClip | null> => {
  const file = (await read<Record<string, string>>(index))[name]
  return file ? read<InspectClip>(folder + file) : null
}

export function handsFov(aspect: number): number {
  const tan = Math.tan(THREE.MathUtils.degToRad(GAME_FOV / 2)) * (3 / 4) * Math.max(1, 16 / 9 / aspect)
  return THREE.MathUtils.radToDeg(2 * Math.atan(tan))
}

export async function loadHands(loader: ModelLoader, item: WeaponItem, glove: GloveItem | null, agent: string) {
  const name = item.id.split('|')[0]
  const file = (await read<Record<string, string>>('index.json'))[name]
  if (!file) throw new Error('No first-person pose for ' + name)
  const parts: RigPart[] = []
  const [arms, weapon, rest, binds, loop, draw, look] = await Promise.all([
    loader.firstPersonArms(agent, glove, parts),
    loader.weapon(item),
    read<ViewmodelPose>(file),
    read<Record<string, WeaponBind>>('weapon_binds.json'),
    clipOf('idle_index.json', 'idle/', file).then(boucleDeRepos),
    clipOf('draw_index.json', 'draw/', name),
    clipOf('inspect_index.json', 'inspect/', name),
  ])
  await loader.rigWeapon(item, weapon)
  weapon.matrixAutoUpdate = false
  const root = new THREE.Group()
  root.position.copy(OFFSET)
  root.add(arms, weapon)

  const knife = /knife|bayonet/.test(name)
  const blend = new Enchainement()
  let playing: { clip: InspectClip; since: number } | null = null
  const play = (clip: InspectClip | null, now: number, passage: number) => {
    if (!clip) return
    blend.commencer(now, passage)
    playing = { clip, since: now }
  }
  play(draw, performance.now(), PASSAGE.sortie)
  return {
    root,
    weapon,
    inspect: () => play(look, performance.now(), PASSAGE.inspect),
    animate(now: number) {
      if (playing && now - playing.since >= playing.clip.duration * 1000) {
        playing = null
        blend.commencer(now, PASSAGE.repos)
      }
      const pose = playing ? poseDuClip(playing.clip, Math.max(0, now - playing.since) / 1000, rest)
        : loop ? samplePose(loop, (now / 1000) % loop.duration) : rest
      poseRig(parts, blend.poser(pose, now, knife), weapon, binds[name])
    },
  }
}
