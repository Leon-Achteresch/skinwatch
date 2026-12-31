import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { PIN, catalogFile } from './lib/catalog.mjs'
import { download, downloadParts } from './lib/depot.mjs'
import { PAK01, SHADERS_VPK } from './lib/extract.mjs'
import { SOURCE } from './lib/paths.mjs'

const SHADERS = /^shaders\/vfx\/csgo_custom(weapon|glove)_vulkan_50_/
const FIRST = [
  /^scripts\/items\/items_game\.txt$/,
  /^resource\/csgo_english\.txt$/,
  /\.vcompmat_c$|stat_?trak/i,
  /^(weapons|gloves|agents|characters|workshop|items\/assets\/paintkits|materials\/models\/weapons)\/.*(\.(vmat|vmdl|vmesh|vmorf|vphys|vseq|vanim|vagrp|vdata)|_vmorf\.vtex)_c$/,
  /^particles\/(unified_weapon_fx|weapons\/cs_weapon_fx|inferno_fx)\/.*\.vpcf_c$/,
  /^animation\/(anims\/viewmodel|anims\/world|anims\/ui_anims\/main_menu|graphs\/viewmodel|graphs\/worldmodel|skeletons)\//,
]

const [plan] = process.argv.slice(2)
if (plan) {
  const wanted = new Set(readFileSync(plan, 'utf8').split('\n'))
  downloadParts([[PAK01, (name) => wanted.has(name)]])
} else {
  for (const name of PIN.files.filter((each) => !existsSync(catalogFile(each)))) {
    const url = `https://raw.githubusercontent.com/${PIN.repo}/${PIN.commit}/public/api/en/${name}`
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${url}: ${response.status}`)
    const text = JSON.stringify(await response.json())
    mkdirSync(path.dirname(catalogFile(name)), { recursive: true })
    writeFileSync(catalogFile(name), text)
  }
  download([PAK01, SHADERS_VPK].map((file) => path.relative(SOURCE, file)))
  downloadParts([[PAK01, (name) => FIRST.some((pattern) => pattern.test(name))], [SHADERS_VPK, (name) => SHADERS.test(name)]])
}
