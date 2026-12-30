import { layOut, parseWalls, WorldBuilder } from './build'
import { lighten, QUICK, shine } from './light'
import { mend } from './mend'
import { type Mood, moodOf } from './moods'
import { type Lit, unpackWorld } from './pack'
import { buildRays, type Point3, type RayData } from './rays'
import { paintSurfaces, type SurfaceData } from './surfaces'

export interface Task {
  map: string
  walls: ArrayBuffer
  world: ArrayBuffer | null
}

export interface Chunk {
  index: Uint32Array<ArrayBuffer>
  low: Point3
  high: Point3
}

export type MapShape = Pick<Lit, 'position' | 'normal' | 'skin' | 'light'> & { uv: Float32Array<ArrayBuffer>; chunks: Chunk[] }

export type News = { surfaces: SurfaceData } | { rays: RayData } | { shape: MapShape } | { part: number } | { failed: true }

const CHUNK = 1_100
const PER_STEP = 700

const tell = (news: News, moved: Transferable[] = []) => postMessage(news, { transfer: moved })

function chunked({ position, index }: Lit): Chunk[] {
  const cells = new Map<number, number[]>()
  for (let at = 0; at < index.length; at += 3) {
    const a = index[at]! * 3
    const key = Math.floor(position[a]! / CHUNK) * 4_096 + Math.floor(position[a + 1]! / CHUNK)
    let cell = cells.get(key)
    if (!cell) cells.set(key, (cell = []))
    cell.push(index[at]!, index[at + 1]!, index[at + 2]!)
  }
  return [...cells.values()].map((corners) => {
    const low: Point3 = [Infinity, Infinity, Infinity]
    const high: Point3 = [-Infinity, -Infinity, -Infinity]
    for (const corner of corners) {
      for (let axis = 0; axis < 3; axis++) {
        const value = position[corner * 3 + axis]!
        if (value < low[axis]!) low[axis] = value
        if (value > high[axis]!) high[axis] = value
      }
    }
    return { index: Uint32Array.from(corners), low, high }
  })
}

function show(lit: Lit, mood: Mood) {
  mend(lit, mood)
  const { position, normal, skin, light, lay } = lit
  const shape = { position, normal, skin, light, uv: layOut(position, lay), chunks: chunked(lit) }
  tell({ shape }, [position.buffer, normal.buffer, skin.buffer, light.buffer, shape.uv.buffer, ...shape.chunks.map(({ index }) => index.buffer)])
}

async function build({ map, walls, world }: Task) {
  const mood = moodOf(map)
  const ready = world && unpackWorld(world)
  if (ready) show(ready, mood)
  const surfaces = paintSurfaces()
  tell({ surfaces }, [surfaces.color.buffer, surfaces.detail.buffer])
  if (ready) {
    const parsed = parseWalls(walls)
    if (!parsed) throw new Error('unknown map')
    const rays = buildRays(parsed.places, parsed.corners)
    tell({ rays }, [rays.nodes.buffer, rays.triangles.buffer])
    return
  }
  const builder = new WorldBuilder(walls, mood)
  tell({ rays: builder.rays })
  let round = 0
  const lit = await lighten(builder, QUICK, async (points, normals) => {
    const out = new Uint8Array((points.length / 3) * 4)
    for (let from = 0; from < points.length / 3; from += PER_STEP) {
      out.set(shine(builder.eye, mood, QUICK.passes, points.slice(from * 3, (from + PER_STEP) * 3), normals.slice(from * 3, (from + PER_STEP) * 3)), from * 4)
      if (round === 0) tell({ part: (from * 3) / points.length })
    }
    round++
    return out
  })
  show(lit, mood)
}

self.onmessage = ({ data }: MessageEvent<Task>) => {
  build(data).catch(() => tell({ failed: true }))
}
