import { expect, test } from 'vitest'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { filterItems, holdText, isAllListed, lockText, NO_FILTER, sellChanges, summarize } from './model'

const owned = (assetId: string, name: string, patch: Partial<InventoryItem> = {}): InventoryItem => ({
  assetId,
  item: { name, imageUrl: null, category: 'Rifle', rarityColor: null },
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
  ...patch,
})
const listed = (name: string, quantity: number, patch: Partial<WatchEntry> = {}): WatchEntry => ({
  id: 1,
  side: 'sell',
  item: { name, imageUrl: null, category: null, rarityColor: null },
  quantity,
  targetCents: 500,
  alertEnabled: true,
  inPlan: true,
  createdAt: 0,
  ...patch,
})
const ids = (items: InventoryItem[]) => items.map((item) => item.assetId).join('')

test('sorts unknown values and floats to the end', () => {
  const items = [
    owned('a', 'Unbekannt'),
    owned('b', 'Kiste', { bestSellCents: 30, quantity: 14 }),
    owned('c', 'AK', { bestSellCents: 400, floatValue: 0.3 }),
    owned('d', 'M4', { bestSellCents: 0, floatValue: 0.01 }),
  ]
  expect(ids(filterItems(items, NO_FILTER))).toBe('bcda')
  expect(ids(filterItems(items, { ...NO_FILTER, sort: 'float' }))).toBe('dcba')
  expect(ids(filterItems(items, { ...NO_FILTER, sort: 'name' }))).toBe('cbda')
})

test('filters by words, category and what can be sold right now', () => {
  const items = [
    owned('a', 'AK-47 | Redline (Field-Tested)'),
    owned('b', 'AK-47 | Slate', { tradable: false, tradableAfter: Date.now() + 1e8 }),
    owned('c', 'Medaille', { marketable: false, item: { name: 'Medaille', imageUrl: null, category: null, rarityColor: null } }),
  ]
  expect(ids(filterItems(items, { ...NO_FILTER, query: ' redline  ak ' }))).toBe('a')
  expect(ids(filterItems(items, { ...NO_FILTER, category: 'Sonstiges' }))).toBe('c')
  expect(ids(filterItems(items, { ...NO_FILTER, sellableOnly: true }))).toBe('a')
})

test('names the end of a trade hold until it is over', () => {
  const until = new Date(2026, 11, 31, 9).getTime()
  const item = owned('a', 'AK', { tradable: false, tradableAfter: until })
  expect(holdText(item, until - 1)).toBe('Handelbar ab 31.12.')
  expect(holdText(item, until)).toBeNull()
  expect(holdText(owned('b', 'AK', { tradable: false }))).toBe('Nicht handelbar')
})

test('sums the selected amount and keeps unknown prices apart', () => {
  const items = [owned('a', 'Kiste', { bestSellCents: 30, quantity: 14 }), owned('b', 'Neu')]
  expect(summarize(items, new Map([['a', 5], ['b', 1], ['weg', 3]]))).toEqual({ pieces: 6, valueCents: 150, unpriced: 1 })
})

test('never sells more of a stack than is left after a reload', () => {
  const items = [owned('a', 'Kiste', { quantity: 5, bestSellCents: 10 })]
  const selection = new Map([['a', 14]])
  expect(summarize(items, selection)).toMatchObject({ pieces: 5, valueCents: 50 })
  expect(sellChanges(items, selection, [])[0]?.create).toMatchObject({ quantity: 5 })
})

test('merges equal skins into one new entry', () => {
  const items = [owned('a', 'AK'), owned('b', 'AK'), owned('c', 'M4')]
  expect(sellChanges(items, new Map([['a', 1], ['b', 1]]), [])).toEqual([
    { assetIds: ['a', 'b'], added: 2, skipped: 0, create: { side: 'sell', name: 'AK', quantity: 2, targetCents: null } },
  ])
})

test('never lists more than you own and keeps the target price', () => {
  const items = [owned('a', 'AK'), owned('b', 'AK')]
  const both = new Map([['a', 1], ['b', 1]])
  expect(sellChanges(items, both, [listed('AK', 1)])[0]).toMatchObject({ added: 1, skipped: 1, update: { quantity: 2, targetCents: 500 } })
  expect(sellChanges(items, both, [listed('AK', 2)])).toEqual([{ assetIds: ['a', 'b'], added: 0, skipped: 2 }])
  expect(sellChanges(items, both, [listed('AK', 5)])).toEqual([{ assetIds: ['a', 'b'], added: 0, skipped: 2 }])
  expect(sellChanges(items, both, [listed('AK', 2, { inPlan: false })])[0]?.update).toMatchObject({ quantity: 2, inPlan: true })
  expect(sellChanges(items, both, [listed('AK', 2, { side: 'buy' })])[0]?.create).toMatchObject({ quantity: 2 })
})

test('a second copy can still be listed until every piece is', () => {
  const items = [owned('a', 'AK'), owned('b', 'AK'), owned('c', 'M4')]
  expect(isAllListed(items, [], 'AK')).toBe(false)
  expect(isAllListed(items, [listed('AK', 1)], 'AK')).toBe(false)
  expect(isAllListed(items, [listed('AK', 2)], 'AK')).toBe(true)
  expect(isAllListed(items, [listed('AK', 2, { inPlan: false })], 'AK')).toBe(false)
  expect(isAllListed(items, [listed('AK', 2, { side: 'buy' })], 'AK')).toBe(false)
})

test('a skin is locked only while every owned unit is locked', () => {
  const now = new Date(2026, 0, 1).getTime()
  const locked = (assetId: string, day: number) => owned(assetId, 'AK', { tradable: false, tradableAfter: new Date(2026, 0, day).getTime() })
  expect(lockText([locked('a', 5), locked('b', 2)], 'AK', now)).toBe('Handelbar ab 02.01.')
  expect(lockText([locked('a', 5), owned('b', 'AK')], 'AK', now)).toBeNull()
  expect(lockText([owned('a', 'AK', { tradable: false })], 'AK', now)).toBe('Nicht handelbar')
  expect(lockText([locked('a', 5)], 'M4', now)).toBeNull()
  expect(lockText(undefined, 'AK', now)).toBeNull()
})
