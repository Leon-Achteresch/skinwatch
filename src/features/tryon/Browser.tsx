import { SearchX } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useMemo, useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { LoadoutOption } from '@/bindings/LoadoutOption'
import { Button } from '@/components/ui/Button'
import { MoneyInput, TextInput } from '@/components/ui/Controls'
import type { Decorated } from '@/components/ui/Decor'
import { Badge, EmptyState, ItemImage, Skeleton } from '@/components/ui/Display'
import { rarityName } from '@/features/compare/rarity'
import { filterOptions, type OptionFilter, type Sort, typeOf } from '@/features/loadout/model'
import { skinParts } from '@/features/loadout/slots'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatCount, formatPayout, formatRoundMoney } from '@/lib/format'
import { useLoadoutOptions, useMatches, useStoredInventory } from '@/lib/queries'
import { ownPiece, type Piece, pieceOf, type Spot, spotOf, SPOTS, WEAPON_GROUPS } from './model'

const PAGE_SIZE = 60
const MOST_MATCHES = 300
const MATCHING = 'matching'
const GOOD_MATCH = 70
const NO_FILTER: OptionFilter = { query: '', type: '', rarity: '', maxCents: null, sort: 'priciest' }
const GRID = 'grid grid-cols-2 gap-2 md:max-desk:grid-cols-4'
const SORTS: Record<Sort, string> = { priciest: 'Teuerste zuerst', cheapest: 'Günstigste zuerst', name: 'Name' }

const baseOf = (name: string) => name.replace(/ \([^()]+\)$/, '').replace(/StatTrak™ |^Souvenir /, '')

export function Browser({ spot, piece, beside, onPick }: { spot: Spot; piece: Piece; beside: string[]; onPick: (piece: Piece) => void }) {
  const [filter, setFilter] = useState(NO_FILTER)
  const [shown, setShown] = useState(PAGE_SIZE)
  const { group } = SPOTS.find(({ id }) => id === spot)!
  const options = useLoadoutOptions(group, null)
  const inventory = useStoredInventory()
  const [matching, setMatching] = useState(false)
  const matches = useMatches({ group, weapon: null, to: beside, colors: [], maxCents: null, limit: MOST_MATCHES }, matching)
  const scores = useMemo(() => new Map(matching ? matches.data?.map(({ item, score }) => [baseOf(item.name), score]) : []), [matching, matches.data])
  const found = useMemo(() => {
    const scoreOf = ({ item }: LoadoutOption) => scores.get(baseOf(item.name)) ?? -1
    return filterOptions(options.data ?? [], filter).sort((a, b) => scoreOf(b) - scoreOf(a))
  }, [options.data, filter, scores])
  const known = useMemo(() => new Set(options.data?.map(({ item }) => baseOf(item.name))), [options.data])
  const own = useMemo(() => {
    const words = filter.query.toLowerCase().split(/\s+/)
    const items = inventory.data?.items ?? []
    return items.filter(
      ({ item }) =>
        item.category !== null &&
        spotOf(item.category) === spot &&
        known.has(baseOf(item.name)) &&
        (!filter.type || typeOf(item).replace('StatTrak™ ', '') === filter.type) &&
        words.every((word) => item.name.toLowerCase().includes(word)),
    )
  }, [inventory.data, known, spot, filter.query, filter.type])
  const types = spot === 'agent' ? [] : [...new Set(options.data?.map(({ item }) => typeOf(item)))].sort()
  const rarities = [...new Set(options.data?.flatMap(({ item }) => rarityName(item) ?? []))]
  const patch = (change: Partial<OptionFilter>) => {
    setShown(PAGE_SIZE)
    setFilter({ ...filter, ...change })
  }
  const chosen = baseOf(piece.name)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-line bg-canvas grid grid-cols-2 gap-2 border-b p-4">
        <div className="col-span-2">
          <TextInput
            type="search"
            aria-label="Skin oder Kollektion"
            placeholder="Skin oder Kollektion"
            value={filter.query}
            onChange={(event) => patch({ query: event.target.value })}
          />
        </div>
        {types.length > 1 && (
          <Select label={spot === 'weapon' ? 'Waffe' : 'Modell'} value={filter.type} onChange={(type) => patch({ type })}>
            <option value="">{spot === 'weapon' ? 'Alle Waffen' : 'Alle Modelle'}</option>
            {spot === 'weapon'
              ? WEAPON_GROUPS.map(({ label, weapons }) => (
                  <optgroup key={label} label={label}>
                    {weapons.filter((weapon) => types.includes(weapon)).map((weapon) => <option key={weapon}>{weapon}</option>)}
                  </optgroup>
                ))
              : types.map((type) => <option key={type}>{type}</option>)}
          </Select>
        )}
        {rarities.length > 1 && (
          <Select label="Seltenheit" value={filter.rarity} onChange={(rarity) => patch({ rarity })}>
            <option value="">Alle Seltenheiten</option>
            {rarities.map((rarity) => <option key={rarity}>{rarity}</option>)}
          </Select>
        )}
        <Select label="Sortierung" value={matching ? MATCHING : filter.sort}
          onChange={(sort) => {
            setMatching(sort === MATCHING)
            if (sort !== MATCHING) patch({ sort: sort as Sort })
          }}
        >
          <option value={MATCHING}>Passende Farben zuerst</option>
          {Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
        <div>
          <MoneyInput label="Höchstpreis" placeholder="Höchstens" cents={filter.maxCents} onCommit={(maxCents) => patch({ maxCents })} />
        </div>
      </div>
      <div className="desk:min-h-0 desk:flex-1 desk:overflow-y-auto p-4">
        {matching && matches.isError && <p className="text-warn mb-3 text-xs">{errorMessage(matches.error)}</p>}
        {own.length > 0 && (
          <Section title="In deinem Inventar">
            {own.map((owned) => <OwnCard key={owned.assetId} owned={owned} active={isSame(piece, owned)} onPick={onPick} />)}
          </Section>
        )}
        {options.isError ? (
          <EmptyState icon={<SearchX />} title="Skins nicht geladen" text={errorMessage(options.error)}>
            <Button variant="primary" onClick={() => void options.refetch()}>
              Nochmal versuchen
            </Button>
          </EmptyState>
        ) : options.isPending ? (
          <div role="status" aria-label="Skins werden geladen" className={GRID}>
            {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-40 rounded-2xl!" />)}
          </div>
        ) : found.length ? (
          <Section title={`${formatCount(found.length)} ${found.length === 1 ? 'Skin' : 'Skins'}`}>
            {found.slice(0, shown).map(({ item, lowCents }) => (
              <SkinCard key={item.name} item={item} score={scores.get(baseOf(item.name))} active={baseOf(item.name) === chosen} onClick={() => onPick(pieceOf(item.name))}>
                {lowCents === null ? <span className="text-dim">Preis unbekannt</span> : <span className="money">ab {formatRoundMoney(lowCents)}</span>}
              </SkinCard>
            ))}
          </Section>
        ) : (
          <EmptyState icon={<SearchX />} title="Nichts gefunden" text="Kein Skin passt zu deinen Filtern.">
            <Button onClick={() => patch({ ...NO_FILTER, sort: filter.sort })}>Filter zurücksetzen</Button>
          </EmptyState>
        )}
        {found.length > shown && (
          <Button className="mx-auto mt-3 flex!" onClick={() => setShown(shown + PAGE_SIZE)}>
            Mehr zeigen
          </Button>
        )}
      </div>
    </div>
  )
}

const isSame = (piece: Piece, { item, floatValue, paintSeed }: InventoryItem) =>
  piece.name === item.name && piece.float === floatValue && piece.seed === (paintSeed ?? 1)

const OwnCard = ({ owned, active, onPick }: { owned: InventoryItem; active: boolean; onPick: (piece: Piece) => void }) => (
  <SkinCard item={owned.item} decor={owned} active={active} onClick={() => onPick(ownPiece(owned))}>
    <span className="text-dim font-mono">{skinParts(owned.item.name).wear}</span>
    {owned.bestSellCents !== null && <span className="money">{formatPayout(owned.bestSellCents)}</span>}
  </SkinCard>
)

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mb-5">
    <h3 className="label-mono mb-2">{title}</h3>
    <ul className={GRID}>{children}</ul>
  </section>
)

function SkinCard({ item, decor, score, active, onClick, children }: { item: CatalogItem; decor?: Decorated; score?: number; active: boolean; onClick: () => void; children: ReactNode }) {
  const { title, subtitle } = skinParts(item.name)
  return (
    <li className="min-w-0">
      <motion.button
        type="button"
        aria-pressed={active}
        onClick={onClick}
        whileTap={{ scale: 0.98 }}
        className={cx(
          'relative flex h-40 w-full flex-col rounded-2xl border p-3 text-left',
          active ? 'border-accent/60 bg-accent/5' : 'border-line bg-surface hover:border-idle',
        )}
      >
        <ItemImage src={item.imageUrl} size="large" decor={decor} className="min-h-0 w-full flex-1 bg-transparent!" />
        {score !== undefined && (
          <span className="absolute top-2 right-2">
            <Badge tone={score >= GOOD_MATCH ? 'accent' : 'neutral'} title="So gut passen die Farben">
              {score} %
            </Badge>
          </span>
        )}
        <span className="mt-1.5 w-full truncate font-medium">{title}</span>
        <span className="text-dim flex w-full items-center gap-1.5 text-[11px] leading-4">
          {item.rarityColor && <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: item.rarityColor }} />}
          <span className="truncate">{subtitle ?? item.category}</span>
        </span>
        <span className="mt-1 flex w-full items-center justify-between gap-2 text-xs">{children}</span>
      </motion.button>
    </li>
  )
}

const Select = ({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) => (
  <select
    aria-label={label}
    value={value}
    onChange={(event) => onChange(event.target.value)}
    className="border-line bg-canvas text-soft hover:text-ink h-8 w-full min-w-0 rounded-lg border px-2 text-[13px] touch:h-11"
  >
    {children}
  </select>
)
