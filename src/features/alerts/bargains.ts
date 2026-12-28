import type { Bargain } from '@/bindings/Bargain'

export const BUDGETS = [
  { value: 'all', label: 'Jeder Preis', cents: Infinity },
  { value: 'small', label: 'bis 10 €', cents: 1_000 },
  { value: 'middle', label: 'bis 50 €', cents: 5_000 },
  { value: 'large', label: 'bis 200 €', cents: 20_000 },
] as const

export type Budget = (typeof BUDGETS)[number]['value']

export const savedCents = ({ referenceCents, offer }: Bargain) => referenceCents - offer.totalCents
export const savedPercent = (bargain: Bargain) => Math.round((savedCents(bargain) / bargain.referenceCents) * 100)

export function splitBargains(bargains: Bargain[], budget: Budget): { wanted: Bargain[]; others: Bargain[]; doubtful: Bargain[] } {
  const { cents } = BUDGETS.find(({ value }) => value === budget)!
  const inBudget = bargains.filter(({ offer }) => offer.totalCents <= cents)
  const safe = inBudget.filter(({ checkFirst }) => !checkFirst)
  return {
    wanted: safe.filter(({ wanted }) => wanted),
    others: safe.filter(({ wanted }) => !wanted),
    doubtful: inBudget.filter(({ checkFirst }) => checkFirst),
  }
}

export const resaleGain = ({ resaleCents, offer }: Bargain) =>
  resaleCents !== null && resaleCents > offer.totalCents ? resaleCents - offer.totalCents : null
