import { expect, test } from 'vitest'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { lockDays, openingText } from './locks'

const HOUR = 3_600_000
const NOW = new Date(2026, 11, 28, 12).getTime()
const owned = (assetId: string, tradableAfter: number | null, bestSellCents: number | null = 100, quantity = 1): InventoryItem => ({
  assetId,
  item: { name: assetId, imageUrl: null, category: null, rarityColor: null },
  quantity,
  marketable: true,
  tradable: tradableAfter === null,
  tradableAfter,
  floatValue: null,
  paintSeed: null,
  stickers: [],
  charm: null,
  charmImageUrl: null,
  nameTag: null,
  inspectUrl: null,
  patientSellCents: null,
  patientSellMarket: null,
  bestSellCents,
  bestSellMarket: null,
  instantSellCents: null,
  purchase: null,
})

test('locked skins are grouped by the local day on which they open', () => {
  const days = lockDays(
    [
      owned('later', NOW + 50 * HOUR, 500),
      owned('cheap', NOW + 24 * HOUR, 20, 2),
      owned('dear', NOW + 25 * HOUR, 900),
      owned('unpriced', NOW + 23 * HOUR, null),
      owned('open', NOW - HOUR),
      owned('exactly now', NOW),
      owned('free', null),
    ],
    NOW,
  )
  expect(days.map(({ items }) => items.map(({ assetId }) => assetId))).toEqual([['dear', 'cheap', 'unpriced'], ['later']])
  expect(days[0]).toMatchObject({ pieces: 4, valueCents: 940, unpriced: 1, daysLeft: 2, opensAt: NOW + 25 * HOUR })
  expect(days[1]!.progress).toBeLessThan(days[0]!.progress)
})

test('exactly 24 hours are one day', () => {
  expect(lockDays([owned('a', NOW + 24 * HOUR)], NOW)[0]!.daysLeft).toBe(1)
})

test('the opening is named in plain words, also when the clocks change', () => {
  const at = (day: number, hour: number) => {
    const opensAt = new Date(2026, 9, day, hour).getTime()
    return { opensAt, day: new Date(2026, 9, day).getTime() }
  }
  const saturday = new Date(2026, 9, 24, 23).getTime()
  expect(openingText(at(24, 23), saturday)).toBe('Heute, 23:00 Uhr')
  expect(openingText(at(25, 8), saturday)).toBe('Morgen, 08:00 Uhr')
  expect(openingText(at(26, 8), saturday)).toBe('Montag, 26. Oktober, 08:00 Uhr')
})
