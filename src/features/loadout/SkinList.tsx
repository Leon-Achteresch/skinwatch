import { ArrowDownWideNarrow, Check, Dice5, Search, SearchX, X } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useMemo, useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import { Button, IconButton } from '@/components/ui/Button'
import { MoneyInput, Segmented, TextInput } from '@/components/ui/Controls'
import { EmptyState, Skeleton } from '@/components/ui/Display'
import { rarityName } from '@/features/compare/rarity'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatCount, formatRoundMoney } from '@/lib/format'
import { useLoadoutOptions, useSkin } from '@/lib/queries'
import { filterOptions, type OptionFilter, priceSteps, type Sort, typeOf } from './model'
import { ImageSilhouette, Silhouette } from './Silhouette'
import type { Picked } from './SkinDetail'
import { familyOf, fitsSlot, skinParts } from './slots'
import { LIFT, SelectionFrame, TILE, TileGlow, TileImage } from './Tile'

const PAGE_SIZE = 60
const NO_FILTER = { query: '', type: '', rarity: '', maxCents: null }
const RARITY_ORDER = ['b0c3d9', '5e98d9', '4b69ff', '8847ff', 'd32ce6', 'eb4b4b', 'e4ae39']
const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-2 max-md:grid-cols-2'
const euros = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const rarityRank = (color: string) => RARITY_ORDER.indexOf(color.replace('#', '').toLowerCase())

const SORTS: { value: Sort; label: string }[] = [
  { value: 'priciest', label: 'Teuerste zuerst' },
  { value: 'cheapest', label: 'Günstigste zuerst' },
  { value: 'name', label: 'Nach Name' },
]

interface SkinListProps {
  slot: LoadoutSlot
  weapons: string[]
  items: InventoryItem[]
  filter: OptionFilter
  picked: Picked | null
  onFilter: (patch: Partial<OptionFilter>) => void
  onWeapon: (weapon: string) => void
  onPick: (picked: Picked) => void
}

export function SkinList({ slot, weapons, items, filter, picked, onFilter, onWeapon, onPick }: SkinListProps) {
  const [shown, setShown] = useState(PAGE_SIZE)
  const [onlyOwned, setOnlyOwned] = useState(false)
  const options = useLoadoutOptions(slot.group, slot.weapon)
  const fitting = useMemo(() => options.data?.filter(({ item }) => fitsSlot(slot, item)) ?? [], [options.data, slot])
  const found = useMemo(() => filterOptions(fitting, filter), [fitting, filter])
  const mine = useMemo(
    () =>
      [...new Map(items.map((piece) => [piece.item.name, piece])).values()]
        .filter(({ item }) => fitsSlot(slot, item))
        .map(({ item, bestSellCents }) => ({ item, lowCents: bestSellCents, highCents: null, variants: 1, anyPhase: false, collections: [] })),
    [items, slot],
  )
  const foundMine = filterOptions(mine, { ...filter, maxCents: null })
  const models = new Map(
    slot.weapon === null && slot.group !== 'agent' && slot.group !== 'musicKit' ? fitting.map(({ item }) => [typeOf(item), item.imageUrl]) : [],
  )
  const rarities = [...new Map(fitting.flatMap(({ item }) => (rarityName(item) ? [[rarityName(item)!, item.rarityColor!] as const] : [])))].sort(
    ([, a], [, b]) => rarityRank(a) - rarityRank(b),
  )
  const pickedMine = foundMine.some(({ item }) => item.name === picked?.variant)
  const filtered = onlyOwned || Object.entries(NO_FILTER).some(([key, empty]) => filter[key as keyof typeof NO_FILTER] !== empty)
  const patch = (change: Partial<OptionFilter>) => {
    setShown(PAGE_SIZE)
    onFilter(change)
  }
  const clear = () => {
    setOnlyOwned(false)
    patch(NO_FILTER)
  }
  const surprise = () => {
    const pool = onlyOwned ? foundMine : found
    const lucky = pool[Math.floor(Math.random() * pool.length)]
    if (lucky) onPick({ item: lucky.item, variant: onlyOwned ? lucky.item.name : null })
  }
  return (
    <>
      <div className="space-y-2.5 px-4 pt-4 pb-2">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="text-dim pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" aria-hidden />
            <TextInput
              type="search"
              aria-label="Name oder Kollektion"
              placeholder="Name oder Kollektion"
              className="rounded-full! pl-9!"
              value={filter.query}
              onChange={(event) => patch({ query: event.target.value })}
            />
          </div>
          <SortMenu value={filter.sort} onChange={(sort) => patch({ sort })} />
          <IconButton label="Überrasch mich" className="bg-raised text-soft size-8! touch:size-11!" whileTap={{ rotate: 220, scale: 0.8 }} onClick={surprise}>
            <Dice5 />
          </IconButton>
        </div>
        {weapons.length > 1 && (
          <SwipeRow>
            <Segmented
              label="Waffe"
              value={slot.weapon!}
              options={weapons.map((weapon) => ({
                value: weapon,
                label: (
                  <span className="flex items-center gap-1.5">
                    <Silhouette size="small" slot={{ ...slot, weapon }} className="-ml-1 h-5 w-7" /> {weapon}
                  </span>
                ),
              }))}
              onChange={onWeapon}
            />
          </SwipeRow>
        )}
        {models.size > 1 && (
          <SwipeRow>
            <Segmented
              label="Modell"
              value={filter.type}
              options={[
                { value: '', label: 'Alle' },
                ...[...models].sort(([a], [b]) => a.localeCompare(b)).map(([type, image]) => ({
                  value: type,
                  label: (
                    <span className="flex items-center gap-1.5">
                      {image && <ImageSilhouette size="small" src={image} className="-ml-1 h-5 w-7" />} {type}
                    </span>
                  ),
                })),
              ]}
              onChange={(type) => patch({ type })}
            />
          </SwipeRow>
        )}
        <SwipeRow>
          {mine.length > 0 && (
            <Chip active={onlyOwned} onClick={() => setOnlyOwned(!onlyOwned)}>
              <Check className="size-3.5" strokeWidth={3} aria-hidden /> Nur meine
              <span className="money text-dim">{mine.length}</span>
            </Chip>
          )}
          {rarities.length > 1 && (
            <span className="flex shrink-0">
              {rarities.map(([rarity, color]) => (
                <RarityDot
                  key={rarity}
                  name={rarity}
                  color={color}
                  active={filter.rarity === rarity}
                  onClick={() => patch({ rarity: filter.rarity === rarity ? '' : rarity })}
                />
              ))}
            </span>
          )}
          {priceSteps(fitting).map((cents) => (
            <Chip key={cents} active={filter.maxCents === cents} onClick={() => patch({ maxCents: filter.maxCents === cents ? null : cents })}>
              bis {euros.format(cents / 100)}
            </Chip>
          ))}
          <span className="w-24 shrink-0">
            <MoneyInput
              label="Höchstpreis"
              placeholder="Höchstens"
              className="h-7! rounded-full! touch:h-11!"
              cents={filter.maxCents}
              onCommit={(maxCents) => patch({ maxCents })}
            />
          </span>
        </SwipeRow>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4">
        {foundMine.length > 0 && (
          <Group title="In deinem Inventar" count={foundMine.length}>
            {foundMine.map(({ item }, index) => (
              <SkinCard
                key={item.name}
                item={item}
                index={index}
                weapon={slot.weapon}
                active={picked?.variant === item.name}
                onClick={() => onPick({ item, variant: item.name })}
              >
                <OwnedPrice name={item.name} />
              </SkinCard>
            ))}
          </Group>
        )}
        {onlyOwned ? (
          !foundMine.length && <NothingFound onClear={clear} />
        ) : options.isError ? (
          <EmptyState icon={<SearchX />} title="Skins nicht geladen" text={errorMessage(options.error)}>
            <Button variant="primary" onClick={() => void options.refetch()}>
              Nochmal versuchen
            </Button>
          </EmptyState>
        ) : options.isPending ? (
          <div role="status" aria-label="Skins werden geladen" className={GRID}>
            {Array.from({ length: 12 }, (_, index) => (
              <Skeleton key={index} className="h-40 rounded-2xl!" />
            ))}
          </div>
        ) : found.length ? (
          <Group title="Alle Skins" count={found.length} onClear={filtered ? clear : undefined}>
            {found.slice(0, shown).map(({ item, lowCents }, index) => (
              <SkinCard
                key={item.name}
                item={item}
                index={index}
                weapon={slot.weapon}
                active={picked !== null && !pickedMine && familyOf(picked.item.name) === familyOf(item.name)}
                onClick={() => onPick({ item, variant: null })}
              >
                <span className="money text-soft">{lowCents === null ? 'ohne Preis' : `ab ${formatRoundMoney(lowCents)}`}</span>
              </SkinCard>
            ))}
          </Group>
        ) : filtered ? (
          <NothingFound onClear={clear} />
        ) : (
          <EmptyState icon={<SearchX />} title="Keine Skins" text="Für diesen Platz sind gerade keine Skins bekannt." />
        )}
        {!onlyOwned && found.length > shown && (
          <Button className="mx-auto mt-3 flex!" onClick={() => setShown(shown + PAGE_SIZE)}>
            Mehr zeigen
          </Button>
        )}
      </div>
    </>
  )
}

const SwipeRow = ({ children }: { children: ReactNode }) => (
  <div
    className="scroll-row -mx-4 flex items-center gap-1.5 px-4 py-0.5"
    onWheel={({ currentTarget, deltaX, deltaY }) => {
      if (!deltaX) currentTarget.scrollLeft += deltaY
    }}
  >
    {children}
  </div>
)

const Chip = ({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) => (
  <motion.button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    whileTap={{ scale: 0.94 }}
    className={cx(
      'touch:h-11 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap',
      active ? 'border-accent bg-accent/10 text-accent' : 'border-line text-soft hover:text-ink hover:border-neutral-600',
    )}
  >
    {children}
  </motion.button>
)

const RarityDot = ({ name, color, active, onClick }: { name: string; color: string; active: boolean; onClick: () => void }) => (
  <motion.button
    type="button"
    aria-pressed={active}
    aria-label={name}
    title={name}
    onClick={onClick}
    whileHover={{ scale: 1.2 }}
    whileTap={{ scale: 0.8 }}
    className="touch:size-11 flex size-7 items-center justify-center rounded-full"
  >
    <motion.span
      initial={false}
      animate={{ scale: active ? 1 : 0.8, boxShadow: `0 0 0 ${active ? 2 : 0}px #1a1a1c, 0 0 0 ${active ? 4 : 0}px #ffffff` }}
      className="size-4 rounded-full"
      style={{ backgroundColor: color }}
    />
  </motion.button>
)

const SortMenu = ({ value, onChange }: { value: Sort; onChange: (sort: Sort) => void }) => (
  <label className="border-line text-soft hover:text-ink has-[:focus-visible]:outline-accent touch:h-11 relative flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 outline-offset-2 has-[:focus-visible]:outline-2">
    <ArrowDownWideNarrow className="size-4" aria-hidden />
    <span className="max-md:hidden">{SORTS.find((sort) => sort.value === value)!.label}</span>
    <select aria-label="Sortierung" value={value} onChange={(event) => onChange(event.target.value as Sort)} className="absolute inset-0 size-full opacity-0">
      {SORTS.map((sort) => (
        <option key={sort.value} value={sort.value}>
          {sort.label}
        </option>
      ))}
    </select>
  </label>
)

const Group = ({ title, count, onClear, children }: { title: string; count: number; onClear?: () => void; children: ReactNode }) => (
  <section className="mb-4">
    <div className="mb-1.5 flex h-7 items-center gap-1.5">
      <h3 className="font-medium">{title}</h3>
      <span className="money text-dim flex-1">{formatCount(count)}</span>
      {onClear && (
        <Button variant="ghost" className="-mr-2 h-7! px-2.5! text-xs!" onClick={onClear}>
          <X className="size-3.5" aria-hidden /> Filter löschen
        </Button>
      )}
    </div>
    <ul className={GRID}>{children}</ul>
  </section>
)

const NothingFound = ({ onClear }: { onClear: () => void }) => (
  <EmptyState icon={<SearchX />} title="Nichts gefunden" text="Kein Skin passt zu deinen Filtern.">
    <Button onClick={onClear}>Filter löschen</Button>
  </EmptyState>
)

function SkinCard({ item, index, weapon, active, onClick, children }: {
  item: CatalogItem
  index: number
  weapon: string | null
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  const { title, subtitle } = skinParts(item.name)
  return (
    <motion.li
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1, transition: { delay: Math.min(index, 16) * 0.015 } }}
      className="relative h-40"
    >
      <motion.button type="button" aria-pressed={active} onClick={onClick} {...LIFT} className={cx(TILE, 'bg-canvas')}>
        <TileGlow color={item.rarityColor} />
        <TileImage item={item} />
        {subtitle !== weapon && <span className="text-dim relative w-full truncate text-[11px] leading-4">{subtitle ?? item.category}</span>}
        <span className="relative w-full truncate leading-5 font-medium">{title}</span>
        <span className="relative flex w-full items-center justify-between gap-2 text-xs leading-4">{children}</span>
      </motion.button>
      {active && <SelectionFrame id="picker-selection" />}
    </motion.li>
  )
}

function OwnedPrice({ name }: { name: string }) {
  const { data } = useSkin(name)
  const buy = data?.variants.find(({ item }) => item.name === name)?.buy
  return (
    <>
      <span className="money text-soft">{buy ? formatRoundMoney(buy.lowCents) : skinParts(name).wear}</span>
      <span className="text-accent flex items-center gap-1 font-medium">
        <Check className="size-3" strokeWidth={3} aria-hidden /> Deins
      </span>
    </>
  )
}
