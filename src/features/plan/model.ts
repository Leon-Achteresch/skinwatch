import type { MarketCashFlow } from '@/bindings/MarketCashFlow'
import type { Offer } from '@/bindings/Offer'
import type { Plan } from '@/bindings/Plan'
import type { PlanOptions } from '@/bindings/PlanOptions'
import type { PlanStep } from '@/bindings/PlanStep'
import type { UnplacedReason } from '@/bindings/UnplacedReason'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { rangeOf } from '@/features/compare/ranking'
import { formatMoney } from '@/lib/format'
import { useComparison } from '@/lib/queries'
import { planMoney } from './money'

export const REASON_TEXT: Record<UnplacedReason, string> = {
  noOffer: 'Kein passendes Angebot',
  targetNotReached: 'Ziel noch nicht erreicht',
  notEnoughSupply: 'Zu wenig Angebote für diese Menge',
  marketLimit: 'Braucht eine weitere Seite',
  belowPayoutMinimum: 'Unter der Mindestauszahlung',
  newAccount: 'Lohnt kein neues Konto',
}

export const warningsOf = (offers: Offer[]) => [...new Set(offers.flatMap((offer) => offer.warnings))]

export function netResult(netCents: number): { label: string; cents: number } {
  if (netCents < 0) return { label: 'Du zahlst noch', cents: -netCents }
  if (netCents > 0) return { label: 'Dir bleiben', cents: netCents }
  return { label: 'Geht genau auf', cents: 0 }
}

const isBalanceOnlyStep = ({ side, offer }: PlanStep) => side === 'sell' && offer.warnings.includes('noPayoutToGermany')

export function planWarnings(plan: Plan): string[] {
  const missing = new Set(plan.unplaced.map((unplaced) => unplaced.entryId)).size
  const balanceMarkets = new Set(plan.steps.filter(isBalanceOnlyStep).map((step) => step.offer.marketId))
  const money = planMoney(plan)
  const balanceCents = [...balanceMarkets].reduce((total, id) => total + (money.site(id)?.creditCents ?? 0), 0)
  const belowMinimumCents = plan.stuckCents - balanceCents
  const unsure = plan.steps.filter(({ side, offer }) => side === 'sell' && offer.warnings.includes('askingPriceOnly')).length
  return [
    ...(missing ? [missing === 1 ? '1 Skin ist nicht eingerechnet' : `${missing} Skins sind nicht eingerechnet`] : []),
    ...(balanceCents > 0 ? [`${formatMoney(balanceCents)} nur als Guthaben, nicht auszahlbar`] : []),
    ...(belowMinimumCents > 0 ? [`${formatMoney(belowMinimumCents)} liegen unter der Mindestauszahlung`] : []),
    ...(unsure ? [unsure === 1 ? '1 Verkaufspreis ist unsicher' : `${unsure} Verkaufspreise sind unsicher`] : []),
  ]
}

const reaches = (entry: WatchEntry, target: number) => (offer: Offer) =>
  entry.side === 'sell' ? offer.totalCents >= target : offer.totalCents <= target

export function useEntryStatus(entry: WatchEntry, plan: Plan | undefined, options: PlanOptions) {
  const steps = entry.inPlan ? (plan?.steps.filter((step) => step.entryId === entry.id) ?? []) : []
  const reason = (entry.inPlan && plan?.unplaced.find((unplaced) => unplaced.entryId === entry.id)?.reason) || null
  const placed = steps.length > 0
  const searchBest = !placed && (!entry.inPlan || reason !== null)
  const comparison = useComparison(entry.item.name, entry.quantity)
  const known = comparison.data && (options.instantOnly ? { ...comparison.data, sell: [] } : comparison.data)
  const span = known && rangeOf(known, entry.side, entry.quantity)
  const accepts = ({ warnings }: Offer) =>
    !(options.confirmedFeesOnly && warnings.includes('feesUnconfirmed')) && !(entry.side === 'buy' && warnings.includes('belowMinimum'))
  const best = (searchBest && known && rangeOf(known, entry.side, entry.quantity, accepts)?.best) || undefined
  const offers = placed ? steps.map((step) => step.offer) : best ? [best] : []
  const balanceOnly = steps.some(isBalanceOnlyStep)
  const money = plan && placed ? steps.map(planMoney(plan).step) : []
  const creditCents = money.reduce((total, step) => total + step.creditCents, 0)
  const cents = placed ? money.reduce((total, step) => total + step.cents, 0) : (best?.totalCents ?? 0) * entry.quantity
  const units = placed ? steps.reduce((total, step) => total + step.quantity, 0) : entry.quantity
  const eachCents = placed && !balanceOnly && !creditCents ? Math.round(cents / units) : null
  const range = span && {
    ...span,
    lowCents: Math.min(span.lowCents, eachCents ?? Infinity),
    highCents: Math.max(span.highCents, eachCents ?? 0),
  }
  const comparable = entry.targetCents !== null && offers.length > 0 && !balanceOnly && !creditCents
  return {
    loading: searchBest && comparison.isPending,
    muted: !placed || balanceOnly,
    reason,
    placed,
    offers,
    range,
    cents,
    creditCents,
    units,
    reached: comparable ? offers.every(reaches(entry, entry.targetCents ?? 0)) : null,
    gapCents: best && entry.targetCents !== null ? Math.abs(best.totalCents - entry.targetCents) : 0,
  }
}

export interface MarketGroup {
  marketId: string
  marketName: string
  flow: MarketCashFlow | undefined
  steps: PlanStep[]
  firstNumber: number
}

export function groupByMarket(plan: Plan): MarketGroup[] {
  const groups = [...new Set(plan.steps.map((step) => step.offer.marketId))].map((marketId) => {
    const own = plan.steps.filter((step) => step.offer.marketId === marketId)
    const sells = own.filter((step) => step.side === 'sell')
    const buys = own.filter((step) => step.side === 'buy')
    return {
      marketId,
      marketName: own[0]?.offer.marketName ?? marketId,
      flow: plan.cashFlows.find((flow) => flow.marketId === marketId),
      steps: [...sells, ...buys],
      rank: !buys.length ? 0 : sells.length ? 1 : 2,
    }
  })
  let next = 1
  return groups
    .sort((a, b) => a.rank - b.rank)
    .map(({ rank: _, ...group }) => {
      const firstNumber = next
      next += group.steps.length
      return { ...group, firstNumber }
    })
}
