import type { Confidence } from '@/bindings/Confidence'
import type { MarketHealth } from '@/bindings/MarketHealth'
import type { MarketInfo } from '@/bindings/MarketInfo'
import type { MarketKind } from '@/bindings/MarketKind'
import { formatMoney } from '@/lib/format'

export type GroupId = 'live' | 'key' | 'problem' | 'link' | 'off'

export const GROUPS: { id: GroupId; label: string; short: string; hint: string }[] = [
  { id: 'live', label: 'Live', short: 'Live', hint: 'Diese Preise zählen im Vergleich.' },
  { id: 'key', label: 'Braucht Schlüssel', short: 'Schlüssel', hint: 'Mit API-Schlüssel kommen auch diese Preise dazu.' },
  { id: 'problem', label: 'Problem', short: 'Problem', hint: 'Preise fehlen oder sind veraltet.' },
  { id: 'link', label: 'Nur Link', short: 'Link', hint: 'Keine Preise in der App, nur ein Link zum Skin.' },
  { id: 'off', label: 'Ausgeschaltet', short: 'Aus', hint: 'Zählt nirgends mit.' },
]

export const HEALTH: Record<
  MarketHealth,
  { label: string; tone: 'good' | 'warn' | 'bad' | 'idle' | 'busy'; group: GroupId }
> = {
  ok: { label: 'Live', tone: 'good', group: 'live' },
  loading: { label: 'Lädt gerade', tone: 'busy', group: 'live' },
  missingKey: { label: 'Schlüssel fehlt', tone: 'warn', group: 'key' },
  failed: { label: 'Fehler', tone: 'bad', group: 'problem' },
  stale: { label: 'Preise veraltet', tone: 'warn', group: 'problem' },
  linkOnly: { label: 'Nur Link', tone: 'idle', group: 'link' },
  disabled: { label: 'Aus', tone: 'idle', group: 'off' },
}

export const KINDS: Record<MarketKind, string> = {
  peerToPeer: 'Spieler',
  shop: 'Shop',
  tradeBot: 'Tausch',
  steam: 'Steam',
}

export const CONFIDENCE: Record<Confidence, { label: string; tone: 'neutral' | 'warn' | 'accent' }> = {
  official: { label: 'Offiziell', tone: 'neutral' },
  thirdParty: { label: 'Teils unbestätigt', tone: 'neutral' },
  unknown: { label: 'Unbestätigt', tone: 'warn' },
  user: { label: 'Eigener Wert', tone: 'accent' },
}

export const tradeLabel = ({ canSell, canBuy }: MarketInfo) =>
  canSell && canBuy ? 'Kauf + Verkauf' : canSell ? 'Nur Verkauf' : canBuy ? 'Nur Kauf' : 'Kein Handel'

export const germanyLabel = (usable: boolean | null) =>
  usable === null ? 'DE unbekannt' : usable ? 'In DE nutzbar' : 'Nicht in DE'

export const shortMoney = (cents: number) => formatMoney(cents).replace(',00', '')
