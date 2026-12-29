import type { InventoryItem } from '@/bindings/InventoryItem'
import type { MarketStatus } from '@/bindings/MarketStatus'
import type { NewWatchEntry } from '@/bindings/NewWatchEntry'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { formatCount } from '@/lib/format'
import { WARNING_TEXT } from '@/lib/labels'

export type Sort = 'value' | 'name' | 'float'
export type Selection = ReadonlyMap<string, number>

export interface Filter {
  query: string
  category: string
  sellableOnly: boolean
  sort: Sort
}

export const NO_FILTER: Filter = { query: '', category: '', sellableOnly: false, sort: 'value' }

export const countFilters = ({ category, sellableOnly, sort }: Filter) => Number(category !== '') + Number(sellableOnly) + Number(sort !== NO_FILTER.sort)

const collator = new Intl.Collator('de', { numeric: true })
const dayFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' })
const floatFormat = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 4, maximumFractionDigits: 4 })

export const formatFloat = (value: number) => floatFormat.format(value)
export const categoryOf = (owned: InventoryItem) => owned.item.category ?? 'Sonstiges'
export const stackValue = (owned: InventoryItem) =>
  owned.bestSellCents === null ? null : owned.bestSellCents * owned.quantity
export const tradedNames = (items: InventoryItem[]) =>
  items
    .filter(({ marketable }) => marketable)
    .sort((a, b) => (stackValue(b) ?? -1) - (stackValue(a) ?? -1))
    .map(({ item }) => item.name)
export const countPieces = (items: InventoryItem[]) => items.reduce((total, owned) => total + owned.quantity, 0)

export const hiddenText = (count: number) =>
  `${formatCount(count)} ${count === 1 ? 'Gegenstand' : 'Gegenstände'} blendet Steam aus (meist Handelssperre)`

export const holdDay = ({ tradableAfter }: InventoryItem) => (tradableAfter === null ? null : dayFormat.format(tradableAfter))

export function holdText(owned: InventoryItem, now = Date.now()): string | null {
  if (owned.tradable) return null
  if (owned.tradableAfter === null) return owned.marketable ? 'Nicht handelbar' : null
  return owned.tradableAfter > now ? `Handelbar ab ${dayFormat.format(owned.tradableAfter)}` : null
}

export function lockText(items: InventoryItem[] | undefined, name: string, now = Date.now()): string | null {
  const owned = items?.filter((candidate) => candidate.item.name === name) ?? []
  if (!owned.length || owned.some((candidate) => holdText(candidate, now) === null)) return null
  const days = owned.flatMap(({ tradableAfter }) => tradableAfter ?? [])
  return days.length ? `Handelbar ab ${dayFormat.format(Math.min(...days))}` : 'Nicht handelbar'
}

const unknownLast = (a: number | null, b: number | null, direction: 1 | -1) =>
  a === null || b === null ? Number(a === null) - Number(b === null) : (a - b) * direction

const COMPARE: Record<Sort, (a: InventoryItem, b: InventoryItem) => number> = {
  value: (a, b) => unknownLast(stackValue(a), stackValue(b), -1),
  name: () => 0,
  float: (a, b) => unknownLast(a.floatValue, b.floatValue, 1),
}

export function filterItems(items: InventoryItem[], filter: Filter): InventoryItem[] {
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean)
  return items
    .filter((owned) => {
      const name = owned.item.name.toLowerCase()
      return (
        words.every((word) => name.includes(word)) &&
        (!filter.category || categoryOf(owned) === filter.category) &&
        (!filter.sellableOnly || (owned.marketable && holdText(owned) === null))
      )
    })
    .sort((a, b) => COMPARE[filter.sort](a, b) || collator.compare(a.item.name, b.item.name))
}

export const categoriesOf = (items: InventoryItem[]) => [...new Set(items.map(categoryOf))].sort(collator.compare)

const amountOf = (owned: InventoryItem, selection: Selection) =>
  Math.min(selection.get(owned.assetId) ?? 0, owned.quantity)

export function summarize(items: InventoryItem[], selection: Selection) {
  let pieces = 0
  let valueCents = 0
  let unpriced = 0
  for (const owned of items) {
    const amount = amountOf(owned, selection)
    pieces += amount
    if (owned.bestSellCents === null) unpriced += amount
    else valueCents += owned.bestSellCents * amount
  }
  return { pieces, valueCents, unpriced }
}

export interface SellChange {
  assetIds: string[]
  added: number
  skipped: number
  create?: NewWatchEntry
  update?: WatchEntry
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

export function sellChanges(items: InventoryItem[], selection: Selection, entries: WatchEntry[]): SellChange[] {
  const picked = items.filter((owned) => selection.has(owned.assetId))
  return [...new Set(picked.map((owned) => owned.item.name))].map((name) => {
    const group = picked.filter((owned) => owned.item.name === name)
    const assetIds = group.map((owned) => owned.assetId)
    const wanted = sum(group.map((owned) => amountOf(owned, selection)))
    const listed = entries.filter((entry) => entry.side === 'sell' && entry.item.name === name)
    const [first] = listed
    if (!first) return { assetIds, added: wanted, skipped: 0, create: { side: 'sell', name, quantity: wanted, targetCents: null } }
    const owned = countPieces(items.filter((candidate) => candidate.item.name === name))
    const free = owned - sum(listed.map((entry) => entry.quantity))
    const added = Math.max(0, Math.min(free, wanted))
    if (!added && first.inPlan) return { assetIds, added: 0, skipped: wanted }
    const counted = first.inPlan ? added : wanted
    return { assetIds, added: counted, skipped: wanted - counted, update: { ...first, quantity: first.quantity + added, inPlan: true } }
  })
}

export function isAllListed(items: InventoryItem[], entries: WatchEntry[], name: string): boolean {
  const listed = entries.filter((entry) => entry.side === 'sell' && entry.item.name === name)
  return !!listed[0]?.inPlan && countPieces(items.filter(({ item }) => item.name === name)) <= sum(listed.map(({ quantity }) => quantity))
}

export function marketWarnings(markets: MarketStatus[]): ReadonlyMap<string, string> {
  return new Map(
    markets.flatMap(({ info, fees, health }) => {
      const text = [
        !fees.payoutPossible && WARNING_TEXT.noPayoutToGermany,
        health === 'stale' && WARNING_TEXT.stale,
      ]
        .filter(Boolean)
        .join(', ')
      return text ? [[info.name, text] as const] : []
    }),
  )
}
