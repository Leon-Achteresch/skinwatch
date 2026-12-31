import { execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { downloadParts } from './lib/depot.mjs'
import { PAK01, extract, pakIndex, saveCache, writeIfChanged } from './lib/extract.mjs'
import { parseKv3 } from './lib/kv3.mjs'
import { EXTRACTED, VIEWER_DATA, WORK, insideRoot } from './lib/paths.mjs'
import { SHARED, WORLD, book, cuesOf, gunSounds, movesOf, sharesOf } from './lib/sounds.mjs'

const run = promisify(execFile)
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg'
const TOGETHER = 6
const [WEAPONS, MIXERS] = ['scripts/weapons.vdata', 'scripts/soundmixers.txt']
const HANDS = path.join(VIEWER_DATA, 'replay', 'hands')
const NO_GUNS = /^weapon_(knife|bayonet|c4|\w*grenade|flashbang|molotov|decoy)/
const EVENTS = /^soundevents\/.*\.vsndevts_c$/
const CLIPS = /^animation\/anims\/viewmodel\/.*\.vnmclip_c$/

const settingsFile = (file) => path.join(WORK, 'settings', file + '.json')
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const outOf = (results, file) => {
  const { out, error } = results.get(file)
  if (!out) throw new Error(`${file}: ${error}`)
  return out
}

const files = [...pakIndex().keys()]
const settings = files.filter((file) => EVENTS.test(file) || CLIPS.test(file)).map((file) => file.slice(0, -2))
downloadParts([[PAK01, (name) => EVENTS.test(name) || CLIPS.test(name) || name === `${WEAPONS}_c` || name === MIXERS]])
const read = extract([
  ...[...settings, WEAPONS].map((file) => ({ kind: 'kv', path: file, out: settingsFile(file) })),
  { kind: 'raw', path: MIXERS, out: path.join(WORK, MIXERS) },
], path.join(WORK, 'jobs-sound-settings'))

const events = {}
for (const file of settings.filter((each) => EVENTS.test(`${each}_c`))) for (const [name, event] of Object.entries(readJson(outOf(read, file)))) events[name.toLowerCase()] = event
const own = new Set()
const shared = new Set()
for (const file of settings.filter((each) => CLIPS.test(`${each}_c`))) {
  for (const { _class, m_name, m_relevance } of readJson(outOf(read, file)).m_events ?? []) if (_class === 'CNmSoundEvent') (m_relevance === 'ClientOnly' ? own : shared).add(m_name.toLowerCase())
}

const items = readdirSync(HANDS).filter((file) => file.endsWith('.bin')).map((file) => path.basename(file, '.bin'))
const guns = gunSounds(readJson(outOf(read, WEAPONS)), items.filter((name) => !NO_GUNS.test(name)))
const { SoundMixers: { Default_Mix: mix } } = parseKv3(readFileSync(outOf(read, MIXERS), 'utf8'))
const moves = Object.fromEntries(items.map((item) => [item, movesOf(readFileSync(path.join(HANDS, `${item}.bin`)))]))
const namesOf = [[SHARED, WORLD], ...items.map((item) => [item, [...Object.values(guns[item]?.sounds ?? {}), ...cuesOf(moves[item])]])]
const sounds = book(events, mix, namesOf)
for (const [name, sound] of Object.entries(sounds)) if (own.has(name) && !shared.has(name)) sound.own = true

const waves = [...new Set(Object.values(sounds).flatMap(({ files: all }) => all))]
const wanted = new Set(waves.map((file) => `sounds/${file}.vsnd_c`))
const missing = [...wanted].filter((file) => !pakIndex().has(file))
if (missing.length) throw new Error(`Töne fehlen im Archiv: ${missing.join(', ')}`)
downloadParts([[PAK01, (name) => wanted.has(name)]])
const heard = extract(waves.map((file) => ({ kind: 'sound', path: `sounds/${file}.vsnd`, out: path.join(WORK, 'files/sounds', `${file}.json`) })), path.join(WORK, 'jobs-sounds'))
saveCache()

const small = new Map()
const queue = [...waves]
await Promise.all(Array.from({ length: TOGETHER }, async () => {
  for (let file = queue.pop(); file; file = queue.pop()) {
    const from = outOf(heard, `sounds/${file}.vsnd`)
    const to = from.replace(/\.wav$/, '.small.mp3')
    if (to !== from && !(existsSync(to) && statSync(to).mtimeMs >= statSync(from).mtimeMs)) await run(FFMPEG, ['-v', 'error', '-y', '-i', from, '-map_metadata', '-1', '-c:a', 'libmp3lame', '-q:a', '0', to])
    small.set(file, readFileSync(to))
  }
}))

const folder = insideRoot(EXTRACTED, path.join(VIEWER_DATA, 'replay'))
const packs = {}
for (const [item, all] of sharesOf(sounds, namesOf)) {
  packs[item] = all.map((file) => [file, small.get(file).length])
  writeIfChanged(path.join(folder, 'sounds', `${item}.bin`), Buffer.concat(all.map((file) => small.get(file))))
}
writeIfChanged(path.join(folder, 'sounds.json'), JSON.stringify({ sounds, guns, moves, packs }))
console.log(`${Object.keys(sounds).length} Ton-Ereignisse mit ${waves.length} Tönen in ${Object.keys(packs).length} Paketen`)
