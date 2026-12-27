import type { Comparison } from '@/bindings/Comparison'
import type { Offer } from '@/bindings/Offer'
import type { Side } from '@/bindings/Side'
import { isTrustworthy } from '@/lib/labels'

export function rankOffers(offers: Offer[], side: Side) {
  const direction = side === 'sell' ? -1 : 1
  const sorted = [...offers].sort((a, b) => direction * (a.totalCents - b.totalCents))
  const safe = sorted.filter((offer) => isTrustworthy(side, offer))
  const [best, ...others] = safe
  return {
    best,
    others,
    risky: sorted.filter((offer) => !safe.includes(offer)),
    spreadCents: best ? Math.abs((safe.at(-1) ?? best).totalCents - best.totalCents) : 0,
  }
}

export function marketsByRelevance({ sell, buy }: Pick<Comparison, 'sell' | 'buy'>): string[] {
  const ranks = [rankOffers(sell, 'sell'), rankOffers(buy, 'buy')].flatMap(({ best, others, risky }) =>
    [...(best ? [best] : []), ...others, ...risky].map(({ marketId }, rank) => ({ marketId, rank })),
  )
  return [...new Set(ranks.sort((a, b) => a.rank - b.rank).map(({ marketId }) => marketId))]
}
