import { expect, test } from 'vitest'
import type { Depot } from '@/bindings/Depot'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { asTable, balanceOf, depotPoints } from './depot'

const owned = (name: string, rest: Partial<InventoryItem>): InventoryItem => ({
  assetId: name,
  item: { name, imageUrl: null, category: null, rarityColor: null },
  quantity: 1,
  marketable: true,
  tradable: true,
  tradableAfter: null,
  floatValue: null,
  paintSeed: null,
  stickers: [],
  charm: null,
  charmImageUrl: null,
  nameTag: null,
  inspectUrl: null,
  patientSellCents: null,
  patientSellMarket: null,
  bestSellCents: null,
  bestSellMarket: null,
  instantSellCents: null,
  purchase: null,
  ...rest,
})

test('only skins with a paid price count for the profit', () => {
  const balance = balanceOf([
    owned('Messer', { bestSellCents: 10_000, instantSellCents: 8_000, purchase: { priceCents: 9_000, quantity: 1, boughtAt: null } }),
    owned('Kiste', { quantity: 10, bestSellCents: 50, instantSellCents: 40, purchase: { priceCents: 60, quantity: 4, boughtAt: null } }),
    owned('Neu', { bestSellCents: 500 }),
    owned('Ohne Preis', { purchase: { priceCents: 700, quantity: 1, boughtAt: null } }),
    owned('Münze', { marketable: false, quantity: 3 }),
  ])
  expect(balance).toMatchObject({ instantCents: 8_400, gainCents: 960, paidCents: 9_240, withPrice: 6, sellable: 13 })
  expect(balance).toMatchObject({ patientCents: 10_500, withoutBuyer: 2 })
  expect(balance.largest?.item.name).toBe('Messer')
  expect(balance.largest?.share).toBeCloseTo(10_000 / 11_000)
  expect(balanceOf([owned('Neu', { bestSellCents: 500 })]).gainCents).toBeNull()
  expect(balanceOf([]).largest).toBeNull()
})

test('new skins are not counted as a price change and today shows the live value', () => {
  const now = new Date(2026, 11, 28, 15).getTime()
  const day = (text: string, waitCents: number, movedCents: number | null) => ({ day: text, waitCents, instantCents: 0, movedCents, pieces: 1, unpriced: 0 })
  const depot: Depot = {
    days: [day('2026-12-26', 1_000, null), day('2026-12-27', 1_100, 100), day('2026-12-28', 3_050, -50)],
    earlier: [{ daysAgo: 45, cents: 800 }, { daysAgo: 1, cents: 900 }],
    gone: [],
    settledCents: null,
  }
  const at = (dayOfMonth: number, month = 11) => new Date(2026, month, dayOfMonth).getTime()
  expect(depotPoints(depot, 3_000, now)).toEqual([
    { at: at(13, 10), cents: 800, estimated: true, movedCents: null, addedCents: null },
    { at: at(26), cents: 1_000, estimated: false, movedCents: null, addedCents: null },
    { at: at(27), cents: 1_100, estimated: false, movedCents: 100, addedCents: 0 },
    { at: at(28), cents: 3_000, estimated: false, movedCents: -50, addedCents: 2_000 },
  ])
  const fresh = depotPoints({ ...depot, days: [] }, 3_000, now)
  expect(fresh.map(({ cents, estimated }) => [cents, estimated])).toEqual([[800, true], [900, true], [3_000, false]])
})

test('the table can be pasted into a spreadsheet', () => {
  const boughtAt = new Date(2026, 0, 5, 12).getTime()
  const rows = asTable([
    owned('AK-47 | Redline (Field-Tested)', {
      floatValue: 0.2190453,
      bestSellCents: 123_456,
      purchase: { priceCents: 100_000, quantity: 1, boughtAt },
    }),
    owned('Kiste', { quantity: 3 }),
  ]).split('\n')
  expect(rows[1]).toBe('AK-47 | Redline (Field-Tested)\t1\t0,2190453\t1234,56\t\t1000,00\t05.01.2026\t234,56')
  expect(rows[2]).toBe('Kiste\t3\t\t\t\t\t\t')
})
