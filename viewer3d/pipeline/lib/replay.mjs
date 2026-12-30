import path from 'node:path'
import { WEAPONS } from './clips.mjs'

const VIEW = 'animation/anims/viewmodel/'
const BODY = 'animation/anims/world/'
const NOT_PLAYED = /lookat|^ui_|reload\d?_silent|silencer_(at|de)tach|fidget|_anims_|chamber_position|bullet_hide|\+non_additive/

export const GEAR = ['weapon_knife', 'weapon_knife_t', 'weapon_hegrenade', 'weapon_flashbang', 'weapon_smokegrenade', 'weapon_molotov', 'weapon_incgrenade', 'weapon_decoy', 'weapon_c4']
export const BASE_AGENTS = [
  { name: 'customplayer_ct_map_based', index: 5037, model_player: 'agents/models/ctm_sas/ctm_sas.vmdl', team: 'ct' },
  { name: 'customplayer_t_map_based', index: 5036, model_player: 'agents/models/tm_phoenix/tm_phoenix.vmdl', team: 't' },
]

const HELD = {
  weapon_knife: ['knife/_default_knife', 'knife'], weapon_knife_t: ['knife/knife_default_t', 'default_t'], weapon_c4: ['equipment/c4', 'c4'],
  weapon_hegrenade: ['grenade/grenade_hegrenade', 'hegrenade'], weapon_flashbang: ['grenade/grenade_flashbang', 'flashbang'], weapon_smokegrenade: ['grenade/grenade_smokegrenade', 'smoke'],
  weapon_molotov: ['grenade/grenade_molotov', 'molotov'], weapon_incgrenade: ['grenade/grenade_incendiary', 'incendiary'], weapon_decoy: ['grenade/_default_grenade', 'grenade'],
}

const inFolder = (files, folder) => [...files.keys()].filter((file) => file.startsWith(`${folder}/`) && file.endsWith('.vnmclip_c')).map((file) => file.slice(0, -2))
const shortName = (file, end) => path.posix.basename(file, '.vnmclip').replace(new RegExp(`_+${end}(?=_|$)`), '').replace(/_+/g, '_')

export function viewClips(files, name, model) {
  const folder = path.posix.basename(path.posix.dirname(model))
  const [dir, end] = HELD[name] ?? WEAPONS[name] ?? [`knife/${folder}`, folder.replace(/^knife_/, '')]
  return inFolder(files, VIEW + dir).filter((file) => !NOT_PLAYED.test(path.posix.basename(file))).map((file) => [shortName(file, end), file])
}

const SETS = ['rifle', 'pistol', 'knife']
const MOVES = /^(idle(_crouch)?|(run|walk|crouch)_(n|ne|e|se|s|sw|w|nw)|(inair|jump)(_crouch)?_(stand|n|e|s|w)|ladder_facing_(fast|crouch)|turn_(left|right)_loop_90(_crouch)?|(frontswing(_b)?|frontstab|backstab(_overhead)?)(_crouching)?)$/
const SHARED = /^(breathing|death_(?!lowviolence)\w+|flashed(_crouch)?|flinch_(arm|chest|head|leg|stomach)(_left|_right|_rear)?|jump_additive(_crouch)?_(start|land)|defuse(_crouch)?_(enter|loop)_(rifle|pistol|knife))$/
const NOT_WORN = /_silent$|\+non_additive|^turn_|^silencer_/
const FAR = { weapon_glock: 'pistol/pistol_glock', weapon_scar20: 'rifle/rifle_scar', weapon_m4a1_silencer: 'rifle/rifle_m4a1_silencer', weapon_usp_silencer: 'pistol/pistol_usp' }
const CARRIED = {
  weapon_knife: ['knife/default_ct'], weapon_knife_t: ['knife/default_t'], weapon_c4: ['equipment/c4'], weapon_molotov: ['grenade/grenade_molotov', 'grenade/_default_grenade'],
  weapon_incgrenade: ['grenade/grenade_molotov', 'grenade/_default_grenade'], weapon_hegrenade: ['grenade/_default_grenade'], weapon_flashbang: ['grenade/_default_grenade'],
  weapon_smokegrenade: ['grenade/_default_grenade'], weapon_decoy: ['grenade/_default_grenade'],
}

const titleOf = (file) => path.posix.basename(file, '.vnmclip')

export function sharedEnds(names) {
  const counts = new Map()
  for (const name of names) {
    const end = name.slice(name.lastIndexOf('_') + 1)
    counts.set(end, (counts.get(end) ?? 0) + 1)
  }
  return ['default_ct', 'default_t', ...SETS, 'grenade', ...[...counts].filter(([end, count]) => count > 1 && end !== 'crouch').map(([end]) => end)]
}

function named(files) {
  const kept = files.filter((file) => !NOT_WORN.test(titleOf(file)))
  const ends = sharedEnds(kept.map(titleOf)).join('|')
  return kept.map((file) => [shortName(file, `(${ends})`), file])
}

export function bodyClips(files, name, model) {
  const folder = path.posix.basename(path.posix.dirname(model))
  const dirs = CARRIED[name] ?? [FAR[name] ?? WEAPONS[name]?.[0] ?? `knife/${folder}`]
  const seen = new Set()
  return dirs.flatMap((dir) => named(inFolder(files, BODY + dir))).filter(([short]) => !seen.has(short) && seen.add(short))
}

export function moveClips(files) {
  const sets = SETS.map((set) => [set, named(inFolder(files, `${BODY}${set}/_default_${set}`)).filter(([short]) => MOVES.test(short))])
  const shared = inFolder(files, `${BODY}shared`).map((file) => [titleOf(file), file]).filter(([short]) => SHARED.test(short))
  return [...sets, ['shared', shared]]
}
