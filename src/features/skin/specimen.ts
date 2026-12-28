import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Specimen } from '@/bindings/Specimen'
import type { SpecimenQuery } from '@/bindings/SpecimenQuery'
import { formatMoney, formatShare, formatSignedMoney } from '@/lib/format'
import { useSpecimen } from '@/lib/insights'

export const specimenQuery = ({ item, floatValue, paintSeed, stickers }: InventoryItem, askSales: boolean): SpecimenQuery => ({
  name: item.name,
  floatValue,
  paintSeed,
  stickers,
  askSales,
})

const NOTHING: SpecimenQuery = { name: '', floatValue: null, paintSeed: null, stickers: [], askSales: false }

export function useWorthMore(owned: InventoryItem | undefined): boolean {
  const { data, isPlaceholderData } = useSpecimen(owned ? specimenQuery(owned, false) : NOTHING, Boolean(owned))
  return Boolean(owned && !isPlaceholderData && data?.worthMore)
}

const EVERY = 'Besser als alle verglichenen Verkäufe'
const fadeFormat = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export interface ReceiptLine {
  label: string
  note: string | null
  amount: string
}

const NO_EXTRA = 'kein Aufpreis'
const UNKNOWN = 'unbekannt'

export const isAtLeast = ({ fadePercent, stickersUnpriced }: Specimen) => fadePercent !== null || stickersUnpriced > 0

const floatNote = ({ floatPremiumCents, sales, betterFloatThan }: Specimen) => {
  if (floatPremiumCents === null) return 'Zu wenige Verkäufe zum Vergleichen'
  if (betterFloatThan === null) return null
  return betterFloatThan >= 1 ? EVERY : `Besser als ${formatShare(betterFloatThan)} der letzten ${sales} Verkäufe`
}

const partOf = (part: number, all: number) => (part === all ? 'alle' : `${part} davon`)

const stickerNote = (count: number, scraped: number, unpriced: number, measured: boolean) =>
  [
    scraped > 0 && `${partOf(scraped, count)} verkratzt, zählt nicht`,
    unpriced > 0 && `${partOf(unpriced, count)} ohne bekannten Preis`,
    !measured && scraped + unpriced < count && 'Faustregel, nicht gemessen',
  ]
    .filter(Boolean)
    .join(' · ') || null

export function receiptOf(value: Specimen, owned: InventoryItem, asked: boolean): ReceiptLine[] {
  const lines: ReceiptLine[] = [
    { label: 'Normalpreis', note: null, amount: value.baseCents === null ? UNKNOWN : formatMoney(value.baseCents) },
  ]
  if (asked && owned.floatValue !== null) {
    const extra = value.floatPremiumCents
    lines.push({
      label: 'Float',
      note: floatNote(value),
      amount: extra === null ? UNKNOWN : extra === 0 ? NO_EXTRA : formatSignedMoney(extra),
    })
  }
  if (value.fadePercent !== null) {
    const rarity = value.fadeRarity === null ? null : `Nur ${formatShare(value.fadeRarity)} aller Muster sind so gut`
    lines.push({ label: `Fade ${fadeFormat.format(value.fadePercent)} %`, note: rarity, amount: UNKNOWN })
  }
  if (owned.stickers.length) {
    const { stickerPremiumLowCents: low, stickerPremiumHighCents: high, stickersUnpriced: unpriced } = value
    const count = owned.stickers.length
    const nothing = unpriced > 0 ? UNKNOWN : NO_EXTRA
    lines.push({
      label: count === 1 ? '1 Sticker' : `${count} Sticker`,
      note: stickerNote(count, owned.stickers.filter(({ scraped }) => scraped).length, unpriced, value.stickerShare !== null),
      amount: high === 0 ? nothing : low === high ? formatSignedMoney(low) : `+${formatMoney(low)} bis ${formatMoney(high)}`,
    })
  }
  return lines
}
