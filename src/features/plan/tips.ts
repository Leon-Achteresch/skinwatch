import type { SkinInsight } from '@/bindings/SkinInsight'
import type { Side } from '@/bindings/Side'
import { alternativeText, bidPrice } from '@/features/skin/tips'
import { formatMoney } from '@/lib/format'

export const bidSavings = ({ bid }: SkinInsight) => (bid ? bid.buyNowCents - bid.costCents : 0)

export const bidText = ({ bid }: SkinInsight) =>
  bid && `Biete ${bidPrice(bid)} bei ${bid.marketName}, spart etwa ${formatMoney(bid.buyNowCents - bid.costCents)}`

export function bestTip(insight: SkinInsight | undefined, side: Side): string | null {
  if (!insight || side === 'sell') return null
  const [first] = insight.alternatives
  if (first && (first.kind === 'betterWear' || -first.differenceCents >= bidSavings(insight))) return alternativeText(first).title
  return bidText(insight)
}
