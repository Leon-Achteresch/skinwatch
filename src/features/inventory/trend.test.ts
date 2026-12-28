import { expect, test } from 'vitest'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { SaleSignal } from '@/bindings/SaleSignal'
import type { SkinInsight } from '@/bindings/SkinInsight'
import { movers } from './trend'

const item = (name: string) => ({ name, imageUrl: null, category: null, rarityColor: null })
const owned = (name: string, quantity = 1) => ({ item: item(name), quantity }) as InventoryItem
const insight = (name: string, week: number, month: number, advice: SaleSignal['advice'] = 'normal'): SkinInsight => ({
  item: item(name),
  signal: {
    advice,
    trendBps: Math.round((week / month - 1) * 10_000),
    marketTrendBps: null,
    weekMedianCents: week,
    monthMedianCents: month,
    monthSales: 30,
    listCents: null,
    instantCents: null,
  },
  bid: null,
  bidWithBalance: null,
  alternatives: [],
})

test('winners and losers count every piece', () => {
  const { up, down } = movers(
    [owned('stack', 4), owned('stack', 1), owned('dear'), owned('loser'), owned('flat'), owned('rare')],
    [
      insight('stack', 110, 100),
      insight('dear', 1_040, 1_000),
      insight('loser', 80, 100),
      insight('flat', 1_005, 1_000),
      insight('rare', 900, 100, 'tooFewSales'),
      insight('foreign', 900, 100),
    ],
  )
  expect(up.map(({ item: { name }, changeCents }) => [name, changeCents])).toEqual([['stack', 50], ['dear', 40]])
  expect(down.map(({ item: { name }, changeCents }) => [name, changeCents])).toEqual([['loser', -20]])
})
