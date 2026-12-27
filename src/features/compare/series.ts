import type { PricePoint } from '@/bindings/PricePoint'

const MAX_SERIES = 4

export interface Series {
  marketId: string
  byDay: Map<number, number>
}

export const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0)

export function dailySeries(points: PricePoint[], relevance: string[], since: number): { days: number[]; series: Series[] } {
  const byMarket = new Map<string, Map<number, number>>()
  for (const { at, marketId, askCents } of [...points].sort((a, b) => a.at - b.at)) {
    if (askCents === null || at < since) continue
    const byDay = byMarket.get(marketId) ?? new Map<number, number>()
    byMarket.set(marketId, byDay.set(startOfDay(at), askCents))
  }
  const series = [...new Set([...relevance, ...byMarket.keys()])]
    .flatMap((marketId) => {
      const byDay = byMarket.get(marketId)
      return byDay ? [{ marketId, byDay }] : []
    })
    .slice(0, MAX_SERIES)
  const days = [...new Set(series.flatMap(({ byDay }) => [...byDay.keys()]))].sort((a, b) => a - b)
  return { days, series }
}

export function priceTicks(min: number, max: number): number[] {
  const rough = Math.max(1, (max - min) / 4, max / 100)
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 5].map((factor) => factor * power).find((candidate) => candidate >= rough) ?? 10 * power
  const ticks = [Math.floor(min / step) * step]
  while (ticks.length < 2 || ticks.at(-1)! < max) ticks.push(ticks.at(-1)! + step)
  return ticks
}
