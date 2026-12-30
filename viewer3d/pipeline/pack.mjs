import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { brotliCompress, constants as zlib } from 'node:zlib'
import { DELIVERY, GAME_ROOT, VIEWER_DATA, WORK, insideRoot } from './lib/paths.mjs'

const run = promisify(execFile)
const shrink = promisify(brotliCompress)
const CWEBP = process.env.CWEBP ?? 'cwebp'
const PARALLEL = Math.max(1, Number(process.env.PACK_JOBS ?? 3))
const PAGE = fileURLToPath(new URL('../viewer/dist', import.meta.url))
const LICENSE = fileURLToPath(new URL('../LICENSE', import.meta.url))
const NO_VERSION = 'data-version=""'
const HALVE = fileURLToPath(new URL('./lib/halve.mjs', import.meta.url))
const PAINT = ['-q', '90', '-m', '2', '-alpha_q', '100', '-exact']
const DATA = ['-lossless', '-near_lossless', '60', '-q', '50', '-m', '2', '-exact']
const SOFT = ['-q', '84', '-m', '4', '-alpha_q', '100', '-exact', '-sharp_yuv']
const SMALLER = [1024, 512]
const SHARP = /color|pattern|mask|overlay/i
const FULL = 4096, MAP = 2048, BODY = 1024, HANDY = 1024, SHELL = 256
const FIRST_PAINTED_STYLE = 6

const readJson = (file) => JSON.parse(readFileSync(path.join(VIEWER_DATA, file), 'utf8'))
const filesIn = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))

const pictures = new Map()
const others = new Set()
function use(file, name, isPaint, limit = SHARP.test(name) ? FULL : MAP) {
  if (typeof file !== 'string' || !/\.(png|exr|glb)$/.test(file)) return
  if (!file.endsWith('.png')) return others.add(file)
  const known = pictures.get(file)
  pictures.set(file, { paint: isPaint && (known?.paint ?? true), limit: Math.max(limit, known?.limit ?? 0) })
}
function useCall({ composite, ...call }, limit) {
  for (const [name, file] of [...Object.entries(call), ...Object.entries(composite ?? {})]) use(file, name, name === 'color', limit)
}
for (const file of readdirSync(path.join(VIEWER_DATA, 'items'))) {
  const { glb, meshes } = readJson(`items/${file}`)
  use(glb)
  Object.values(meshes).flat().forEach((call) => useCall(call))
}
for (const file of readdirSync(path.join(VIEWER_DATA, 'kits'))) {
  const { style, textures, passes = {}, materialLayers = [] } = readJson(`kits/${file}`)
  for (const layer of [{ textures }, ...Object.values(passes).flat(), ...materialLayers]) {
    for (const [name, each] of Object.entries(layer.textures ?? {})) use(each, name, name === 'g_tPattern' && style >= FIRST_PAINTED_STYLE)
  }
}
for (const { glb, drawCalls } of [...Object.values(readJson('stattrak.json')), ...(existsSync(path.join(VIEWER_DATA, 'nametag.json')) ? [readJson('nametag.json')] : [])]) {
  use(glb)
  drawCalls.forEach((call) => useCall(call))
}
if (existsSync(path.join(VIEWER_DATA, 'agents.json'))) for (const { glb, body, drawCalls } of Object.values(readJson('agents.json').models)) {
  use(glb)
  use(body)
  for (const [group, calls] of Object.entries(drawCalls)) calls.forEach((call) => useCall(call, group.startsWith('firstperson') ? undefined : BODY))
}

if (existsSync(path.join(VIEWER_DATA, 'replay/gear.json'))) {
  const { items, models } = readJson('replay/gear.json')
  for (const [id, { glb, meshes }] of Object.entries(items)) {
    use(glb)
    Object.values(meshes).flat().forEach((call) => useCall(call, id.startsWith('weapon_knife') ? undefined : HANDY))
  }
  for (const { glb, body, drawCalls } of Object.values(models)) {
    use(glb)
    use(body)
    for (const [group, calls] of Object.entries(drawCalls)) calls.forEach((call) => useCall(call, group.startsWith('firstperson') ? undefined : BODY))
  }
}

if (existsSync(path.join(VIEWER_DATA, 'replay/fire.json'))) {
  const { sheets, casings, ground, blast } = readJson('replay/fire.json')
  for (const { file } of [sheets, ground.sheets, blast.sheets].flatMap(Object.values)) use(file, 'color', true, MAP)
  for (const { glb, meshes } of Object.values(casings)) {
    use(glb)
    Object.values(meshes).flat().forEach((call) => useCall(call, SHELL))
  }
}

const wanted = new Set()
function target(file) {
  if (/[#?%\\]/.test(file)) throw new Error('not usable in an address: ' + file)
  wanted.add(file)
  const out = insideRoot(DELIVERY, path.join(DELIVERY, file))
  mkdirSync(path.dirname(out), { recursive: true })
  return out
}
const isFresh = (out, source) => existsSync(out) && statSync(out).mtimeMs >= statSync(source).mtimeMs

const memoryFile = path.join(WORK, 'pack.json')
const memory = existsSync(memoryFile) ? JSON.parse(readFileSync(memoryFile, 'utf8')) : {}
const scratch = path.join(WORK, 'pack')
mkdirSync(scratch, { recursive: true })
function longestSide(png) {
  const header = Buffer.alloc(24)
  const handle = openSync(png)
  readSync(handle, header)
  closeSync(handle)
  return Math.max(header.readUInt32BE(16), header.readUInt32BE(20))
}
async function toWebp([file, { paint, limit }]) {
  const png = path.join(GAME_ROOT, file)
  const name = file.replace(/\.png$/, '.webp')
  const out = target(`extracted/game/${name}`)
  const smaller = SMALLER.map((size) => [size, target(`extracted/${size}/${name}`)])
  const options = paint ? PAINT : DATA
  const settings = `${options.join(' ')} ${limit} ${SOFT.join(' ')} ${SMALLER}`
  if (memory[file] === settings && [out, ...smaller.map(([, small]) => small)].every((each) => isFresh(each, png))) return
  let source = png
  const shrunk = []
  const fit = async (most) => {
    if (longestSide(source) <= most) return
    const small = path.join(scratch, `${most}.${file.replaceAll('/', '.')}`)
    await run(process.execPath, [HALVE, source, small, String(most)])
    shrunk.push((source = small))
  }
  await fit(limit)
  await run(CWEBP, ['-quiet', ...options, source, '-o', out])
  for (const [size, small] of smaller) {
    await fit(size)
    await run(CWEBP, ['-quiet', ...SOFT, source, '-o', small])
    if (statSync(small).size > statSync(out).size) copyFileSync(out, small)
  }
  for (const each of shrunk) rmSync(each)
  memory[file] = settings
}

async function toCopy([source, file]) {
  const out = target(file)
  if (!isFresh(out, source)) copyFileSync(source, out, constants.COPYFILE_FICLONE)
  if (!/\.(json|glb|glsl|js|css|html)$/.test(file)) return
  const small = target(file + '.br')
  if (isFresh(small, source)) return
  const data = readFileSync(source)
  writeFileSync(small, await shrink(data, { params: { [zlib.BROTLI_PARAM_QUALITY]: 9, [zlib.BROTLI_PARAM_LGWIN]: 24, [zlib.BROTLI_PARAM_SIZE_HINT]: data.length } }))
}

async function each(name, jobs, work) {
  const queue = [...jobs]
  let shown = 0
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (queue.length) {
      await work(queue.shift())
      const done = Math.floor(((jobs.length - queue.length) / jobs.length) * 20) * 5
      if (done <= shown) continue
      shown = done
      writeFileSync(memoryFile, JSON.stringify(memory))
      console.log(`  ${name}: ${done} %`)
    }
  }))
}

const page = existsSync(path.join(PAGE, 'index.html')) ? readFileSync(path.join(PAGE, 'index.html'), 'utf8') : ''
if (!page.includes(NO_VERSION)) throw new Error(`${PAGE} is missing or old: run npm run build in viewer3d/viewer`)
await each('Dateien', [
  ...filesIn(PAGE).filter((file) => file !== 'index.html').map((file) => [path.join(PAGE, file), file]),
  [LICENSE, 'LICENSE.txt'],
  ...filesIn(VIEWER_DATA).map((file) => [path.join(VIEWER_DATA, file), `extracted/viewer/${file}`]),
  ...[...others].map((file) => [path.join(GAME_ROOT, file), `extracted/game/${file}`]),
], toCopy)
await each('Texturen', [...pictures], toWebp)
writeFileSync(memoryFile, JSON.stringify(memory))

const version = createHash('sha256')
for (const file of [...wanted].filter((name) => name.startsWith('extracted/')).sort()) {
  const { size, mtimeMs } = statSync(path.join(DELIVERY, file))
  version.update(`${file} ${size} ${mtimeMs}\n`)
}
const stamped = path.join(scratch, 'index.html')
writeFileSync(stamped, page.replace(NO_VERSION, `data-version="${version.digest('hex').slice(0, 12)}"`))
await toCopy([stamped, 'index.html'])

const count = wanted.size
let bytes = 0
for (const file of filesIn(DELIVERY)) {
  const full = path.join(DELIVERY, file)
  if (wanted.delete(file)) bytes += statSync(full).size
  else rmSync(insideRoot(DELIVERY, full))
}
if (wanted.size) throw new Error(`${wanted.size} Dateien fehlen, zum Beispiel ${[...wanted][0]}`)
console.log(`${count} Dateien, ${(bytes / 1e9).toFixed(2)} GB in ${DELIVERY}`)
