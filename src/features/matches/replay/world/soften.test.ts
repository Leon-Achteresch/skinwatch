import { expect, test } from 'vitest'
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
