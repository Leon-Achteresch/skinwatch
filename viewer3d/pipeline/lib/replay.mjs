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
const shortName = (file, end) => path.posix.basename(file, '.vnmclip').replace(new RegExp(`_+${end}(?=_|$)`), '')

export function viewClips(files, name, model) {
  const folder = path.posix.basename(path.posix.dirname(model))
  const [dir, end] = HELD[name] ?? WEAPONS[name] ?? [`knife/${folder}`, folder.replace(/^knife_/, '')]
  return inFolder(files, VIEW + dir).filter((file) => !NOT_PLAYED.test(path.posix.basename(file))).map((file) => [shortName(file, end), file])
}
