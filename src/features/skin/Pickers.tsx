import { motion } from 'motion/react'
import { useId } from 'react'
import type { SkinVariant } from '@/bindings/SkinVariant'
import { Segmented } from '@/components/ui/Controls'
import { ItemImage } from '@/components/ui/Display'
import { ActivePill } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatMoney, formatRoundMoney } from '@/lib/format'
import { EDITIONS, pickVariant, type VariantKey, WEARS } from '@/lib/skins'

interface PickerProps {
  variants: SkinVariant[]
  current: SkinVariant
  onSelect: (name: string) => void
}

const useSelect = ({ variants, current, onSelect }: PickerProps) => (change: Partial<VariantKey>) => {
  const next = pickVariant(variants, current, change)
  if (next) onSelect(next.item.name)
}

export function EditionPicker(props: PickerProps) {
  const select = useSelect(props)
  const options = EDITIONS.filter(({ value }) => props.variants.some((variant) => variant.edition === value))
  if (options.length < 2) return null
  return (
    <div className="border-line inline-flex rounded-full border">
      <Segmented label="Ausführung" value={props.current.edition} onChange={(edition) => select({ edition })} options={[...options]} />
    </div>
  )
}

export function PhasePicker(props: PickerProps) {
  const pillId = useId()
  const select = useSelect(props)
  const { variants, current } = props
  const phases = [...new Set(variants.filter(({ edition }) => edition === current.edition).map(({ phase }) => phase))]
  if (phases.length < 2) return null
  return (
    <div role="radiogroup" aria-label="Phase" className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1.5">
      {phases.map((phase) => {
        const variant = pickVariant(variants, current, { edition: current.edition, phase })
        const active = phase === current.phase
        return (
          <motion.button
            key={phase ?? 'any'}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => select({ edition: current.edition, phase })}
            whileTap={{ scale: 0.95 }}
            className={cx('border-line relative flex flex-col items-center rounded-xl border px-1 pt-1 pb-1.5 text-[11px] leading-4', active ? 'text-ink' : 'text-soft hover:text-ink')}
          >
            {active && <ActivePill id={pillId} value={phase ?? ''} radius={11} />}
            <ItemImage src={variant?.item.imageUrl ?? null} className="relative h-12 w-full bg-transparent!" />
            <span className="relative">{phase ?? 'Alle Phasen'}</span>
          </motion.button>
        )
      })}
    </div>
  )
}

export function WearPicker(props: PickerProps) {
  const pillId = useId()
  const select = useSelect(props)
  const { variants, current } = props
  if (!current.wear) return null
  const offered = variants.filter(({ edition, phase }) => edition === current.edition && phase === current.phase)
  return (
    <div role="radiogroup" aria-label="Zustand" className="grid grid-cols-5 gap-1.5 max-md:gap-1">
      {WEARS.map(({ name, short, german }) => {
        const variant = offered.find(({ wear }) => wear === name)
        const active = name === current.wear
        const price = variant?.buy?.lowCents
        const priceText = !variant ? 'gibt es nicht' : price === undefined ? 'Preis unbekannt' : `ab ${formatMoney(price)}`
        return (
          <motion.button
            key={name}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${name}, ${priceText}`}
            title={`${name} (${german}), ${priceText}`}
            disabled={!variant}
            onClick={() => select({ edition: current.edition, phase: current.phase, wear: name })}
            whileTap={{ scale: 0.95 }}
            className={cx(
              'border-line relative flex h-13 min-w-0 flex-col items-center justify-center rounded-xl border disabled:opacity-35',
              active ? 'text-ink' : 'text-soft enabled:hover:text-ink',
            )}
          >
            {active && <ActivePill id={pillId} value={name} radius={11} />}
            <span className="relative font-mono text-xs font-medium">{short}</span>
            <span className="money relative max-w-full truncate text-[11px] leading-4 text-dim">
              {price === undefined ? '–' : formatRoundMoney(price)}
            </span>
          </motion.button>
        )
      })}
    </div>
  )
}
