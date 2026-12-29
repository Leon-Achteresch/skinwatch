import type { FloatPiece } from '@/bindings/FloatPiece'
import { type Decorated, NameTag } from '@/components/ui/Decor'
import { cx } from '@/lib/cx'
import { formatShare } from '@/lib/format'
import { WEARS } from '@/lib/skins'
import { dealOf } from './model'

const exact = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 4, maximumFractionDigits: 10 })
export const exactFloat = (value: number) => exact.format(value)

const NOTICEABLE = 0.01

export function Deal({ piece }: { piece: Pick<FloatPiece, 'priceCents' | 'usualCents'> }) {
  const deal = dealOf(piece)
  if (deal === null) return null
  const text = Math.abs(deal) < NOTICEABLE ? 'üblicher Preis' : `${formatShare(Math.abs(deal))} ${deal > 0 ? 'unter' : 'über'} üblich`
  return (
    <span title="Vergleich mit dem Preis, den CSFloat für diesen Float und diese Sticker erwartet" className={cx('block text-[11px] leading-4', deal >= NOTICEABLE ? 'text-accent' : 'text-dim')}>
      {text}
    </span>
  )
}

export const FloatBar = ({ value }: { value: number }) => (
  <span aria-hidden className="relative block h-1 w-full max-w-36">
    {WEARS.map(({ name, from, to }) => (
      <span
        key={name}
        className={cx('absolute inset-y-0 border-r border-surface', value >= from && value < to ? 'bg-accent' : 'bg-active')}
        style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }}
      />
    ))}
    <span className="absolute -inset-y-0.5 -ml-px w-0.5 rounded-full bg-white" style={{ left: `${value * 100}%` }} />
  </span>
)

export function StickerList({ piece: { stickers = [], charm, charmImageUrl, nameTag } }: { piece: Decorated }) {
  const shown = [
    ...stickers.map(({ name, imageUrl, scraped }) => ({ name, imageUrl, note: scraped ? 'verkratzt' : null })),
    ...(charm ? [{ name: charm, imageUrl: charmImageUrl ?? null, note: 'Anhänger' }] : []),
  ]
  if (!shown.length && !nameTag) return null
  return (
    <div className="space-y-2">
      {nameTag && <NameTag text={nameTag} />}
      {shown.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {shown.map(({ name, imageUrl, note }, index) => (
            <li key={index} className="bg-raised flex max-w-full items-center gap-1.5 rounded-full py-1 pr-2.5 pl-1.5 text-xs">
              {imageUrl && <img src={imageUrl} alt="" loading="lazy" draggable={false} className="h-6 w-8 object-contain" />}
              <span className="truncate">{name.replace(/^(Sticker|Charm|Souvenir Charm) \| /, '')}</span>
              {note && <span className="text-dim">{note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
