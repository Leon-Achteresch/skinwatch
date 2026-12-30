import path from 'node:path'

const ROOT = 'animation/anims/viewmodel/'
export const WEAPONS = {
  weapon_ak47: ['rifle/rifle_ak', 'ak'], weapon_aug: ['rifle/rifle_aug', 'aug'], weapon_awp: ['rifle/rifle_awp', 'awp'], weapon_bizon: ['rifle/rifle_bizon', 'bizon'],
  weapon_cz75a: ['pistol/pistol_cz75a', 'cz75a'], weapon_deagle: ['pistol/pistol_deagle', 'deagle'], weapon_elite: ['pistol/pistol_elite', 'elite'], weapon_famas: ['rifle/rifle_famas', 'famas'],
  weapon_fiveseven: ['pistol/pistol_fiveseven', 'fiveseven'], weapon_g3sg1: ['rifle/rifle_g3sg1', 'g3sg1'], weapon_galilar: ['rifle/rifle_galilar', 'galilar'], weapon_glock: ['pistol/pistol_glock18', 'glock'],
  weapon_hkp2000: ['pistol/pistol_hkp2000', 'hkp'], weapon_m249: ['rifle/rifle_m249', 'm249'], weapon_m4a1: ['rifle/rifle_m4a4', 'm4a4'], weapon_m4a1_silencer: ['rifle/_default_rifle', 'rifle'],
  weapon_mac10: ['rifle/rifle_mac10', 'mac10'], weapon_mag7: ['rifle/rifle_mag7', 'mag7'], weapon_mp5sd: ['rifle/rifle_mp5sd', 'mp5sd'], weapon_mp7: ['rifle/rifle_mp7', 'mp7'], weapon_mp9: ['rifle/rifle_mp9', 'mp9'],
  weapon_negev: ['rifle/rifle_negev', 'negev'], weapon_nova: ['rifle/rifle_nova', 'nova'], weapon_p250: ['pistol/pistol_p250', 'p250'], weapon_p90: ['rifle/rifle_p90', 'p90'], weapon_revolver: ['pistol/pistol_revolver', 'revolver'],
  weapon_sawedoff: ['rifle/rifle_sawedoff', 'sawedoff'], weapon_scar20: ['rifle/rifle_scar20', 'scar20'], weapon_sg556: ['rifle/rifle_sg556', 'sg556'], weapon_ssg08: ['rifle/rifle_ssg08', 'ssg08'], weapon_taser: ['pistol/pistol_taser', 'taser'],
  weapon_tec9: ['pistol/pistol_tec9', 'tec9'], weapon_ump45: ['rifle/rifle_ump45', 'ump45'], weapon_usp_silencer: ['pistol/_default_pistol', 'pistol'], weapon_xm1014: ['rifle/rifle_xm1014', 'xm1014'],
}

const pick = (files, dir, names) => names.map((name) => `${dir}${name}.vnmclip`).find((file) => files.has(file + '_c')) ?? null

export function heldClips(files, { name, model_player: model }, isKnife) {
  const folder = path.posix.basename(path.posix.dirname(model))
  const [dir, end] = isKnife ? [`knife/${folder}`, folder.replace(/^knife_/, '')] : WEAPONS[name] ?? []
  if (!dir) return null
  const from = `${ROOT}${dir}/`
  const idle = pick(files, from, isKnife ? [`idle1_${end}`, `idle_${end}`] : [`idle_${end}`, `idle1_${end}`])
  return idle && {
    idle,
    inspect: pick(files, from, [`lookat01_${end}`]),
    draw: pick(files, from, isKnife ? [`draw_${end}`, `draw1_${end}`, `deploy_${end}`] : [`draw_silenced_${end}`, `draw_${end}`, `draw1_${end}`]),
  }
}

export function gloveClips(files) {
  const gloves = [...files.keys()].filter((file) => file.startsWith(ROOT) && file.endsWith('.vnmclip_c') && /glove/i.test(file)).map((file) => file.slice(0, -2))
  const named = (pattern) => gloves.find((file) => pattern.test(path.posix.basename(file)))
  const deploy = named(/deploy|draw/i)
  const look = gloves.find((file) => file !== deploy && /lookat|inspect|anim/i.test(path.posix.basename(file)))
  return deploy && look ? { gloves_deploy: deploy, gloves_anim: look } : null
}
