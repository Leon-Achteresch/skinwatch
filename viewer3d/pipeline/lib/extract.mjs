import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { EXTRACTED, SOURCE, TOOLS, WORK, insideRoot } from './paths.mjs'
import { readVpk } from './vpk.mjs'

export const PAK01 = path.join(SOURCE, 'game/csgo/pak01_dir.vpk')
export const SHADERS_VPK = path.join(SOURCE, 'game/csgo/shaders_vulkan_dir.vpk')
const TOOL = path.resolve(process.env.SHADER_DUMP ?? path.join(TOOLS, 'shader-dump/shader-dump'))
export const DOTNET_ROOT = process.env.DOTNET_ROOT ?? path.join(TOOLS, 'dotnet')
const CACHE_VERSION = 1
const PARALLEL = Math.max(1, Number(process.env.EXTRACT_JOBS ?? 3))
const BATCH = 150 * PARALLEL
const NAMES = { model: 'Modelle', material: 'Materialien', texture: 'Texturen', kv: 'Einstellungen', clip: 'Bewegungen', attachments: 'Haltepunkte', sheet: 'Effektbilder' }

const options = {
  env: { ...process.env, DOTNET_ROOT, DOTNET_CLI_TELEMETRY_OPTOUT: '1', CS2_SOURCE: SOURCE, CS2_EXTRACTED: EXTRACTED },
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 26,
}
export const runTool = (args) => execFileSync(TOOL, args, options)

export function writeIfChanged(file, data) {
  const bytes = Buffer.from(data)
  if (existsSync(file) && readFileSync(file).equals(bytes)) return false
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, bytes)
  return true
}

let index = null
export const pakIndex = () => (index ??= new Map(readVpk(PAK01).map(({ path: name, crc }) => [name, crc])))

const cacheFile = path.join(WORK, 'cache', 'extract.json')
const cache = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {}
const redone = []
export const changes = () => redone
export const saveCache = () => writeIfChanged(cacheFile, JSON.stringify(cache))

let stamp = null
function toolStamp() {
  if (stamp) return stamp
  const hash = createHash('sha1')
  for (const file of ['ValveResourceFormat.dll', 'ValvePak.dll']) hash.update(readFileSync(path.join(path.dirname(TOOL), file)))
  stamp = hash.digest('hex').slice(0, 16)
  return stamp
}

let sorted = null
function under(prefix) {
  sorted ??= [...pakIndex().keys()].sort()
  let low = 0, high = sorted.length
  while (low < high) { const middle = (low + high) >> 1; if (sorted[middle] < prefix) low = middle + 1; else high = middle }
  const found = []
  for (let i = low; i < sorted.length && sorted[i].startsWith(prefix); i++) found.push(sorted[i])
  return found
}

function dependencies(job, entry) {
  if (job.kind === 'model') return under(job.path.replace(/\.vmdl$/, '/'))
  if (job.kind === 'clip' && entry?.out && existsSync(entry.out)) {
    const clip = JSON.parse(readFileSync(entry.out, 'utf8'))
    return [clip.skeletonName, ...clip.secondary.map((second) => second.skeletonName)].filter(Boolean).map((name) => name.replace(/_c$/, '') + '_c')
  }
  return []
}

function keyOf(job, needed) {
  const crc = pakIndex()
  const hash = createHash('sha1')
  const compiled = job.kind === 'raw' ? job.path : job.path + '_c'
  hash.update(`${CACHE_VERSION}|${toolStamp()}|${job.kind}|${job.path}|${path.resolve(job.out)}|${crc.get(compiled) ?? 'missing'}`)
  for (const name of needed) hash.update(`|${name}:${crc.get(name) ?? 'missing'}`)
  return hash.digest('hex')
}

export function extract(jobs, workDir) {
  const dir = insideRoot(EXTRACTED, workDir)
  for (const job of jobs) insideRoot(EXTRACTED, job.out)
  const results = new Map()
  const todo = jobs.filter((job) => {
    const before = cache[path.resolve(job.out)]
    const key = keyOf(job, job.kind === 'clip' ? before?.deps ?? [] : dependencies(job))
    if (before?.key === key && !before.entry.error && existsSync(before.entry.out)) { results.set(job.path, before.entry); return false }
    redone.push({ kind: job.kind, path: job.path, why: !before ? 'new' : before.key !== key ? 'source changed' : before.entry.error ? 'failed before' : 'output missing' })
    return true
  })
  const quote = (text) => `'${text.replaceAll("'", `'\\''`)}'`
  mkdirSync(dir, { recursive: true })
  for (let done = 0; done < todo.length;) {
    const batch = todo.slice(done, done + BATCH)
    const parts = Array.from({ length: Math.min(PARALLEL, batch.length) }, (_, n) => {
      const part = { jobs: path.join(dir, `jobs.${n}.json`), report: path.join(dir, `report.${n}.json`) }
      rmSync(part.report, { force: true })
      writeFileSync(part.jobs, JSON.stringify(batch.filter((_, i) => i % PARALLEL === n)))
      return part
    })
    const commands = parts.map((part) => [TOOL, 'extract', '--vpk', PAK01, '--jobs', part.jobs, '--report', part.report].map(quote).join(' '))
    execFileSync('/bin/sh', ['-c', `${commands.join(' & ')} & wait`], options)
    const reports = new Map(parts.flatMap((part) => JSON.parse(readFileSync(part.report, 'utf8'))).map((entry) => [entry.path, entry]))
    for (const job of batch) {
      const entry = reports.get(job.path)
      const deps = dependencies(job, entry)
      results.set(job.path, entry)
      cache[path.resolve(job.out)] = { key: keyOf(job, deps), deps, entry }
    }
    saveCache()
    done += batch.length
    console.log(`  ${NAMES[batch[0].kind] ?? 'Dateien'}: ${done} von ${todo.length}`)
  }
  return results
}
