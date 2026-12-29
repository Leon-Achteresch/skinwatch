import { LayoutGrid, Rows3, Search, SlidersHorizontal } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useId, useMemo } from 'react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { Segmented, TextInput, Toggle } from '@/components/ui/Controls'
import { PILL_FACE, Popup, PopupRow } from '@/components/ui/Popup'
import type { Layout } from './InventoryItems'
import { categoriesOf, countFilters, type Filter, type Sort } from './model'

const LayoutLabel = ({ icon, text }: { icon: ReactNode; text: string }) => (
  <span title={text} className="flex h-full items-center [&_svg]:size-3.5">
    {icon}
    <span className="sr-only">{text}</span>
  </span>
)

const LAYOUTS: { value: Layout; label: ReactNode }[] = [
  { value: 'grid', label: <LayoutLabel icon={<LayoutGrid aria-hidden />} text="Raster" /> },
  { value: 'table', label: <LayoutLabel icon={<Rows3 aria-hidden />} text="Tabelle" /> },
]

const SORTS: { value: Sort; label: string }[] = [
  { value: 'value', label: 'Höchster Wert' },
  { value: 'name', label: 'Name' },
  { value: 'float', label: 'Niedrigster Float' },
]

export function FilterBar({ items, filter, onChange, layout, onLayout }: {
  items: InventoryItem[]
  filter: Filter
  onChange: (patch: Partial<Filter>) => void
  layout: Layout
  onLayout: (layout: Layout) => void
}) {
  const categories = useMemo(() => categoriesOf(items), [items])
  const active = countFilters(filter)
  return (
    <div className="bg-canvas/90 desk:sticky desk:top-0 relative z-20 flex items-center gap-2 px-5 py-3 backdrop-blur-md max-md:px-4">
      <span className="relative min-w-0 flex-1">
        <Search className="text-dim pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" aria-hidden />
        <TextInput
          type="search"
          aria-label="Inventar durchsuchen"
          placeholder="Suchen"
          value={filter.query}
          onChange={(event) => onChange({ query: event.target.value })}
          className="bg-surface! rounded-full! pl-8.5!"
        />
      </span>
      <Popup
        label={active ? `Filter, ${active} aktiv` : 'Filter'}
        faceClass={PILL_FACE}
        face={
          <>
            <SlidersHorizontal aria-hidden /> <span className="max-[359px]:sr-only">Filter</span>
            <AnimatePresence>
              {active > 0 && (
                <motion.span
                  aria-hidden
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  exit={{ scale: 0 }}
                  className="bg-accent text-on-accent money -mr-1.5 flex size-4.5 items-center justify-center rounded-full text-[10px] font-semibold"
                >
                  {active}
                </motion.span>
              )}
            </AnimatePresence>
          </>
        }
      >
        <Select
          label="Kategorie"
          value={filter.category}
          onChange={(category) => onChange({ category })}
          options={[{ value: '', label: 'Alle' }, ...categories.map((value) => ({ value, label: value }))]}
        />
        <Select label="Sortierung" value={filter.sort} onChange={(sort) => onChange({ sort })} options={SORTS} />
        <PopupRow label="Nur verkaufbar">
          <Toggle label="Nur verkaufbar" checked={filter.sellableOnly} onChange={(sellableOnly) => onChange({ sellableOnly })} />
        </PopupRow>
      </Popup>
      <Segmented label="Ansicht" value={layout} onChange={onLayout} options={LAYOUTS} />
    </div>
  )
}

function Select<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  const id = useId()
  return (
    <PopupRow label={<label htmlFor={id}>{label}</label>}>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="border-line bg-canvas text-ink h-8 max-w-40 rounded-lg border px-2 text-[13px] touch:h-11"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </PopupRow>
  )
}
