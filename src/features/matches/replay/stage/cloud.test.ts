import { describe, expect, it } from 'vitest'
import { buildRays, type Point3, Rays } from '../world/rays'
import { Cloud, finish } from './cloud'

const SIZE = 26
const WIDE = 2_000
const EVEN = () => ({ red: 1, green: 1, blue: 1, sun: 1 })

function walled(...squares: [Point3, Point3, Point3, Point3][]) {
  return new Rays(buildRays(new Float32Array(squares.flat(2)), new Uint32Array(squares.flatMap((_, index) => [0, 1, 2, 0, 2, 3].map((corner) => index * 4 + corner)))))
}

const floor: [Point3, Point3, Point3, Point3] = [[-WIDE, -WIDE, 0], [WIDE, -WIDE, 0], [WIDE, WIDE, 0], [-WIDE, WIDE, 0]]
const wall: [Point3, Point3, Point3, Point3] = [[60, -WIDE, -10], [60, WIDE, -10], [60, WIDE, WIDE], [60, -WIDE, WIDE]]
const eye = { x: -900, y: 0, z: 60 }
const ahead = { x: 1, y: 0, z: 0 }

describe('smoke cloud', () => {
  const open = new Cloud(0, 0, 0, SIZE, walled(floor))
  const pressed = new Cloud(0, 0, 0, SIZE, walled(floor, wall))

  it('always fills the same room and stays above the floor', () => {
    expect(open.puffs.length * SIZE ** 3).toBeGreaterThan(6_800_000)
    expect(pressed.puffs.length).toBe(open.puffs.length)
    expect(Math.min(...open.puffs.map(({ z }) => z))).toBeGreaterThan(0)
  })

  it('stops at a wall and spreads further along it', () => {
    expect(Math.max(...pressed.puffs.map(({ x }) => x))).toBeLessThan(60)
    expect(pressed.reach).toBeGreaterThan(open.reach)
  })

  it('covers what is behind it and nothing beside it', () => {
    expect(open.thickness(eye, ahead, 1_800, open.reach)).toBeGreaterThan(220)
    expect(open.thickness(eye, ahead, 300, open.reach)).toBe(0)
    expect(open.thickness({ ...eye, y: 400 }, ahead, 1_800, open.reach)).toBe(0)
    expect(open.thickness(eye, ahead, 1_800, 40)).toBeLessThan(120)
  })

  it('gets darker inside where the sun has to pass smoke', () => {
    const { data } = finish(open.filling(EVEN, [0, 0, 1]))
    const sunAt = (index: number) => data[index * 4 + 2]!
    const column = open.puffs.filter(({ x, y }) => x === 0 && y === 0).sort((one, two) => one.z - two.z)
    expect(sunAt(column.at(-1)!.index)).toBeGreaterThan(sunAt(column[0]!.index) * 2)
  })
})
