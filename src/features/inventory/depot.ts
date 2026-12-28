import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Depot } from '@/bindings/Depot'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { startOfDay } from '@/features/compare/series'
import { stackValue } from './model'

export const DAY = 86_400_000

export interface Balance {
  instantCents: number
  patientCents: number
  withoutBuyer: number
  paidCents: number
  gainCents: number | null
  withPrice: number
  sellable: number
  largest: { item: CatalogItem; share: number } | null
}

export function gainOf({ bestSellCents, purchase }: InventoryItem): number | null {
  return bestSellCents === null || purchase === null ? null : (bestSellCents - purchase.priceCents) * purchase.quantity
}

export function balanceOf(items: InventoryItem[]): Balance {
  const stacks = new Map<string, { item: CatalogItem; cents: number }>()
  let instantCents = 0
  let patientCents = 0
  let withoutBuyer = 0
  let paidCents = 0
  let gainCents: number | null = null
  let withPrice = 0
  let sellable = 0
  let totalCents = 0
  for (const owned of items) {
    if (!owned.marketable) continue
    const { item, quantity, instantSellCents, purchase } = owned
    const value = stackValue(owned) ?? 0
    const gain = gainOf(owned)
    sellable += quantity
    withPrice += purchase?.quantity ?? 0
    if (instantSellCents === null) withoutBuyer += quantity
    else {
      instantCents += instantSellCents * quantity
      patientCents += value
    }
    totalCents += value
    stacks.set(item.name, { item, cents: (stacks.get(item.name)?.cents ?? 0) + value })
    if (gain !== null && purchase) {
      gainCents = (gainCents ?? 0) + gain
      paidCents += purchase.priceCents * purchase.quantity
    }
  }
  const [top] = [...stacks.values()].sort((a, b) => b.cents - a.cents)
  return {
    instantCents,
    patientCents,
    withoutBuyer,
    paidCents,
    gainCents,
    withPrice,
    sellable,
    largest: top?.cents ? { item: top.item, share: top.cents / totalCents } : null,
  }
}

export interface DepotPoint {
  at: number
  cents: number
  estimated: boolean
  movedCents: number | null
  addedCents: number | null
}

export function depotPoints({ days, earlier }: Depot, liveCents: number, now: number): DepotPoint[] {
  const today = startOfDay(now)
  const recorded = days.map(({ day, waitCents, movedCents }, index): DepotPoint => {
    const before = days[index - 1]
    return {
      at: new Date(`${day}T00:00`).getTime(),
      cents: waitCents,
      estimated: false,
      movedCents,
      addedCents: before && movedCents !== null ? waitCents - before.waitCents - movedCents : null,
    }
  })
  const past = recorded.filter(({ at }) => at < today)
  const live = recorded.find(({ at }) => at === today)
  const first = past[0]?.at ?? today
  const guessed = earlier
    .map(({ daysAgo, cents }) => ({ at: startOfDay(today - daysAgo * DAY), cents, estimated: true, movedCents: null, addedCents: null }))
    .filter(({ at }) => at < first)
  return [...guessed, ...past, { at: today, estimated: false, movedCents: null, addedCents: null, ...live, cents: liveCents }]
}

const amount = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })
const exactFloat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 10 })
const fullDate = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
export const formatDay = (at: number) => fullDate.format(at)

const COLUMNS = ['Skin', 'Anzahl', 'Float', 'Warten je Stück', 'Sofort je Stück', 'Bezahlt je Stück', 'Gekauft am', 'Gewinn']

export function asTable(items: InventoryItem[]): string {
  const money = (cents: number | null | undefined) => (cents === null || cents === undefined ? '' : amount.format(cents / 100))
  const rows = items.map((owned) => [
    owned.item.name,
    String(owned.quantity),
    owned.floatValue === null ? '' : exactFloat.format(owned.floatValue),
    money(owned.bestSellCents),
    money(owned.instantSellCents),
    money(owned.purchase?.priceCents),
    owned.purchase?.boughtAt ? formatDay(owned.purchase.boughtAt) : '',
    money(gainOf(owned)),
  ])
  return [COLUMNS, ...rows].map((row) => row.join('\t')).join('\n')
}
