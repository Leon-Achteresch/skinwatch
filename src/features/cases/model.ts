import type { CaseReturn } from '@/bindings/CaseReturn'

export const isCase = (name: string) => / Case( \d)?$/.test(name)

export type Order = 'roi' | 'trend' | 'price'

export const costOf = ({ caseCents, keyCents }: CaseReturn) => caseCents + keyCents

export const roiOf = (value: CaseReturn) => value.contentsCents / costOf(value) - 1

const COMPARE: Record<Order, (a: CaseReturn, b: CaseReturn) => number> = {
  roi: (a, b) => roiOf(b) - roiOf(a),
  trend: (a, b) => (b.trendBps ?? -Infinity) - (a.trendBps ?? -Infinity),
  price: (a, b) => a.caseCents - b.caseCents,
}

export const ordered = (cases: CaseReturn[], order: Order) => [...cases].sort(COMPARE[order])

export interface Share {
  color: string
  width: number
}

export function sharesOf(value: CaseReturn): { shares: Share[]; cost: number } {
  const cost = costOf(value)
  const most = Math.max(cost, value.contentsCents)
  return {
    shares: value.tiers.map(({ color, chance, averageCents }) => ({ color, width: (chance * averageCents) / most })),
    cost: cost / most,
  }
}
