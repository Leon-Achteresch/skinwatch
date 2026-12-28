import type { CatalogItem } from '@/bindings/CatalogItem'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { SkinInsight } from '@/bindings/SkinInsight'

const SHOWN = 3
const SMALLEST_TREND_BPS = 100

export interface Mover {
  item: CatalogItem
  pieces: number
  trendBps: number
  changeCents: number
}

export function movers(items: InventoryItem[], insights: SkinInsight[]): { up: Mover[]; down: Mover[] } {
  const pieces = new Map<string, number>()
  for (const { item, quantity } of items) pieces.set(item.name, (pieces.get(item.name) ?? 0) + quantity)
  const moved = insights.flatMap(({ item, signal }): Mover[] => {
    const { advice, trendBps, weekMedianCents: week, monthMedianCents: month } = signal
    const count = pieces.get(item.name)
    if (!count || advice === 'tooFewSales' || trendBps === null || week === null || month === null) return []
    if (Math.abs(trendBps) < SMALLEST_TREND_BPS) return []
    return [{ item, pieces: count, trendBps, changeCents: (week - month) * count }]
  })
  const by = (direction: 1 | -1) =>
    moved
      .filter(({ changeCents }) => changeCents * direction > 0)
      .sort((a, b) => (b.changeCents - a.changeCents) * direction)
      .slice(0, SHOWN)
  return { up: by(1), down: by(-1) }
}
