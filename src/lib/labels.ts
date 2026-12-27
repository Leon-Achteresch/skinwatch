import type { Offer } from '@/bindings/Offer'
import type { PriceWarning } from '@/bindings/PriceWarning'
import type { Side } from '@/bindings/Side'

export const WARNING_TEXT: Record<PriceWarning, string> = {
  feesUnconfirmed: 'Gebühr nicht bestätigt',
  lowSupply: 'Wenig Angebote',
  priceOutlier: 'Auffälliger Preis',
  stale: 'Preis veraltet',
  noPayoutToGermany: 'Keine Auszahlung nach Deutschland',
  askingPriceOnly: 'Unsicher: keine Verkäufe bekannt',
  rarelySold: 'Selten verkauft, kann dauern',
  anyPhase: 'Preis gilt nicht für diese Phase allein',
  tradeValue: 'Tauschwert, kein Geldpreis',
  belowMinimum: 'Unter dem Mindestbetrag der Seite',
}

const MILD: PriceWarning[] = ['feesUnconfirmed', 'rarelySold', 'anyPhase', 'belowMinimum']
const RISKY: PriceWarning[] = ['tradeValue', 'priceOutlier', 'stale', 'anyPhase']

export const isSerious = (warning: PriceWarning) => !MILD.includes(warning)
export const warningTone = (warning: PriceWarning) => (isSerious(warning) ? 'warn' : 'neutral')
export const isTrustworthy = (side: Side, { warnings }: Pick<Offer, 'warnings'>) =>
  !warnings.some((warning) => RISKY.includes(warning) || (side === 'sell' && warning === 'noPayoutToGermany'))
