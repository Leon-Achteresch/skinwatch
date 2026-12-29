import { expect, it } from 'vitest'
import type { Contract } from '@/bindings/Contract'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { chanceAfter, fillUp, isContractSkin, ownedPicks, parseFloatInput, picksOf, slotOf, titleOf, worstCents } from './model'

const REDLINE = 'AK-47 | Redline (Field-Tested)'
const item = (name: string) => ({ name, imageUrl: null, category: null, rarityColor: null })
const owned = (assetId: string, name: string, quantity = 1): InventoryItem => ({
  assetId,
  item: item(name),
  quantity,
  marketable: true,
  tradable: true,
  tradableAfter: null,
  floatValue: 0.2,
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
})
const contract = (nets: (number | null)[], costCents: number | null): Contract => ({
  size: 10,
  inputs: [
    { item: item('a'), floatValue: 0.2, floatKnown: true, costCents: 1 },
    { item: item('b'), floatValue: 0.265, floatKnown: false, costCents: 1 },
  ],
  outcomes: nets.map((netCents, index) => ({ item: item(String(index)), floatValue: 0.1, chance: 1 / nets.length, netCents, nearBorder: false })),
  costCents,
  expectedCents: null,
  winChance: null,
  otherPrices: 0,
})

it('names a contract after the skin it mostly takes', () => {
  const picks = (name: string, count: number) => Array.from({ length: count }, () => ({ name }))
  expect(titleOf(picks(REDLINE, 10))).toBe('10 × AK-47 Redline FT')
  expect(titleOf([...picks('MP9 | Starlight Protector (Field-Tested)', 1), ...picks(REDLINE, 3), ...picks('P250 | Sand Dune (Field-Tested)', 1)])).toBe('3 × AK-47 Redline FT und 2 mehr')
  expect(titleOf([])).toBe('')
})

it('fills only the free places', () => {
  const pick = { name: REDLINE, floatValue: null, owned: false }
  const slots = fillUp([slotOf({ ...pick, name: 'first' })], pick, 5)
  expect(slots.map(({ name }) => name)).toEqual(['first', REDLINE, REDLINE, REDLINE, REDLINE])
  expect(new Set(slots.map(({ id }) => id)).size).toBe(5)
  expect(fillUp(slots, pick, 5)).toHaveLength(5)
})

it('takes at most ten suitable skins from the selection', () => {
  const items = [owned('1', REDLINE, 8), owned('2', '★ Karambit | Fade (Factory New)'), owned('3', 'Kilowatt Case', 9), owned('4', REDLINE, 8)]
  const picks = ownedPicks(items, new Map([['1', 6], ['2', 1], ['3', 9], ['4', 99]]))
  expect(picks).toHaveLength(10)
  expect(picks.every(({ name, floatValue, owned: mine }) => name === REDLINE && floatValue === 0.2 && mine)).toBe(true)
  expect([isContractSkin('P250 | Sand Dune (Field-Tested)'), isContractSkin('Sticker | Crown (Foil)')]).toEqual([true, false])
})

it('keeps guessed floats open when it copies a contract', () => {
  expect(picksOf(contract([1], 1))).toEqual([
    { name: 'a', floatValue: 0.2, owned: false },
    { name: 'b', floatValue: null, owned: false },
  ])
})

it('knows the worst case only with all prices', () => {
  expect(worstCents(contract([500, 90, 2_000], 1_000))).toBe(-910)
  expect(worstCents(contract([500, null], 1_000))).toBeNull()
  expect(worstCents(contract([500], null))).toBeNull()
})

it('adds up the chance of several contracts', () => {
  expect(chanceAfter(0.25, 3)).toBeCloseTo(0.578, 3)
})

it('reads floats with comma or point', () => {
  expect(['0,15', ' 0.15 ', '', '1,2', 'abc', '0'].map(parseFloatInput)).toEqual([0.15, 0.15, null, null, null, 0])
})
