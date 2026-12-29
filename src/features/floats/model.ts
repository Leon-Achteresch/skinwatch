import type { FloatOrder } from '@/bindings/FloatOrder'
import type { FloatPiece } from '@/bindings/FloatPiece'
import type { FloatQuery } from '@/bindings/FloatQuery'
import { formatCount } from '@/lib/format'

export type Filter = Omit<FloatQuery, 'name'>

export const NO_FILTER: Filter = { order: 'lowestFloat', minFloat: null, maxFloat: null, paintSeed: null, maxPriceCents: null }

export const ORDERS: { value: FloatOrder; label: string }[] = [
  { value: 'lowestFloat', label: 'Niedrigster Float' },
  { value: 'highestFloat', label: 'Höchster Float' },
  { value: 'lowestPrice', label: 'Günstigste' },
  { value: 'bestDeal', label: 'Bester Deal' },
  { value: 'newest', label: 'Neueste' },
]

export const dealOf = ({ priceCents, usualCents }: Pick<FloatPiece, 'priceCents' | 'usualCents'>) => (usualCents ? 1 - priceCents / usualCents : null)

const RANKS: Record<FloatOrder, (piece: FloatPiece) => number> = {
  lowestFloat: ({ floatValue }) => floatValue,
  highestFloat: ({ floatValue }) => -floatValue,
  lowestPrice: ({ priceCents }) => priceCents,
  bestDeal: (piece) => -(dealOf(piece) ?? -Infinity),
  newest: ({ at }) => -(at ?? 0),
}

export function arrange(pieces: FloatPiece[], { order, minFloat, maxFloat, paintSeed, maxPriceCents }: Filter): FloatPiece[] {
  const rank = RANKS[order]
  return pieces
    .filter(
      (piece) =>
        piece.floatValue >= (minFloat ?? 0) &&
        piece.floatValue <= (maxFloat ?? 1) &&
        (paintSeed === null || piece.paintSeed === paintSeed) &&
        piece.priceCents <= (maxPriceCents ?? Infinity),
    )
    .sort((a, b) => rank(a) - rank(b))
}

export const filtersIn = ({ order: _, ...limits }: Filter) => Object.values(limits).filter((limit) => limit !== null).length

export function parseFloatLimit(text: string): number | null {
  const cleaned = text.trim().replace(',', '.')
  if (!cleaned) return null
  const value = Number(cleaned)
  return value >= 0 && value <= 1 ? value : Number.NaN
}

export function parsePattern(text: string): number | null {
  const cleaned = text.trim()
  if (!cleaned) return null
  return /^\d{1,4}$/.test(cleaned) && Number(cleaned) <= 1000 ? Number(cleaned) : Number.NaN
}

const oneDigit = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 })

export function rarities({ lowRank, highRank, fadePercent, fadeRank, blueFrontPercent, blueBackPercent }: FloatPiece): string[] {
  return [
    lowRank !== null && `Nr. ${formatCount(lowRank)} niedrigster Float`,
    highRank !== null && `Nr. ${formatCount(highRank)} höchster Float`,
    fadePercent !== null && `Fade ${oneDigit.format(fadePercent)} %${fadeRank !== null ? `, Nr. ${formatCount(fadeRank)}` : ''}`,
    blueFrontPercent !== null && `Blau vorn ${oneDigit.format(blueFrontPercent)} %`,
    blueBackPercent !== null && `Blau hinten ${oneDigit.format(blueBackPercent)} %`,
  ].filter((text) => text !== false)
}
