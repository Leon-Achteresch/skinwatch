import { readdir } from 'node:fs/promises'
import { cpus } from 'node:os'
import { basename, join } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import { WorldBuilder } from '../../src/features/matches/replay/world/build'
import { FINE, type Lamp, lighten, shine } from '../../src/features/matches/replay/world/light'
import { mend } from '../../src/features/matches/replay/world/mend'
import { type Mood, moodOf } from '../../src/features/matches/replay/world/moods'
import { packWorld } from '../../src/features/matches/replay/world/pack'
import { type RayData, Rays } from '../../src/features/matches/replay/world/rays'
import { soften } from '../../src/features/matches/replay/world/soften'

const PART = 1_500

interface Setup {
  rays: RayData
  mood: Mood
  passes: number
}

interface Order {
  id: number
  points: Float32Array
  normals: Float32Array
}

if (Bun.isMainThread) {
  const [folder, ...wanted] = process.argv.slice(2)
  if (!folder) throw new Error('bun viewer3d/pipeline/light.ts FOLDER [MAP …]')
  const maps = wanted.length ? wanted : (await readdir(folder)).filter((file) => file.endsWith('.mesh')).map((file) => basename(file, '.mesh'))
  for (const map of maps) {
    const start = performance.now()
    const mood = moodOf(map)
    const builder = new WorldBuilder(await Bun.file(join(folder, `${map}.mesh`)).arrayBuffer(), mood)
    const { lamp, stop } = crew({ rays: builder.rays, mood, passes: FINE.passes })
    const lit = await lighten(builder, FINE, lamp)
    stop()
    const links = mend({ ...lit, skin: lit.skin.slice() }, mood, true)
    soften(lit)
    const packed = packWorld({ ...lit, index: Uint32Array.from([...lit.index, ...links]) })
    await Bun.write(join(folder, `${map}.world`), packed)
    const small = brotliCompressSync(packed, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: packed.length } })
    await Bun.write(join(folder, `${map}.world.br`), small)
    console.log(map, builder.triangles, 'Dreiecke', (packed.length / 1e6).toFixed(1), 'MB', (small.length / 1e6).toFixed(1), 'MB gepackt', ((performance.now() - start) / 1_000).toFixed(0), 's')
  }
} else {
  let eye: Rays
  let setup: Setup
  self.onmessage = ({ data }: MessageEvent<Setup | Order>) => {
    if ('rays' in data) {
      setup = data
      eye = new Rays(data.rays)
    } else self.postMessage({ id: data.id, light: shine(eye, setup.mood, setup.passes, data.points, data.normals) })
  }
}

function crew(setup: Setup) {
  const count = Number(process.env.WORKERS ?? Math.max(1, cpus().length - 2))
  const open = new Map<number, (light: Uint8Array) => void>()
  const queue: Order[] = []
  let next = 0
  const workers = Array.from({ length: count }, () => {
    const worker = new Worker(import.meta.url)
    worker.postMessage(setup)
    worker.onmessage = ({ data }: MessageEvent<{ id: number; light: Uint8Array }>) => {
      open.get(data.id)?.(data.light)
      open.delete(data.id)
      const order = queue.shift()
      if (order) worker.postMessage(order)
      else idle.push(worker)
    }
    return worker
  })
  const idle = [...workers]
  const send = (order: Order) => {
    const worker = idle.pop()
    if (worker) worker.postMessage(order)
    else queue.push(order)
  }
  const lamp: Lamp = async (points, normals) => {
    const out = new Uint8Array((points.length / 3) * 4)
    const parts: Promise<void>[] = []
    for (let from = 0; from < points.length / 3; from += PART) {
      const id = next++
      parts.push(new Promise<Uint8Array>((resolve) => open.set(id, resolve)).then((light) => out.set(light, from * 4)))
      send({ id, points: points.slice(from * 3, (from + PART) * 3), normals: normals.slice(from * 3, (from + PART) * 3) })
    }
    await Promise.all(parts)
    return out
  }
  return { lamp, stop: () => workers.forEach((worker) => worker.terminate()) }
}
