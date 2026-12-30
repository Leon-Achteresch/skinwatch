import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { PIN, catalogFile } from './lib/catalog.mjs'
import { DOTNET_ROOT, PAK01, SHADERS_VPK } from './lib/extract.mjs'
import { SOURCE, TOOLS, WORK } from './lib/paths.mjs'
import { readVpk } from './lib/vpk.mjs'

const MANIFEST = '2937179926468589707'
const TOOL = path.join(TOOLS, 'depot-downloader/DepotDownloader')
const INSIDE_INDEX = 0x7fff
const SHADERS = /^shaders\/vfx\/csgo_custom(weapon|glove)_vulkan_50_/
const FIRST = [
  /^scripts\/items\/items_game\.txt$/,
  /^resource\/csgo_english\.txt$/,
  /\.vcompmat_c$|stat_?trak/i,
  /^(weapons|gloves|agents|characters|workshop|items\/assets\/paintkits|materials\/models\/weapons)\/.*(\.(vmat|vmdl|vmesh|vmorf|vphys|vseq|vanim|vagrp|vdata)|_vmorf\.vtex)_c$/,
  /^particles\/(unified_weapon_fx|weapons\/cs_weapon_fx|inferno_fx)\/.*\.vpcf_c$/,
  /^animation\/(anims\/viewmodel|anims\/world|anims\/ui_anims\/main_menu|graphs\/viewmodel|graphs\/worldmodel|skeletons)\//,
]

function download(files, ranges) {
  mkdirSync(WORK, { recursive: true })
  const [list, rangeFile, log] = ['download.txt', 'download.json', 'download.log'].map((name) => path.join(WORK, name))
  writeFileSync(list, files.join('\n') + '\n')
  if (ranges) writeFileSync(rangeFile, JSON.stringify(ranges))
  const output = openSync(log, 'w')
  const { status } = spawnSync(TOOL, ['-app', '730', '-depot', '2347770', '-manifest', MANIFEST, '-filelist', list, '-dir', SOURCE, '-max-downloads', '24'], {
    stdio: ['ignore', output, output],
    env: { ...process.env, DOTNET_ROOT, ...(ranges && { CHUNK_RANGES: rangeFile }) },
  })
  if (status !== 0) throw new Error(`Der Download brach ab, siehe ${log}`)
}

function downloadParts(vpks) {
  const ranges = {}
  let bytes = 0
  for (const [vpk, isWanted] of vpks) for (const { path: name, archive, offset, length } of readVpk(vpk)) {
    if (!length || archive === INSIDE_INDEX || !isWanted(name)) continue
    const part = path.relative(SOURCE, vpk).replace(/dir(?=\.vpk$)/, String(archive).padStart(3, '0'))
    ;(ranges[part] ??= []).push([offset, offset + length])
    bytes += length
  }
  console.log(`${(bytes / 1e9).toFixed(2)} GB aus ${Object.keys(ranges).length} Archiven`)
  download(Object.keys(ranges), ranges)
}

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
