import type { FeeProfile } from '@/bindings/FeeProfile'
import { parseMoney } from '@/lib/format'

const MAX_BPS = 5_000

const decimal = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2, useGrouping: false })

const toInput = (hundredths: number) => decimal.format(hundredths / 100)

interface TierDraft {
  key: number
  from: string
  percent: string
}

export interface FeeDraft {
  sell: string
  tiers: TierDraft[]
  payout: string
  payoutFixed: string
  payoutMin: string
  deposit: string
  depositFixed: string
  purchaseMin: string
  balanceReusable: boolean
  payoutPossible: boolean
}

export const toDraft = (fees: FeeProfile): FeeDraft => ({
  sell: toInput(fees.sellBps),
  tiers: fees.sellTiers.map((tier, index) => ({
    key: index,
    from: toInput(tier.fromCents),
    percent: toInput(tier.bps),
  })),
  payout: toInput(fees.payoutBps),
  payoutFixed: toInput(fees.payoutFixedCents),
  payoutMin: toInput(fees.payoutMinCents),
  deposit: toInput(fees.depositBps),
  depositFixed: toInput(fees.depositFixedCents),
  purchaseMin: toInput(fees.purchaseMinCents),
  balanceReusable: fees.balanceReusable,
  payoutPossible: fees.payoutPossible,
})

export function parsePercent(input: string): number | null {
  const bps = parseMoney(input.replace('%', ''))
  return bps === null || Number.isNaN(bps) || bps > MAX_BPS ? null : bps
}

export function parseAmount(input: string): number | null {
  const cents = parseMoney(input) ?? 0
  return Number.isNaN(cents) ? null : cents
}

export function parseTierStart(input: string, others: string[]): number | null {
  const cents = parseAmount(input)
  return !cents || others.some((other) => parseAmount(other) === cents) ? null : cents
}

export function parseDraft(draft: FeeDraft, base: FeeProfile): FeeProfile | null {
  const sellBps = parsePercent(draft.sell)
  const payoutBps = parsePercent(draft.payout)
  const payoutFixedCents = parseAmount(draft.payoutFixed)
  const payoutMinCents = parseAmount(draft.payoutMin)
  const depositBps = parsePercent(draft.deposit)
  const depositFixedCents = parseAmount(draft.depositFixed)
  const purchaseMinCents = parseAmount(draft.purchaseMin)
  const sellTiers: FeeProfile['sellTiers'] = []
  for (const tier of draft.tiers) {
    const others = draft.tiers.filter((other) => other !== tier).map((other) => other.from)
    const fromCents = parseTierStart(tier.from, others)
    const bps = parsePercent(tier.percent)
    if (fromCents === null || bps === null) return null
    sellTiers.push({ fromCents, bps })
  }
  if (
    sellBps === null ||
    payoutBps === null ||
    payoutFixedCents === null ||
    payoutMinCents === null ||
    depositBps === null ||
    depositFixedCents === null ||
    purchaseMinCents === null
  ) {
    return null
  }
  return {
    ...base,
    sellBps,
    sellTiers: sellTiers.sort((a, b) => a.fromCents - b.fromCents),
    payoutBps,
    payoutFixedCents,
    payoutMinCents,
    depositBps,
    depositFixedCents,
    purchaseMinCents,
    balanceReusable: draft.balanceReusable,
    payoutPossible: draft.payoutPossible,
    confidence: 'user',
  }
}

function saleBalance(fees: FeeProfile, priceCents: number): number {
  const tier = fees.sellTiers.findLast((candidate) => priceCents >= candidate.fromCents)
  return priceCents * (1 - (tier?.bps ?? fees.sellBps) / 10_000)
}

export const belowPayoutMinimum = (fees: FeeProfile, priceCents: number): boolean =>
  fees.payoutPossible && saleBalance(fees, priceCents) < fees.payoutMinCents

export const belowPurchaseMinimum = (fees: FeeProfile, priceCents: number): boolean => priceCents < fees.purchaseMinCents

export function saleProceeds(fees: FeeProfile, priceCents: number): number {
  const balance = saleBalance(fees, priceCents)
  if (!fees.payoutPossible) return Math.round(balance)
  return Math.max(0, Math.round(balance * (1 - fees.payoutBps / 10_000)) - fees.payoutFixedCents)
}

export const purchaseCost = (fees: FeeProfile, priceCents: number): number =>
  Math.round(priceCents * (1 + fees.depositBps / 10_000)) + fees.depositFixedCents
