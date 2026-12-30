import { expect, it } from 'vitest'
import { readCrosshair, unsteady } from './crosshair'

const LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789'

function codeOf(bytes: number[], letters: number): string {
  const sum = bytes.reduce((all, byte) => all + byte, 0) % 256
  let value = [sum, ...bytes].reduce((all, byte) => all * 256n + BigInt(byte), 0n)
  let code = ''
  for (let index = 0; index < letters; index++) {
    code += LETTERS[Number(value % 57n)]
    value /= 57n
  }
  return letters === 25 ? `CSGO-${code.match(/.{5}/g)!.join('-')}` : `CS${code}`
}

it('reads the code CS2 writes today', () => {
  expect(readCrosshair('CSvbPubOq37zTGqtsPTP5QTrp5CB4xFXiKRLfzJsm49ZRe')).toEqual({
    shape: 'cross', moves: 'always', gap: 0, length: 5, thickness: 1, height: 768, color: [1, 0, 0, 1], rim: null, dot: true, isT: false,
  })
  const drawn = [1, 0x38, 4, 4 | 128, 0, 255, 0, 255, 255, 0, 0, 51, 2 | 64, 0xfe, 0xff, 6, 255, 0, 0, 0, 0, 90, ...Array<number>(9).fill(0)]
  expect(readCrosshair(codeOf(drawn, 44))).toEqual({
    shape: 'cross', moves: 'never', gap: -2, length: 6, thickness: 2, height: 1080, color: [0, 1, 0, 1], rim: { width: 1, color: [1, 0, 0, 0.2] }, dot: false, isT: true,
  })
})

it('turns the sizes of a classic code into pixels', () => {
  const drawn = [1, 0xec, 1, 0, 0, 0, 200, 0, 0, 1 | 8, 0, 5, (4 << 1) | 0x40, 20, 0, 0, 0]
  expect(readCrosshair(codeOf(drawn, 25))).toEqual({
    shape: 'cross', moves: 'never', gap: 3, length: 5, thickness: 1, height: 1080,
    color: [50 / 255, 250 / 255, 50 / 255, 200 / 255], rim: { width: 0.5, color: [0, 0, 0, 200 / 255] }, dot: false, isT: false,
  })
})

it('reads the short lived codes between the two', () => {
  const bits = 3 << 23
  const drawn = [4, 7 | 64, 0, 255, 255, 255, 5, 9, 255, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >> 24) | (2 << 4), 0xa0, 5, 0, 0]
  expect(readCrosshair(codeOf(drawn, 25))).toMatchObject({ shape: 'corners', moves: 'always', gap: 5, length: 9, thickness: 3, height: 1440, rim: { width: 0.5 }, dot: true })
})

it('refuses what is not a crosshair', () => {
  const broken = 'CSvbPubOq37zTGqtsPTP5QTrp5CB4xFXiKRLfzJsm49ZRf'
  expect(['', 'CSGO-abc', broken, codeOf([9, ...Array<number>(30).fill(0)], 44)].map(readCrosshair)).toEqual([null, null, null, null])
})

const scoped = { weapon: 'AWP', vx: 0, vy: 0, airborne: false }

it('keeps the scope steady when standing still for a moment', () => {
  expect(unsteady(scoped, 4)).toBeCloseTo(0.8)
  expect(unsteady(scoped, Infinity)).toBe(0)
})

it('forgives slow steps and blurs the scope while running or jumping', () => {
  expect(unsteady({ ...scoped, vx: 30 }, Infinity)).toBe(0)
  expect(unsteady({ ...scoped, vx: 60, vy: 90 }, Infinity)).toBe(1)
  expect(unsteady({ ...scoped, weapon: 'SSG 08', vx: 60, vy: 30 }, Infinity)).toBe(0)
  expect(unsteady({ ...scoped, airborne: true }, Infinity)).toBe(1)
})
