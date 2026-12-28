import type { Comparison } from '@/bindings/Comparison'
import type { Offer } from '@/bindings/Offer'
import type { PriceWarning } from '@/bindings/PriceWarning'
import type { Side } from '@/bindings/Side'
import { withoutPhase } from './skins'

export const WARNING_TEXT: Record<PriceWarning, string> = {
  feesUnconfirmed: 'Gebühr nicht bestätigt',
  lowSupply: 'Wenig Angebote',
  priceOutlier: 'Auffälliger Preis',
  stale: 'Preis veraltet',
  noPayoutToGermany: 'Keine Auszahlung nach Deutschland',
  askingPriceOnly: 'Unsicher: keine Verkaufsdaten',
  rarelySold: 'Selten verkauft, kann dauern',
  anyPhase: 'Gilt für irgendeine Phase',
  tradeValue: 'Tauschwert, kein Geldpreis',
  belowMinimum: 'Unter dem Mindestbetrag der Seite',
  dayOldBid: 'Gebot bis 24 h alt',
}

const MILD: PriceWarning[] = ['feesUnconfirmed', 'rarelySold', 'anyPhase', 'belowMinimum', 'dayOldBid']
const RISKY: PriceWarning[] = ['tradeValue', 'priceOutlier', 'stale']

export const isSerious = (warning: PriceWarning) => !MILD.includes(warning)
export const warningTone = (warning: PriceWarning) => (isSerious(warning) ? 'warn' : 'neutral')
export const isTrustworthy = (side: Side, { warnings, instant }: Pick<Offer, 'warnings' | 'instant'>) =>
  !warnings.some(
    (warning) => (warning === 'anyPhase' ? !instant : RISKY.includes(warning)) || (side === 'sell' && warning === 'noPayoutToGermany'),
  )

export function acceptAnyPhase(comparison: Comparison): Comparison {
  const { name } = comparison.item
  if (withoutPhase(name) !== name) return comparison
  const accept = <T extends Offer | null>(offer: T): T => offer && { ...offer, warnings: offer.warnings.filter((warning) => warning !== 'anyPhase') }
  const { sell, sellNow, buy, bestSell, bestBuy } = comparison
  return {
    ...comparison,
    sell: sell.map(accept),
    sellNow: sellNow.map(accept),
    buy: buy.map(accept),
    bestSell: accept(bestSell),
    bestBuy: accept(bestBuy),
  }
}
