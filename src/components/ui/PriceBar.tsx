import type { ReactNode } from 'react'
import type { PriceSource } from '@/bindings/PriceSource'
import { cx } from '@/lib/cx'
import { formatCount } from '@/lib/format'
import { setPriceSource, usePriceSource } from '@/lib/prices'
import { Segmented } from './Controls'
import { MarketMark, SMALL_MARK } from './Display'

const SOURCES: { value: PriceSource; label: ReactNode; hint: string }[] = [
  {
    value: 'steam',
    label: (
      <span className="flex items-center gap-1.5">
        <MarketMark id="steam" name="Steam" className={SMALL_MARK} /> Steam
      </span>
    ),
    hint: 'Durchschnitt der Steam-Verkäufe, nach Steams Gebühr. Der Erlös bleibt Steam-Guthaben.',
  },
  { value: 'markets', label: 'Alle Märkte', hint: 'Günstigster Kauf und bester Verkauf auf deinen Marktplätzen, nach Gebühren.' },
]

export function PriceBar({ className }: { className?: string }) {
  const prices = usePriceSource()
  return (
    <div className={cx('flex flex-wrap items-center gap-x-3 gap-y-1.5', className)}>
      <span className="border-line inline-flex rounded-full border">
        <Segmented label="Preise von" value={prices} onChange={setPriceSource} options={SOURCES} />
      </span>
      <p className="text-dim min-w-0 text-[11px] leading-4">{SOURCES.find(({ value }) => value === prices)!.hint}</p>
    </div>
  )
}

export const missingOnSteam = (count: number) =>
  count === 1 ? 'Für einen Skin hat Steam keinen verlässlichen Preis. Da zählt der beste andere Marktplatz.' : `Für ${formatCount(count)} Skins hat Steam keinen verlässlichen Preis. Da zählt der beste andere Marktplatz.`
