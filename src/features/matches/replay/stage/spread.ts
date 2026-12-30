import type { Rays } from '../world/rays'

export const FIRE = 27
const FIRE_REACH = 142
const FIRE_MOST = 84
const CLIMB = 34

export interface Cell {
  x: number
  y: number
  z: number
  far: number
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const

function grow(start: Cell, size: number, reach: number, most: number, next: (from: Cell, way: readonly [number, number]) => Cell | null): Cell[] {
  const known = new Set<string>()
  const keyOf = ({ x, y }: Cell) => `${Math.round((x - start.x) / size)},${Math.round((y - start.y) / size)}`
  const open = [start]
  const out: Cell[] = []
  known.add(keyOf(start))
  while (open.length && out.length < most) {
    let nearest = 0
    for (let index = 1; index < open.length; index++) if (open[index]!.far < open[nearest]!.far) nearest = index
    const cell = open.splice(nearest, 1)[0]!
    out.push(cell)
    for (const way of SIDES) {
      const found = next(cell, way)
      if (!found || found.far > reach || known.has(keyOf(found))) continue
      known.add(keyOf(found))
      open.push(found)
    }
  }
  return out
}

export function spreadFire(x: number, y: number, z: number, rays: Rays | null): Cell[] {
  const start = { x, y, z: floorOf(rays, x, y, z + 12) ?? z, far: 0 }
  return grow(start, FIRE, FIRE_REACH, FIRE_MOST, (from, [dx, dy]) => {
    const [x, y] = [from.x + dx * FIRE, from.y + dy * FIRE]
    if (rays && !rays.open(from.x, from.y, from.z + CLIMB / 2, dx, dy, 0, FIRE)) return null
    const low = rays ? floorOf(rays, x, y, from.z + CLIMB) : from.z
    if (low === null || Math.abs(low - from.z) > CLIMB) return null
    return { x, y, z: low, far: Math.max(Math.hypot(x - start.x, y - start.y), from.far + FIRE * 0.5) }
  })
}

export function floorOf(rays: Rays | null, x: number, y: number, z: number): number | null {
  if (!rays) return null
  const far = rays.far(x, y, z, 0, 0, -1, 400)
  return far === Infinity ? null : z - far
}
