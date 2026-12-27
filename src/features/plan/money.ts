import type { MarketCashFlow } from '@/bindings/MarketCashFlow'
import type { Plan } from '@/bindings/Plan'
import type { PlanStep } from '@/bindings/PlanStep'

export interface Money {
  cents: number
  creditCents: number
}

export interface SiteMoney {
  earnedCents: number
  spentCents: number
  creditCents: number
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const priceOf = (step: PlanStep) => step.offer.priceCents * step.quantity
const standAlone = (step: PlanStep) => step.offer.totalCents * step.quantity

export function siteMoney(flow: MarketCashFlow, sales: PlanStep[]): SiteMoney {
  const { proceedsCents, purchasesCents, depositCents, payoutCents, feesCents } = flow
  const sellerFees = sum(sales.map(priceOf)) - proceedsCents
  const transferFees = feesCents - sellerFees
  const left = proceedsCents - purchasesCents + depositCents - payoutCents - transferFees
  const creditCents = Math.min(proceedsCents, Math.max(0, left))
  const earnedCents = payoutCents > 0 ? payoutCents + (depositCents > 0 ? 0 : purchasesCents) : proceedsCents - creditCents
  return { earnedCents, spentCents: earnedCents + depositCents - payoutCents, creditCents }
}

function share(cents: number, steps: PlanStep[]): number[] {
  const amounts = steps.map((step) => step.amountCents)
  const weights = sum(amounts) > 0 ? amounts : steps.map(priceOf)
  const all = sum(weights)
  let weight = 0
  let given = 0
  return weights.map((own) => {
    weight += own
    const part = Math.round((cents * weight) / all) - given
    given += part
    return part
  })
}

export function planMoney(plan: Plan) {
  const sites = new Map<string, SiteMoney>()
  const steps = new Map<PlanStep, Money>()
  for (const flow of plan.cashFlows) {
    const own = plan.steps.filter((step) => step.offer.marketId === flow.marketId)
    const sales = own.filter((step) => step.side === 'sell')
    const purchases = own.filter((step) => step.side === 'buy')
    const site = siteMoney(flow, sales)
    const [earned, credit, spent] = [share(site.earnedCents, sales), share(site.creditCents, sales), share(site.spentCents, purchases)]
    sites.set(flow.marketId, site)
    sales.forEach((step, index) => steps.set(step, { cents: earned[index]!, creditCents: credit[index]! }))
    purchases.forEach((step, index) => steps.set(step, { cents: spent[index]!, creditCents: 0 }))
  }
  const all = [...sites.values()]
  return {
    earnedCents: sum(all.map((site) => site.earnedCents)),
    spentCents: sum(all.map((site) => site.spentCents)),
    site: (marketId: string) => sites.get(marketId),
    step: (step: PlanStep): Money => steps.get(step) ?? { cents: standAlone(step), creditCents: 0 },
  }
}
