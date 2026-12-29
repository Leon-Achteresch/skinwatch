import type { CatalogItem } from '@/bindings/CatalogItem'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { SkinInsight } from '@/bindings/SkinInsight'
import { type Decorated, isDecorated } from '@/components/ui/Decor'
import { gainOf } from '@/features/inventory/depot'
import { countPieces, stackValue } from '@/features/inventory/model'
import { groupBy } from '@/lib/group'

export type Order = 'value' | 'up' | 'down'

export interface Position {
  item: CatalogItem
  decor: Decorated
  pieces: number
  valueCents: number | null
  gainCents: number | null
  trendBps: number | null
  changeCents: number | null
}

const total = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) : null)

export function positionsOf(items: InventoryItem[], insights: SkinInsight[]): Position[] {
  const signals = new Map(insights.map(({ item, signal }) => [item.name, signal]))
  const groups = groupBy(items.filter(({ marketable }) => marketable), ({ item }) => item.name)
  return [...groups].map(([name, owned]) => {
    const signal = signals.get(name)
    const pieces = countPieces(owned)
    const { trendBps = null, weekMedianCents: week = null, monthMedianCents: month = null } = signal && signal.advice !== 'tooFewSales' ? signal : {}
    return {
      item: owned[0]!.item,
      decor: owned.find(isDecorated) ?? {},
      pieces,
      valueCents: total(owned.flatMap((stack) => stackValue(stack) ?? [])),
      gainCents: total(owned.flatMap((stack) => gainOf(stack) ?? [])),
      trendBps,
      changeCents: trendBps === null || week === null || month === null ? null : (week - month) * pieces,
    }
  })
}

export function ordered(positions: Position[], order: Order): Position[] {
  if (order === 'value') return [...positions].sort((a, b) => (b.valueCents ?? -1) - (a.valueCents ?? -1))
  const direction = order === 'up' ? 1 : -1
  return positions
    .filter(({ changeCents }) => (changeCents ?? 0) * direction > 0)
    .sort((a, b) => (b.changeCents! - a.changeCents!) * direction)
}
