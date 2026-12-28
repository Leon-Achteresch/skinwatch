import type { Alternative } from '@/bindings/Alternative'
import type { BidTip } from '@/bindings/BidTip'
import type { PricePoint } from '@/bindings/PricePoint'
import type { Skin } from '@/bindings/Skin'
import { startOfDay } from '@/features/compare/series'
import { formatDollar, formatMoney } from '@/lib/format'

const DAY = 86_400_000
const WINDOW_DAYS = 30
const FEW_OFFERS = 3

const EDITION_NAMES = { normal: 'Ohne StatTrak', statTrak: 'StatTrak™', souvenir: 'Souvenir' }

export function alternativeText({ kind, variant, differenceCents }: Alternative): { title: string; text: string } {
  const other = variant.phase ?? EDITION_NAMES[variant.edition]
  const label = kind === 'otherEdition' ? [other, variant.wear].filter(Boolean).join(', ') : (variant.wear ?? other)
  const amount = formatMoney(Math.abs(differenceCents))
  const title =
    differenceCents > 0 ? `${label} kostet nur ${amount} mehr` : differenceCents < 0 ? `${label} spart ${amount}` : `${label} kostet gleich viel`
  const offers = variant.buy?.offers ?? 0
  const rare = offers < FEW_OFFERS && `Nur ${offers === 1 ? 'eine Seite hat' : `${offers} Seiten haben`} ihn`
  const text = { betterWear: 'Weniger Kratzer', otherEdition: 'Gleiches Design', worseWear: 'Etwas mehr Kratzer' }[kind]
  return { title, text: [text, rare].filter(Boolean).join(' · ') }
}

export const bidPrice = ({ bidCents, bidUsdCents }: BidTip) => (bidUsdCents === null ? formatMoney(bidCents) : formatDollar(bidUsdCents))

export const typedPrice = ({ bidCents, bidUsdCents }: BidTip) => ((bidUsdCents ?? bidCents) / 100).toFixed(2)

export function daysReached(points: PricePoint[], cents: number, now = Date.now()): { reached: number; known: number } {
  const lowest = new Map<number, number>()
  for (const { at, askCents } of points) {
    if (askCents === null || at < now - WINDOW_DAYS * DAY) continue
    const day = startOfDay(at)
    lowest.set(day, Math.min(askCents, lowest.get(day) ?? Infinity))
  }
  const days = [...lowest.values()]
  return { reached: days.filter((lowestCents) => lowestCents <= cents).length, known: days.length }
}

export function reachText({ reached, known }: { reached: number; known: number }): string | null {
  if (known < 7) return null
  if (!reached) return `In den letzten ${known} Tagen war kein Angebot so günstig. Das kann dauern.`
  return `An ${reached} der letzten ${known} Tage lag das billigste Angebot so tief wie dein Gebot.`
}

export function isBuildable(name: string, details: Skin['details'] | undefined): boolean {
  if (!details || name.startsWith('Souvenir')) return false
  return name.startsWith('★') ? details.crates.length > 0 : details.collections.length > 0
}
