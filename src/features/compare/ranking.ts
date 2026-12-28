import type { Comparison } from '@/bindings/Comparison'
import type { Offer } from '@/bindings/Offer'
import type { Side } from '@/bindings/Side'
import { isTrustworthy } from '@/lib/labels'

export function rankOffers(offers: Offer[], side: Side) {
  const direction = side === 'sell' ? -1 : 1
  const sorted = [...offers].sort((a, b) => direction * (a.totalCents - b.totalCents))
  const trusted = sorted.filter((offer) => isTrustworthy(side, offer))
  const payable = trusted.filter(({ warnings }) => !warnings.includes('belowMinimum'))
  const safe = payable.length ? payable : trusted
  const [best, ...others] = safe
  return {
    best,
    others,
    risky: sorted.filter((offer) => !safe.includes(offer)),
    spreadCents: best ? Math.abs((safe.at(-1) ?? best).totalCents - best.totalCents) : 0,
  }
}

type Offers = Pick<Comparison, 'sell' | 'sellNow' | 'buy'>

export function rangeOf({ sell, sellNow, buy }: Offers, side: Side, quantity = 1, accepts: (offer: Offer) => boolean = () => true) {
  const instant = side === 'sell' ? sellNow.filter(({ count }) => (count ?? 1) >= quantity) : []
  const { best, others } = rankOffers([...(side === 'sell' ? sell : buy), ...instant].filter(accepts), side)
  if (!best) return null
  const listed = others.filter((offer) => !instant.includes(offer))
  const shown = [best, ...(listed.length || !instant.includes(best) ? listed : others)]
  const totals = shown.map(({ totalCents }) => totalCents)
  return { best, lowCents: Math.min(...totals), highCents: Math.max(...totals), sites: new Set(shown.map(({ marketId }) => marketId)).size }
}

export function marketsByRelevance({ sell, buy }: Pick<Comparison, 'sell' | 'buy'>): string[] {
  const ranks = [rankOffers(sell, 'sell'), rankOffers(buy, 'buy')].flatMap(({ best, others, risky }) =>
    [...(best ? [best] : []), ...others, ...risky].map(({ marketId }, rank) => ({ marketId, rank })),
  )
  return [...new Set(ranks.sort((a, b) => a.rank - b.rank).map(({ marketId }) => marketId))]
}
