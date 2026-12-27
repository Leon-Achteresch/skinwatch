import { expect, test } from 'vitest'
import type { FeeProfile } from '@/bindings/FeeProfile'
import { belowPayoutMinimum, belowPurchaseMinimum, parseDraft, parsePercent, purchaseCost, saleProceeds, toDraft } from './fees'

const FEES: FeeProfile = {
  sellBps: 200,
  sellTiers: [],
  payoutBps: 250,
  payoutFixedCents: 0,
  payoutMinCents: 0,
  instantSellBps: null,
  depositBps: 280,
  depositFixedCents: 0,
  purchaseMinCents: 0,
  balanceReusable: true,
  payoutPossible: true,
  confidence: 'official',
  sourceUrl: null,
  note: null,
}

test('percent inputs in German format become basis points between 0 and 50 %', () => {
  expect(parsePercent('2,5')).toBe(250)
  expect(parsePercent('2,5 %')).toBe(250)
  expect(parsePercent('0')).toBe(0)
  expect(parsePercent('50')).toBe(5_000)
  expect(['50,01', '-1', 'abc', '', '1,234'].map(parsePercent)).toEqual([null, null, null, null, null])
})

test('the example amounts match the fees', () => {
  expect(saleProceeds(FEES, 10_000)).toBe(9_555)
  expect(purchaseCost(FEES, 10_000)).toBe(10_280)
  expect(saleProceeds({ ...FEES, payoutPossible: false }, 10_000)).toBe(9_800)
  expect(saleProceeds({ ...FEES, payoutFixedCents: 35 }, 10_000)).toBe(9_520)
  expect(purchaseCost({ ...FEES, depositFixedCents: 33 }, 10_000)).toBe(10_313)
})

test('a tier starts exactly at its price', () => {
  const fees = { ...FEES, payoutBps: 0, sellTiers: [{ fromCents: 10_000, bps: 100 }] }
  expect(saleProceeds(fees, 9_999)).toBe(9_799)
  expect(saleProceeds(fees, 10_000)).toBe(9_900)
})

test('a draft survives the round trip and is marked as own value', () => {
  const fees = { ...FEES, sellTiers: [{ fromCents: 99_900, bps: 200 }], payoutFixedCents: 35, purchaseMinCents: 500, note: 'Notiz' }
  expect(parseDraft(toDraft(fees), fees)).toEqual({ ...fees, confidence: 'user' })
})

test('tiers are sorted, and empty, zero or duplicate starts are rejected', () => {
  const draft = toDraft(FEES)
  const tiers = (...values: [string, string][]) => ({
    ...draft,
    tiers: values.map(([from, percent], key) => ({ key, from, percent })),
  })
  expect(parseDraft(tiers(['1000', '6'], ['500', '7']), FEES)?.sellTiers).toEqual([
    { fromCents: 50_000, bps: 700 },
    { fromCents: 100_000, bps: 600 },
  ])
  expect(parseDraft(tiers(['', '6']), FEES)).toBeNull()
  expect(parseDraft(tiers(['0', '6']), FEES)).toBeNull()
  expect(parseDraft(tiers(['1000', '6'], ['1.000,00', '5']), FEES)).toBeNull()
})

test('a payout below the minimum of the page is detected', () => {
  expect(belowPayoutMinimum({ ...FEES, payoutMinCents: 9_800 }, 10_000)).toBe(false)
  expect(belowPayoutMinimum({ ...FEES, payoutMinCents: 9_801 }, 10_000)).toBe(true)
  expect(belowPayoutMinimum({ ...FEES, payoutMinCents: 14_100, payoutPossible: false }, 10_000)).toBe(false)
})

test('a purchase below the minimum order of the page is detected', () => {
  expect(belowPurchaseMinimum({ ...FEES, purchaseMinCents: 10_000 }, 10_000)).toBe(false)
  expect(belowPurchaseMinimum({ ...FEES, purchaseMinCents: 10_001 }, 10_000)).toBe(true)
})
