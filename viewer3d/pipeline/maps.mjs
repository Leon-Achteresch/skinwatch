import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import { DELIVERY, TOOLS } from './lib/paths.mjs'

const RELEASE = 'https://github.com/pnxenopoulos/awpy-data/releases/download/awpy-data-2000955'
const FILES = {
  'geometry.zip': 'd24bb0ec592bf188eaedbe8d6d370f034a0bf489b4648e3d4f597c5263659db1',
  'images.zip': 'dfd1a8439ae26a1f90d41587edd615bbeb3921a1934a2d6f2b1f54ad7204e3cc',
  'map_data.json': 'a5b5a86e49ccbac870c37892d8c94e985154a397c5c8c0bbe1e24d15b498f3c7',
}
const CWEBP = process.env.CWEBP ?? 'cwebp'

const work = path.join(TOOLS, 'maps')
const target = path.join(DELIVERY, 'maps')
mkdirSync(work, { recursive: true })
mkdirSync(target, { recursive: true })

for (const [name, sum] of Object.entries(FILES)) {
  const file = path.join(work, name)
  if (!existsSync(file)) {
    const response = await fetch(`${RELEASE}/${name}`)
    if (!response.ok) throw new Error(`${name}: ${response.status}`)
    writeFileSync(file, Buffer.from(await response.arrayBuffer()))
  }
  const found = createHash('sha256').update(readFileSync(file)).digest('hex')
  if (found !== sum) throw new Error(`${name} hat eine falsche Prüfsumme`)
}
for (const name of ['geometry.zip', 'images.zip']) {
  execFileSync('unzip', ['-qoj', path.join(work, name), '-d', path.join(work, name.replace('.zip', ''))])
}

const data = JSON.parse(readFileSync(path.join(work, 'map_data.json'), 'utf8'))
const maps = {}
for (const file of readdirSync(path.join(work, 'geometry')).filter((name) => name.endsWith('.mesh'))) {
  const map = file.replace('.mesh', '')
  const mesh = readFileSync(path.join(work, 'geometry', file))
  writeFileSync(path.join(target, file), mesh)
  const params = { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: mesh.length }
  writeFileSync(path.join(target, `${file}.br`), brotliCompressSync(mesh, { params }))
  const known = data[map]
  const pictures = [map, `${map}_lower`].filter((name) => existsSync(path.join(work, 'images', `${name}.png`)))
  for (const name of pictures) {
    execFileSync(CWEBP, ['-quiet', '-q', '88', path.join(work, 'images', `${name}.png`), '-o', path.join(target, `${name}.webp`)])
  }
  if (!known || !pictures.length) continue
  const below = known.verticalsections?.lower?.AltitudeMax
  maps[map] = { x: known.pos_x, y: known.pos_y, scale: known.scale, below: pictures.length > 1 && below ? Number(below) : null }
}
writeFileSync(path.join(target, 'maps.json'), JSON.stringify(maps))
console.log(`${Object.keys(maps).length} Karten liegen in ${target}`)
