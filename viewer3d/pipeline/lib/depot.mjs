import { spawnSync } from 'node:child_process'
import { mkdirSync, openSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DOTNET_ROOT } from './extract.mjs'
import { SOURCE, TOOLS, WORK } from './paths.mjs'
import { readVpk } from './vpk.mjs'

const MANIFEST = '2937179926468589707'
const TOOL = path.join(TOOLS, 'depot-downloader/DepotDownloader')
const INSIDE_INDEX = 0x7fff

export function download(files, ranges) {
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

export function downloadParts(vpks) {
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
