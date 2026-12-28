import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { extract } from './lib/extract.mjs'
import { VIEWER_DATA, WORK } from './lib/paths.mjs'

const MENU = 'animation/anims/ui_anims/main_menu'
const PISTOLS = ['glock', 'usp_silencer', 'hkp2000', 'p250', 'fiveseven', 'tec9', 'cz75a', 'deagle', 'taser']
const SMGS = ['mp7', 'mp5sd', 'mp9', 'mac10', 'ump45']
const POSES = {
  t: {
    rifle: 'rifle02_idle', pistol: 'pistol_idle', smg: 'mp7_idle', knife: 'knife_idle', knife_push: 'pushknife_idle',
    awp: 'rifle02_idle_awp_galil', galilar: 'rifle02_idle_awp_galil', g3sg1: 'rifle02_idle_g3sg', p90: 'p90_idle', bizon: 'bizon_idle', ump45: 'ump45_idle',
    m249: 'm249_idle', negev: 'negev_idle', nova: 'shotgun_idle', sawedoff: 'shotgun_idle', mag7: 'shotgun_idle', xm1014: 'xm1014_idle',
    elite: 'elite_idle', revolver: 'revolver_idle',
  },
  ct: {
    rifle: 'rifle_idle_handrepo_m4', pistol: 'pistol01_idle', smg: 'mp7_idle', knife: 'knife_idle', knife_push: 'pushknife_idle',
    awp: 'rifle_awp_idle', aug: 'rifle_idle_handrepo_aug', scar20: 'rifle_scar_idle', ssg08: 'rifle_ssg08_idle', famas: 'famas_idle', p90: 'p90_idle', bizon: 'p90_idle',
    m249: 'm249_idle', negev: 'negev_idle', nova: 'nova_idle', sawedoff: 'nova_idle', mag7: 'mag7_idle', xm1014: 'xm1014_idle',
    elite: 'elite_idle', revolver: 'revolver_idle',
  },
}

const kindOf = (name) => (PISTOLS.includes(name) ? 'pistol' : SMGS.includes(name) ? 'smg' : /^(knife|bayonet)/.test(name) ? 'knife' : 'rifle')
const workFile = (clip) => path.join(WORK, 'files', clip.replace(/\.vnmclip$/, '.json'))

const { items } = JSON.parse(readFileSync(path.join(VIEWER_DATA, 'index.json'), 'utf8'))
const index = { t: {}, ct: {} }
const clips = new Set()
for (const [team, poses] of Object.entries(POSES)) for (const item of Object.keys(items).filter((id) => id.startsWith('weapon_'))) {
  const name = item.slice('weapon_'.length)
  const clip = `${MENU}/${team}/${team}_main_menu_${poses[name] ?? poses[kindOf(name)]}.vnmclip`
  clips.add(clip)
  index[team][item] = `${path.basename(clip, '.vnmclip')}.json`
}

const results = extract([...clips].map((clip) => ({ kind: 'clip', path: clip, out: workFile(clip) })), path.join(WORK, 'jobs-agentposes'))
const failed = [...results.values()].filter(({ error }) => error)
if (failed.length) throw new Error(failed.map(({ path: clip, error }) => `${clip}: ${error}`).join('\n'))

const folder = path.join(VIEWER_DATA, 'agentposes')
mkdirSync(folder, { recursive: true })
for (const clip of clips) {
  const { duration, frames, bones, parents, tracks, secondary = [] } = JSON.parse(readFileSync(workFile(clip), 'utf8'))
  const weapon = secondary.find(({ skeletonName }) => /skeletons\/weapons\//.test(skeletonName))
  const name = path.basename(clip, '.vnmclip')
  writeFileSync(path.join(folder, `${name}.json`), JSON.stringify({
    clip: name, duration, frames, viewmodel: { bones, parents, tracks },
    ...(weapon && { weapon: { bones: weapon.bones, parents: weapon.parents, tracks: weapon.tracks, skeleton: weapon.skeletonName } }),
  }))
}
writeFileSync(path.join(folder, 'index.json'), JSON.stringify(index))
console.log(`${clips.size} Posen für ${Object.keys(index.t).length} Waffen und Messer`)
