import type { CatalogItem } from '@/bindings/CatalogItem'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutDraft } from '@/bindings/LoadoutDraft'
import type { LoadoutOption } from '@/bindings/LoadoutOption'
import type { LoadoutSkin } from '@/bindings/LoadoutSkin'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import type { PriceRange } from '@/bindings/PriceRange'
import type { SkinVariant } from '@/bindings/SkinVariant'
import type { Team } from '@/bindings/Team'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { rarityName } from '@/features/compare/rarity'
import { WEARS } from '@/lib/skins'
import { fitsSlot, isShared, otherTeam } from './slots'

export type Names = ReadonlySet<string>

export interface Choice {
  item: CatalogItem
  buy: PriceRange | null
  owned: boolean
}

export const draftOf = ({ id, name, budgetCents, slots }: Loadout): LoadoutDraft => ({ id, name, budgetCents, slots })

export function choicesOf({ slots, skins }: Pick<Loadout, 'slots' | 'skins'>, owned: Names): Choice[] {
  return [...new Set(slots.flatMap(({ skin }) => skin ?? []))].map((name) => {
    const variant = skins.find((skin) => skin.name === name)?.conditions.find(({ item }) => item.name === name)
    return {
      item: variant?.item ?? { name, imageUrl: null, category: null, rarityColor: null },
      buy: variant?.buy ?? null,
      owned: owned.has(name),
    }
  })
}

const costOf = (choices: Choice[]) => choices.reduce((total, { buy }) => total + (buy?.lowCents ?? 0), 0)

export function summarize(choices: Choice[]) {
  const owned = choices.filter((choice) => choice.owned)
  const missing = choices.filter((choice) => !choice.owned)
  return {
    owned,
    missing,
    ownedCents: costOf(owned),
    missingCents: costOf(missing),
    unpriced: missing.filter(({ buy }) => !buy).length,
    unpricedInAll: choices.filter(({ buy }) => !buy).length,
  }
}

export const countFilled = (slots: LoadoutSlot[]) => slots.filter(({ skin }) => skin !== null).length

export const priciest = (choices: Choice[]): Choice | undefined =>
  [...choices].sort((a, b) => (b.buy?.lowCents ?? 0) - (a.buy?.lowCents ?? 0))[0]

export function showpiece(slots: LoadoutSlot[], team: Team, choices: Choice[]): number {
  const own = slots.map((slot, index) => ({ ...slot, index })).filter((slot) => slot.team === team)
  const best = priciest(choices.filter(({ item }) => own.some(({ skin }) => skin === item.name)))
  return own.find(({ skin, group }) => (best ? skin === best.item.name : group === 'rifle'))!.index
}

const NICE = [1, 1.5, 2, 3, 4, 5, 6, 8, 10]
const NICE_STEPS = [5, 2, 1]
const LOWEST_SCALE = 10_000
const LOWEST_PRICE_STEP = 200

function niceAbove(cents: number): number {
  const power = 10 ** Math.floor(Math.log10(cents))
  return NICE.map((factor) => factor * power).find((step) => step >= cents)!
}

export function budgetScale(missingCents: number, budgetCents: number | null) {
  const topCents = niceAbove(Math.max(missingCents * 1.5, budgetCents ?? 0, LOWEST_SCALE))
  const power = 10 ** Math.floor(Math.log10(topCents / 40))
  const stepCents = NICE_STEPS.map((factor) => factor * power).find((cents) => cents <= topCents / 40)!
  return { topCents, stepCents }
}

export function priceSteps(options: LoadoutOption[]): number[] {
  const prices = options.flatMap(({ lowCents }) => lowCents ?? []).sort((a, b) => a - b)
  const steps = [0.25, 0.5, 0.75].map((share) => niceAbove(Math.max(prices[Math.floor(prices.length * share)] ?? 0, LOWEST_PRICE_STEP)))
  return [...new Set(steps)].filter((step) => step < prices.at(-1)!)
}

export function budgetLeft(budgetCents: number, slots: LoadoutSlot[], choices: Choice[], added: Choice): number {
  const kept = choices.filter(({ item }) => item.name !== added.item.name && slots.some(({ skin }) => skin === item.name))
  return budgetCents - summarize([...kept, added]).missingCents
}

export function counterpart(slots: LoadoutSlot[], index: number, weapon: string | null): number {
  const slot = { ...slots[index]!, weapon }
  if (!isShared(slot)) return -1
  const others = slots.map((other, at) => ({ ...other, at })).filter(({ team, group }) => team === otherTeam(slot.team) && group === slot.group)
  return (others.find((other) => other.weapon === weapon) ?? others.find((other) => other.skin === null))?.at ?? -1
}

export function place(slots: LoadoutSlot[], index: number, next: Pick<LoadoutSlot, 'weapon' | 'skin'>, both: boolean): LoadoutSlot[] {
  const before = slots[index]!
  const other = counterpart(slots, index, next.weapon)
  const wasBoth = before.skin !== null && slots[other]?.skin === before.skin
  return slots.map((slot, at) => {
    if (at === index) return { ...slot, ...next }
    if (at !== other) return slot
    if (both && (next.skin !== null || wasBoth)) return { ...slot, ...next }
    return !both && wasBoth && next.skin === before.skin ? { ...slot, skin: null } : slot
  })
}

export function prefill(slots: LoadoutSlot[], items: InventoryItem[], selling: Names): LoadoutSlot[] {
  const byValue = items
    .filter(({ item }) => item.category !== null && !selling.has(item.name))
    .sort((a, b) => (b.bestSellCents ?? 0) - (a.bestSellCents ?? 0))
  return slots.map((slot) => ({ ...slot, skin: byValue.find(({ item }) => fitsSlot(slot, item))?.item.name ?? null }))
}

export const applyChanges = (slots: LoadoutSlot[], changes: Change[]): LoadoutSlot[] =>
  slots.map((slot) => ({ ...slot, skin: changes.find(({ from }) => from.item.name === slot.skin)?.to.item.name ?? slot.skin }))

export interface Change {
  from: SkinVariant
  to: SkinVariant
}

interface Fit {
  cents: number
  changes: Change[]
}

const wearIndex = ({ wear }: SkinVariant) => WEARS.findIndex(({ name }) => name === wear)

export function cheaperConditions(skins: LoadoutSkin[], owned: Names, budgetCents: number): Fit & { fits: boolean } {
  let byLoss = new Map<number, Fit>([[0, { cents: 0, changes: [] }]])
  for (const { name, conditions } of skins) {
    const from = conditions.find(({ item }) => item.name === name)
    if (!from?.buy || owned.has(name)) continue
    const options = [from, ...conditions.filter((to) => to !== from)].flatMap((to) => {
      const cents = owned.has(to.item.name) ? 0 : to.buy?.lowCents
      if (cents === undefined || (to !== from && cents >= from.buy!.lowCents)) return []
      const steps = Math.max(0, wearIndex(to) - wearIndex(from))
      return { cents, loss: steps * steps, changes: to === from ? [] : [{ from, to }] }
    })
    const next: typeof byLoss = new Map()
    for (const [loss, fit] of byLoss) {
      for (const option of options) {
        const total = loss + option.loss
        const cents = fit.cents + option.cents
        if (cents < (next.get(total)?.cents ?? Infinity)) next.set(total, { cents, changes: [...fit.changes, ...option.changes] })
      }
    }
    byLoss = next
  }
  const all = [...byLoss].sort(([a], [b]) => a - b).map(([, fit]) => fit)
  const affordable = all.find(({ cents }) => cents <= budgetCents)
  if (affordable) return { ...affordable, fits: true }
  return { ...all.reduce((a, b) => (b.cents < a.cents ? b : a)), fits: false }
}

export const toBuy = (missing: Choice[], entries: WatchEntry[]): string[] => {
  const listed = new Set(entries.filter(({ side }) => side === 'buy').map(({ item }) => item.name))
  return missing.map(({ item }) => item.name).filter((name) => !listed.has(name))
}

export const sellingOwned = (owned: Choice[], items: InventoryItem[], entries: WatchEntry[]): WatchEntry[] =>
  entries.filter(({ side, item, quantity }) => {
    const pieces = items.filter((candidate) => candidate.item.name === item.name).reduce((total, candidate) => total + candidate.quantity, 0)
    return side === 'sell' && quantity >= pieces && owned.some((choice) => choice.item.name === item.name)
  })

export type Sort = 'priciest' | 'cheapest' | 'name'

export interface OptionFilter {
  query: string
  type: string
  rarity: string
  maxCents: number | null
  sort: Sort
}

const collator = new Intl.Collator('de', { numeric: true })

export const typeOf = ({ name }: CatalogItem) => name.split(' | ')[0]!.replace(/^★ /, '')

export function filterOptions(options: LoadoutOption[], { query, type, rarity, maxCents, sort }: OptionFilter): LoadoutOption[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const direction = sort === 'cheapest' ? 1 : -1
  const byPrice = (a: number | null, b: number | null) =>
    a === null || b === null ? Number(a === null) - Number(b === null) : (a - b) * direction
  return options
    .filter(({ item, lowCents, collections }) => {
      const text = [item.name, ...collections].join(' ').toLowerCase()
      return (
        words.every((word) => text.includes(word)) &&
        (!type || typeOf(item) === type) &&
        (!rarity || rarityName(item) === rarity) &&
        (maxCents === null || (lowCents !== null && lowCents <= maxCents))
      )
    })
    .sort((a, b) => (sort === 'name' ? 0 : byPrice(a.lowCents, b.lowCents)) || collator.compare(a.item.name, b.item.name))
}

export function startVariant(variants: SkinVariant[], maxCents: number | null): SkinVariant | undefined {
  const priced = variants.filter(({ edition, buy }) => edition === 'normal' && buy)
  const affordable = maxCents === null ? [] : priced.filter(({ buy }) => buy!.lowCents <= maxCents)
  const [best] = affordable.sort((a, b) => wearIndex(a) - wearIndex(b) || a.buy!.lowCents - b.buy!.lowCents)
  return best ?? priced.sort((a, b) => a.buy!.lowCents - b.buy!.lowCents)[0] ?? variants[0]
}
