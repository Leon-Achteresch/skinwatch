import { expect, test } from 'vitest'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { LoadoutOption } from '@/bindings/LoadoutOption'
import type { LoadoutSkin } from '@/bindings/LoadoutSkin'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import type { PriceRange } from '@/bindings/PriceRange'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { WEARS } from '@/lib/skins'
import {
  applyChanges, budgetLeft, budgetScale, cheaperConditions, type Choice, choicesOf, counterpart, filterOptions, type OptionFilter, place, prefill,
  priceSteps, sellingOwned, showpiece, startVariant, summarize, toBuy,
} from './model'
import { emptySlots, fitsSlot, skinParts, weaponsFor } from './slots'

const NOBODY = new Set<string>()
const item = (name: string, category = 'Gewehr', rarityColor: string | null = null): CatalogItem => ({ name, imageUrl: null, category, rarityColor })
const range = (cents: number): PriceRange => ({
  lowCents: cents,
  lowMarketId: 'a',
  lowMarketName: 'A',
  highCents: cents,
  highMarketId: 'a',
  highMarketName: 'A',
  offers: 1,
})
const skin = (family: string, wear: string, prices: (number | null)[]): LoadoutSkin => ({
  name: `${family} (${wear})`,
  conditions: WEARS.map(({ name }, index) => ({
    item: item(`${family} (${name})`),
    wear: name,
    edition: 'normal',
    phase: null,
    buy: prices[index] == null ? null : range(prices[index]),
  })),
})
const inventoryItem = (name: string, category: string, bestSellCents: number, quantity = 1): InventoryItem => ({
  assetId: name,
  item: item(name, category),
  quantity,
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
  bestSellCents,
  bestSellMarket: null,
  instantSellCents: null,
  purchase: null,
})
const entry = (side: WatchEntry['side'], name: string, quantity = 1): WatchEntry => ({
  id: 1,
  side,
  item: item(name),
  quantity,
  targetCents: null,
  alertEnabled: true,
  inPlan: true,
  createdAt: 0,
})
const at = (slots: LoadoutSlot[], team: LoadoutSlot['team'], weapon: string) => slots.findIndex((slot) => slot.team === team && slot.weapon === weapon)
const skinsOf = (slots: LoadoutSlot[]) => slots.flatMap(({ team, skin: name }) => (name ? [`${team} ${name}`] : []))

const AWP = 'AWP | Asiimov (Field-Tested)'
const AK = 'AK-47 | Redline (Field-Tested)'

test('each side has the twenty places of the game, no weapon twice', () => {
  for (const team of ['t', 'ct'] as const) {
    const slots = emptySlots().filter((slot) => slot.team === team)
    const weapons = slots.flatMap(({ weapon }) => weapon ?? [])
    expect(slots).toHaveLength(20)
    expect(new Set(weapons).size).toBe(weapons.length)
  }
  expect(weaponsFor('rifle', 'ct')).not.toContain('AK-47')
  expect(weaponsFor('rifle', 't')).not.toContain('M4A4')
})

test('a shared weapon goes on both sides, one side only when asked, and costs once', () => {
  const slots = emptySlots()
  const index = at(slots, 't', 'AWP')
  const both = place(slots, index, { weapon: 'AWP', skin: AWP }, true)
  expect(skinsOf(both)).toEqual([`t ${AWP}`, `ct ${AWP}`])
  const skins = [skin('AWP | Asiimov', 'Field-Tested', [null, null, 9000])]
  expect(summarize(choicesOf({ slots: both, skins }, NOBODY))).toMatchObject({ missingCents: 9000, ownedCents: 0, unpriced: 0 })
  expect(summarize(choicesOf({ slots: both, skins: [] }, new Set([AWP])))).toMatchObject({ unpriced: 0, unpricedInAll: 1 })

  expect(skinsOf(place(slots, index, { weapon: 'AWP', skin: AWP }, false))).toEqual([`t ${AWP}`])
  expect(skinsOf(place(both, index, { weapon: 'AWP', skin: AWP }, false))).toEqual([`t ${AWP}`])
  expect(skinsOf(place(both, index, { weapon: 'AWP', skin: null }, true))).toEqual([])
})

test('a one-sided weapon never touches the other side', () => {
  const slots = emptySlots()
  const index = at(slots, 't', 'AK-47')
  expect(counterpart(slots, index, 'AK-47')).toBe(-1)
  expect(skinsOf(place(slots, index, { weapon: 'AK-47', skin: AK }, true))).toEqual([`t ${AK}`])
})

test('removing one side keeps a different skin on the other', () => {
  const slots = emptySlots()
  const mixed = place(place(slots, at(slots, 't', 'AWP'), { weapon: 'AWP', skin: AWP }, false), at(slots, 'ct', 'AWP'), { weapon: 'AWP', skin: 'AWP | Fade (Factory New)' }, false)
  expect(skinsOf(place(mixed, at(slots, 't', 'AWP'), { weapon: 'AWP', skin: null }, true))).toEqual(['ct AWP | Fade (Factory New)'])
})

test('a new loadout starts with the best owned skins that are not for sale', () => {
  const items = [
    inventoryItem(AK, 'Gewehr', 2000),
    inventoryItem('AK-47 | Slate (Field-Tested)', 'Gewehr', 400),
    inventoryItem('AWP | Fade (Factory New)', 'Gewehr', 90_000),
    inventoryItem('★ StatTrak™ Karambit | Fade (Factory New)', 'Messer', 100_000),
    inventoryItem('Kilowatt Case', 'Kiste', 50),
  ]
  expect(skinsOf(prefill(emptySlots(), items, new Set(['AWP | Fade (Factory New)'])))).toEqual([
    't ★ StatTrak™ Karambit | Fade (Factory New)',
    `t ${AK}`,
    'ct ★ StatTrak™ Karambit | Fade (Factory New)',
  ])
})

test('a skin that the catalog does not know yet stays out of the first loadout', () => {
  const unknown = inventoryItem('AK-47 | Brand New (Factory New)', 'Gewehr', 90_000)
  const items = [{ ...unknown, item: { ...unknown.item, category: null } }, inventoryItem(AK, 'Gewehr', 1000)]
  expect(skinsOf(prefill(emptySlots(), items, NOBODY))).toEqual([`t ${AK}`])
})

test('agents only fit their own side and show their name first', () => {
  const agent = item("Cmdr. Mae 'Dead Cold' Jamison | SWAT", 'Agent')
  expect(fitsSlot({ team: 'ct', group: 'agent', weapon: null }, agent)).toBe(true)
  expect(fitsSlot({ team: 't', group: 'agent', weapon: null }, agent)).toBe(false)
  expect(skinParts(agent.name)).toMatchObject({ title: "Cmdr. Mae 'Dead Cold' Jamison", subtitle: 'SWAT' })
  expect(skinParts('★ Butterfly Knife')).toMatchObject({ title: 'Butterfly Knife', subtitle: null })
})

test('the budget is met with the fewest wear steps, the cheaper way when two are equal', () => {
  const skins = [
    skin('AK-47 | Vulcan', 'Factory New', [60_000, 38_000, 25_000, 20_000, 16_000]),
    skin('AWP | Neo-Noir', 'Factory New', [9000, 4600, 3900, 3800, 3700]),
  ]
  const oneStep = cheaperConditions(skins, NOBODY, 65_000)
  expect(oneStep.fits).toBe(true)
  expect(oneStep.changes.map(({ to }) => to.item.name)).toEqual(['AK-47 | Vulcan (Minimal Wear)'])
  expect(oneStep.cents).toBe(47_000)

  const spread = cheaperConditions(skins, NOBODY, 43_000)
  expect(spread.changes.map(({ to }) => to.wear)).toEqual(['Minimal Wear', 'Minimal Wear'])
  expect(spread.cents).toBe(42_600)
})

test('owned skins stay as they are, a worn copy you own costs nothing', () => {
  const skins = [skin('AK-47 | Vulcan', 'Factory New', [60_000, 38_000, 25_000]), skin('AWP | Neo-Noir', 'Factory New', [9000, 4600, 3900])]
  const owned = new Set(['AK-47 | Vulcan (Factory New)', 'AWP | Neo-Noir (Field-Tested)'])
  const fit = cheaperConditions(skins, owned, 1000)
  expect(fit).toMatchObject({ fits: true, cents: 0 })
  expect(fit.changes.map(({ to }) => to.item.name)).toEqual(['AWP | Neo-Noir (Field-Tested)'])
})

test('an unreachable budget reports the cheapest total', () => {
  const skins = [skin('AWP | Neo-Noir', 'Factory New', [9000, 4600, 3900, 3800, 3700])]
  expect(cheaperConditions(skins, NOBODY, 100)).toMatchObject({ fits: false, cents: 3700 })
})

test('changes reach both sides', () => {
  const skins = [skin('AWP | Neo-Noir', 'Factory New', [9000, 4600])]
  const slots = place(emptySlots(), at(emptySlots(), 't', 'AWP'), { weapon: 'AWP', skin: 'AWP | Neo-Noir (Factory New)' }, true)
  const { changes } = cheaperConditions(skins, NOBODY, 5000)
  expect(skinsOf(applyChanges(slots, changes))).toEqual(['t AWP | Neo-Noir (Minimal Wear)', 'ct AWP | Neo-Noir (Minimal Wear)'])
})

test('only missing skins that are not listed yet go on the buy list', () => {
  const slots = place(place(emptySlots(), at(emptySlots(), 't', 'AWP'), { weapon: 'AWP', skin: AWP }, true), at(emptySlots(), 't', 'AK-47'), { weapon: 'AK-47', skin: AK }, false)
  const { missing } = summarize(choicesOf({ slots, skins: [] }, NOBODY))
  expect(toBuy(missing, [entry('buy', AWP), entry('sell', AK)])).toEqual([AK])
})

test('warns about a loadout skin only when every copy is for sale', () => {
  const slots = place(emptySlots(), at(emptySlots(), 't', 'AK-47'), { weapon: 'AK-47', skin: AK }, false)
  const { owned } = summarize(choicesOf({ slots, skins: [] }, new Set([AK])))
  expect(sellingOwned(owned, [inventoryItem(AK, 'Gewehr', 2000)], [entry('sell', AK)])).toHaveLength(1)
  expect(sellingOwned(owned, [inventoryItem(AK, 'Gewehr', 2000, 2)], [entry('sell', AK)])).toHaveLength(0)
})

test('filters by words, collection, model and price, unknown prices last', () => {
  const option = (name: string, lowCents: number | null, collections: string[] = []): LoadoutOption => ({
    item: item(name, 'Messer'),
    variants: 1,
    anyPhase: false,
    lowCents,
    highCents: lowCents,
    collections,
  })
  const options = [
    option('★ Karambit | Fade (Factory New)', 150_000, ['The Chroma Collection']),
    option('★ Karambit | Lore (Factory New)', null),
    option('★ Bayonet | Fade (Factory New)', 40_000),
  ]
  const none: OptionFilter = { query: '', type: '', rarity: '', maxCents: null, sort: 'cheapest' }
  const names = (patch: Partial<OptionFilter>) => filterOptions(options, { ...none, ...patch }).map(({ item: { name } }) => name.slice(2, -14))
  expect(names({})).toEqual(['Bayonet | Fade', 'Karambit | Fade', 'Karambit | Lore'])
  expect(names({ sort: 'priciest' })).toEqual(['Karambit | Fade', 'Bayonet | Fade', 'Karambit | Lore'])
  expect(names({ query: 'fade kara' })).toEqual(['Karambit | Fade'])
  expect(names({ query: 'chroma' })).toEqual(['Karambit | Fade'])
  expect(names({ type: 'Bayonet' })).toEqual(['Bayonet | Fade'])
  expect(names({ maxCents: 50_000 })).toEqual(['Bayonet | Fade'])
})

test('starts with the best condition the maximum allows, else the cheapest', () => {
  const { conditions } = skin('AWP | Neo-Noir', 'Factory New', [9000, 4600, 3900, 3800, null])
  expect(startVariant(conditions, 5000)?.wear).toBe('Minimal Wear')
  expect(startVariant(conditions, null)?.wear).toBe('Well-Worn')
  expect(startVariant(conditions, 100)?.wear).toBe('Well-Worn')
})

const choice = (name: string, cents: number | null, owned = false): Choice => ({ item: item(name), buy: cents === null ? null : range(cents), owned })

test('the budget scale has round ends, enough room and whole steps', () => {
  for (const [missing, budget, top, step] of [
    [0, null, 10_000, 200],
    [17_271, null, 30_000, 500],
    [17_271, 45_000, 50_000, 1_000],
    [250_000, null, 400_000, 10_000],
  ] as const) {
    expect(budgetScale(missing, budget)).toEqual({ topCents: top, stepCents: step })
    expect(top % step).toBe(0)
  }
})

test('the stage starts with the most valuable skin of the side, else with the first rifle', () => {
  const empty = emptySlots()
  expect(showpiece(empty, 'ct', [])).toBe(at(empty, 'ct', 'M4A1-S'))
  const ak = place(empty, at(empty, 't', 'AK-47'), { weapon: 'AK-47', skin: 'cheap' }, false)
  const slots = place(ak, at(empty, 't', 'MP7'), { weapon: 'MP7', skin: 'dear' }, false)
  expect(showpiece(slots, 't', [choice('cheap', 100), choice('dear', 900)])).toBe(at(slots, 't', 'MP7'))
  expect(showpiece(slots, 't', [choice('cheap', null), choice('dear', null)])).toBe(at(slots, 't', 'AK-47'))
})

test('price filters follow the prices of the weapon', () => {
  const options = (prices: (number | null)[]): LoadoutOption[] =>
    prices.map((lowCents) => ({ item: item('AK-47 | A (Factory New)'), variants: 1, anyPhase: false, lowCents, highCents: lowCents, collections: [] }))
  expect(priceSteps(options([20, 90, 310, 900, 4_100, 61_000, null, 2_300]))).toEqual([200, 1_000, 5_000])
  expect(priceSteps(options([21_000, 34_000, 90_000, 210_000]))).toEqual([40_000, 100_000])
  expect(priceSteps(options([30, 50]))).toEqual([])
  expect(priceSteps([])).toEqual([])
})

test('the budget preview counts a skin once and forgets the one it replaces', () => {
  const slots = emptySlots()
  const ak = at(slots, 't', 'AK-47')
  const now = place(place(slots, ak, { weapon: 'AK-47', skin: 'old' }, false), at(slots, 't', 'AWP'), { weapon: 'AWP', skin: 'awp' }, true)
  const choices = [choice('old', 5_000), choice('awp', 2_000)]
  const next = place(now, ak, { weapon: 'AK-47', skin: 'new' }, false)
  expect(budgetLeft(10_000, next, choices, choice('new', 3_000))).toBe(5_000)
  expect(budgetLeft(4_000, next, choices, choice('new', 3_000))).toBe(-1_000)
  expect(budgetLeft(10_000, now, choices, choices[1]!)).toBe(3_000)
})
