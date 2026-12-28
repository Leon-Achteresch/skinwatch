import { expect, it } from 'vitest'
import type { Alternative } from '@/bindings/Alternative'
import type { SkinInsight } from '@/bindings/SkinInsight'
import { bestTip } from './tips'

const alternative = (kind: Alternative['kind'], differenceCents: number): Alternative => ({
  kind,
  differenceCents,
  variant: { item: { name: 'x', imageUrl: null, category: null, rarityColor: null }, wear: 'Minimal Wear', edition: 'normal', phase: null, buy: null },
})

const insight = (alternatives: Alternative[], saving: number | null): SkinInsight => ({
  item: { name: 'y', imageUrl: null, category: null, rarityColor: null },
  signal: {
    advice: 'normal',
    trendBps: 0,
    marketTrendBps: 0,
    weekMedianCents: 1,
    monthMedianCents: 1,
    monthSales: 30,
    listCents: null,
    instantCents: null,
  },
  bid:
    saving === null
      ? null
      : {
          marketId: 'csfloat',
          marketName: 'CSFloat',
          url: '',
          bidCents: 1_000,
          bidUsdCents: null,
          costCents: 1_000,
          buyNowCents: 1_000 + saving,
          stepKnown: true,
          fetchedAt: 0,
        },
  bidWithBalance: null,
  alternatives,
})

const tip = (...args: Parameters<typeof insight>) => bestTip(insight(...args), 'buy')?.replaceAll('\u00a0', ' ')

it('shows one tip, the one that brings most', () => {
  expect(tip([alternative('betterWear', 200)], 500)).toBe('Minimal Wear kostet nur 2,00 € mehr')
  expect(tip([alternative('worseWear', -300)], 500)).toBe('Biete 10,00 € bei CSFloat, spart etwa 5,00 €')
  expect(tip([alternative('worseWear', -800)], 500)).toBe('Minimal Wear spart 8,00 €')
  expect(tip([], 500)).toContain('Biete')
  expect(tip([], null)).toBeUndefined()
  expect(bestTip(insight([alternative('betterWear', 200)], 500), 'sell')).toBeNull()
  expect(bestTip(undefined, 'buy')).toBeNull()
})
