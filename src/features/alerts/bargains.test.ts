import { expect, test } from 'vitest'
import type { Bargain } from '@/bindings/Bargain'
import { resaleGain, savedCents, savedPercent, splitBargains } from './bargains'

const bargain = (totalCents: number, referenceCents: number, patch: Partial<Bargain> = {}): Bargain => ({
  item: { name: String(totalCents), imageUrl: null, category: null, rarityColor: null },
  offer: {
    marketId: 'a',
    marketName: 'a',
    priceCents: totalCents,
    askCents: null,
    totalCents,
    feeCents: 0,
    count: 1,
    instant: false,
    url: '',
    fetchedAt: 0,
    warnings: [],
  },
  referenceCents,
  weekSales: 1,
  resaleCents: null,
  checkFirst: false,
  wanted: false,
  ...patch,
})

test('the saving counts against the usual price', () => {
  expect(savedCents(bargain(2_746, 3_172))).toBe(426)
  expect(savedPercent(bargain(2_746, 3_172))).toBe(13)
})

test('wished skins, others and doubtful prices are kept apart', () => {
  const list = [bargain(900, 1_000, { wanted: true }), bargain(1_000, 1_200), bargain(1_001, 1_200), bargain(5, 100, { checkFirst: true, wanted: true })]
  const small = splitBargains(list, 'small')
  expect([small.wanted, small.others, small.doubtful].map((part) => part.map(({ offer }) => offer.totalCents))).toEqual([[900], [1_000], [5]])
  expect(splitBargains(list, 'all').others).toHaveLength(2)
})

test('a resale only counts when it brings money', () => {
  expect(resaleGain(bargain(1_000, 1_200, { resaleCents: 1_100 }))).toBe(100)
  expect(resaleGain(bargain(1_000, 1_200, { resaleCents: 1_000 }))).toBeNull()
  expect(resaleGain(bargain(1_000, 1_200))).toBeNull()
})
