import { expect, test } from 'vitest'
import { CALM } from './build'
import { soften } from './soften'

function scene() {
  const position: number[] = []
  const index: number[] = []
  const light: number[] = []
  const triangle = (corners: number[][], shade: number[]) => {
    for (const corner of corners) {
      index.push(position.length / 3)
      position.push(...corner)
      light.push(...shade)
    }
  }
  for (let x = 0; x < 4; x++) {
    for (let z = 0; z < 4; z++) {
      triangle([[x * 20, 0, z * 20], [x * 20 + 20, 0, z * 20], [x * 20 + 20, 0, z * 20 + 20]], [100, 100, 100, 255])
      triangle([[x * 20, 0, z * 20], [x * 20 + 20, 0, z * 20 + 20], [x * 20, 0, z * 20 + 20]], [100, 100, 100, 255])
    }
  }
  const shard = position.length / 3
  triangle([[38, -1, 38], [42, -1, 38], [40, -2.5, 42]], [200, 200, 200, 1])
  const floor = position.length / 3
  triangle([[30, -10, 0], [50, -10, 0], [40, -30, 0]], [20, 20, 20, 0])
  const count = position.length / 3
  return { lit: { position: new Float32Array(position), normal: new Int8Array(count * 4).fill(5), index: new Uint32Array(index), light: new Uint8Array(light) }, shard, floor }
}

test('small tilted pieces take the facing and light of the wall they sit on', () => {
  const { lit, shard } = scene()
  soften(lit)
  expect(lit.normal[shard * 4 + 1]).toBeLessThan(-124)
  expect(Math.abs(lit.normal[shard * 4 + 2]!)).toBeLessThan(12)
  expect(lit.light[shard * 4]).toBeLessThan(110)
  expect(lit.light[shard * 4 + 3]).toBeGreaterThan(200)
})

test('faces at a right angle and solid marks stay as they are', () => {
  const { lit, floor } = scene()
  soften(lit)
  expect([...lit.normal.subarray(floor * 4, floor * 4 + 4)]).toEqual([0, 0, -127, 5])
  expect([...lit.light.subarray(floor * 4, floor * 4 + 4)]).toEqual([20, 20, 20, 0])
  expect(lit.normal[3]).toBe(5)
})

function wall(tilt: number, isSunny = (x: number, z: number) => (x + z) % 2 > 0) {
  const position: number[] = []
  const index: number[] = []
  const light: number[] = []
  for (let x = 0; x < 12; x++) {
    for (let z = 0; z < 6; z++) {
      const turn = ((x + z * 2) % 3) * 2.0944
      const [leanX, leanZ] = [Math.cos(turn) * tilt, Math.sin(turn) * tilt]
      for (const [dx, dz] of [[0, 0], [10, 0], [10, 10], [0, 0], [10, 10], [0, 10]] as const) {
        index.push(position.length / 3)
        position.push(x * 10 + dx, (dx - 5) * leanX + (dz - 5) * leanZ, z * 10 + dz)
        light.push(90, 90, 90, isSunny(x, z) ? 255 : 1)
      }
    }
  }
  const count = position.length / 3
  return { position: new Float32Array(position), normal: new Int8Array(count * 4), index: new Uint32Array(index), light: new Uint8Array(light), skin: new Uint8Array(count * 4) }
}

test('a wall broken into zigzag pieces comes out with one facing and one sun mark', () => {
  const lit = wall(0.92)
  soften(lit)
  const inner = [...Array(lit.skin.length / 4).keys()].filter((vertex) => Math.abs(lit.position[vertex * 3]! - 60) < 25 && Math.abs(lit.position[vertex * 3 + 2]! - 30) < 15)
  expect(inner.every((vertex) => lit.skin[vertex * 4 + 3]! & CALM)).toBe(true)
  const suns = inner.map((vertex) => lit.light[vertex * 4 + 3]!)
  expect(Math.max(...suns) - Math.min(...suns)).toBeLessThan(40)
  const sides = inner.map((vertex) => lit.normal[vertex * 4]!)
  expect(Math.max(...sides) - Math.min(...sides)).toBeLessThan(30)
})

test('a few sunny tips leave a broken wall in the shade', () => {
  const lit = wall(0.92, (x, z) => (x * 5 + z) % 8 === 0)
  soften(lit)
  const calm = [...Array(lit.skin.length / 4).keys()].filter((vertex) => lit.skin[vertex * 4 + 3]! & CALM)
  expect(calm.length).toBeGreaterThan(100)
  expect(calm.filter((vertex) => lit.light[vertex * 4 + 3]! < 60).length).toBeGreaterThan(calm.length * 0.9)
})

test('a flat wall is not marked as broken', () => {
  const lit = wall(0)
  soften(lit)
  expect(lit.skin.some((value, at) => at % 4 === 3 && value & CALM)).toBe(false)
})

test('very dense spots come out like sparse ones', () => {
  const [sparse, dense] = [wall(0.5), wall(0.5)]
  const { length } = dense.index
  const repeated = <T extends Float32Array | Int8Array | Uint8Array>(all: T, Kind: new (size: number) => T) => {
    const out = new Kind(all.length * 30)
    for (let copy = 0; copy < 30; copy++) out.set(all, copy * all.length)
    return out
  }
  const crowded = {
    position: repeated(dense.position, Float32Array),
    normal: repeated(dense.normal, Int8Array),
    light: repeated(dense.light, Uint8Array),
    index: Uint32Array.from({ length: length * 30 }, (_, at) => at),
  }
  soften(sparse)
  soften(crowded)
  for (let at = 0; at < sparse.light.length; at++) expect(Math.abs(sparse.light[at]! - crowded.light[at]!)).toBeLessThan(26)
})
