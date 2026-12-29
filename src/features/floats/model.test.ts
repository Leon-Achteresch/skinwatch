import { expect, it } from 'vitest'
import type { FloatPiece } from '@/bindings/FloatPiece'
import { arrange, dealOf, filtersIn, NO_FILTER, parseFloatLimit, parsePattern, rarities } from './model'

const piece = (id: string, floatValue: number, priceCents: number, more: Partial<FloatPiece> = {}): FloatPiece => ({
  id,
  name: 'AK-47 | Redline (Field-Tested)',
  url: '',
  priceCents,
  usualCents: 1_000,
  at: Number(id),
  auction: false,
  floatValue,
  paintSeed: Number(id) * 10,
  lowRank: null,
  highRank: null,
  fadePercent: null,
  fadeRank: null,
  blueFrontPercent: null,
  blueBackPercent: null,
  imageUrl: null,
  photoUrl: null,
  stickers: [],
  charm: null,
  charmImageUrl: null,
  nameTag: null,
  ...more,
})

const sold = [piece('1', 0.2, 1_100), piece('2', 0.15, 1_500), piece('3', 0.37, 800), piece('4', 0.3, 700, { usualCents: null })]
const ids = (change: Partial<typeof NO_FILTER>) => arrange(sold, { ...NO_FILTER, ...change }).map(({ id }) => id).join('')

it('sorts sold pieces like CSFloat does', () => {
  expect(ids({ order: 'lowestFloat' })).toBe('2143')
  expect(ids({ order: 'highestFloat' })).toBe('3412')
  expect(ids({ order: 'lowestPrice' })).toBe('4312')
  expect(ids({ order: 'newest' })).toBe('4321')
  expect(ids({ order: 'bestDeal' })).toBe('3124')
})

it('keeps only what fits the filters', () => {
  expect(ids({ minFloat: 0.2, maxFloat: 0.3 })).toBe('14')
  expect(ids({ maxPriceCents: 1_000 })).toBe('43')
  expect(ids({ paintSeed: 20 })).toBe('2')
  expect(filtersIn({ ...NO_FILTER, minFloat: 0, paintSeed: 0 })).toBe(2)
})

it('reads what people type', () => {
  expect([parseFloatLimit('0,15'), parseFloatLimit(' '), parseFloatLimit('2'), parseFloatLimit('x')]).toEqual([0.15, null, Number.NaN, Number.NaN])
  expect([parsePattern('661'), parsePattern(''), parsePattern('0'), parsePattern('1001'), parsePattern('1,5')]).toEqual([661, null, 0, Number.NaN, Number.NaN])
})

it('names a deal and what is rare', () => {
  expect([dealOf(sold[2]!), dealOf(sold[3]!)]).toEqual([expect.closeTo(0.2), null])
  expect(rarities(piece('1', 0, 1, { lowRank: 42, fadePercent: 98.66, fadeRank: 1_200 }))).toEqual(['Nr. 42 niedrigster Float', 'Fade 98,7 %, Nr. 1.200'])
})
