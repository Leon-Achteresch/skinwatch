import type { InventoryItem } from '@/bindings/InventoryItem'
import type { PlanStep } from '@/bindings/PlanStep'
import type { SiteDeal } from '@/bindings/SiteDeal'
import type { SiteWish } from '@/bindings/SiteWish'
import type { UnplacedEntry } from '@/bindings/UnplacedEntry'
import type { UnplacedReason } from '@/bindings/UnplacedReason'
import { groupBy } from '@/lib/group'

export const wishesOf = (items: InventoryItem[]): SiteWish[] =>
  [...groupBy(items, ({ item }) => item.name)].map(([name, same]) => ({ name, quantity: same.reduce((total, { quantity }) => total + quantity, 0) }))

export const canSell = ({ marketable, bestSellCents }: InventoryItem) => marketable && bestSellCents !== null

export interface Fact {
  good: boolean
  text: string
}

export function factsOf({ plan, payoutPossible, balanceReusable, trades }: SiteDeal, selling: boolean, buying: boolean): Fact[] {
  const missing = plan.unplaced.length
  const facts: Fact[] = [{ good: !missing, text: missing ? `${missing} ${missing === 1 ? 'Skin fehlt' : 'Skins fehlen'} hier` : 'Alles auf dieser Seite' }]
  if (trades) return [...facts, { good: true, text: 'Direkt tauschen' }]
  if (selling && buying) facts.push({ good: balanceReusable, text: balanceReusable ? 'Erlös zahlt den Kauf' : 'Erlös erst auszahlen' })
  if (selling) facts.push({ good: payoutPossible, text: payoutPossible ? 'Auszahlung aufs Konto' : 'Nur Guthaben' })
  return facts
}

export function headlineOf({ plan, trades }: SiteDeal, selling: boolean): { cents: number; text: string } {
  if (plan.netCents < 0) return { cents: -plan.netCents, text: selling ? 'Du zahlst noch dazu' : 'Du zahlst' }
  if (trades) return { cents: plan.stuckCents, text: 'Bleibt dir als Guthaben' }
  return { cents: plan.netCents, text: selling ? 'Du bekommst raus' : 'Kostet nichts' }
}

export const reasonOf = ({ side, reason }: UnplacedEntry) => (side === 'sell' && reason === 'noOffer' ? 'kauft diese Seite gerade nicht' : REASONS[reason])

export function actionOf({ side, offer }: PlanStep, trades: boolean): string {
  if (trades) return side === 'buy' ? 'Dafür bekommst du' : 'Eintauschen'
  if (side === 'buy') return 'Kaufen'
  return offer.instant ? 'Sofort verkaufen' : 'Einstellen'
}

const REASONS: Record<UnplacedReason, string> = {
  noOffer: 'gibt es hier gerade nicht',
  targetNotReached: 'Wunschpreis nicht erreicht',
  notEnoughSupply: 'zu wenige Stücke',
  marketLimit: 'gibt es hier gerade nicht',
  belowPayoutMinimum: 'zu billig für diese Seite',
  newAccount: 'gibt es hier gerade nicht',
}
