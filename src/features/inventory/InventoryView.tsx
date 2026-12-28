import { Boxes, ClipboardPaste, CloudOff, LayoutGrid, PackageOpen, RefreshCw, Rows3, SearchX } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import type { ViewProps } from '@/App'
import type { Inventory } from '@/bindings/Inventory'
import type { MarketStatus } from '@/bindings/MarketStatus'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented, TextInput, Toggle } from '@/components/ui/Controls'
import { Badge, EmptyState, Skeleton } from '@/components/ui/Display'
import { AnimatedMoney, Rise, Spin } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { SteamConnect } from '@/features/settings/SteamConnect'
import { errorCode, errorMessage } from '@/lib/api'
import { formatAgo, formatCount } from '@/lib/format'
import { useAppState, useCommand, useEntries, useInventory } from '@/lib/queries'
import { InventoryImport } from './InventoryImport'
import { InventoryItems, type Layout } from './InventoryItems'
import { InventoryProblem, ProblemBanner } from './InventoryProblem'
import { categoriesOf, countPieces, type Filter, filterItems, hiddenText, marketWarnings, NO_FILTER, type Selection, type Sort, summarize } from './model'
import { SelectionBar } from './SelectionBar'
import { useAddToSell } from './useAddToSell'

export function InventoryView({ openItem, goTo }: ViewProps) {
  const state = useAppState()
  const account = state.data?.account
  const inventory = useInventory(!!account)
  const refresh = useCommand('refresh_inventory')
  const [importing, setImporting] = useState(false)
  const toast = useToast()
  const reload = () => (inventory.data ? refresh.mutate(undefined) : void inventory.refetch())
  const openImport = () => setImporting(true)
  const finishImport = () => {
    refresh.reset()
    setImporting(false)
    toast({ tone: 'info', text: 'Inventar importiert' })
  }

  if (state.isError && !state.data) {
    return (
      <EmptyState icon={<CloudOff />} title="Inventar nicht geladen" text={errorMessage(state.error)}>
        <Button variant="primary" busy={state.isFetching} onClick={() => void state.refetch()}>
          Neu laden
        </Button>
      </EmptyState>
    )
  }
  if (account === null) {
    return (
      <EmptyState icon={<Boxes />} title="Was ist dein Inventar wert?" text="Verbinde Steam und sieh für jedes Item den besten Erlös.">
        <div className="w-full max-w-sm">
          <SteamConnect />
        </div>
      </EmptyState>
    )
  }
  const importDialog = (
    <Dialog open={importing} onClose={() => setImporting(false)} label="Inventar selbst importieren" className="w-[420px]">
      <DialogHeader title="Inventar selbst importieren" onClose={() => setImporting(false)} />
      <div className="p-4">
        <InventoryImport onDone={finishImport} />
      </div>
    </Dialog>
  )
  const { data } = inventory
  const problem = refresh.submittedAt > (data?.fetchedAt ?? 0) ? (refresh.error ?? inventory.error) : inventory.error
  if (problem && !data?.items.length) {
    return (
      <>
        <InventoryProblem
          error={problem}
          busy={refresh.isPending || inventory.isFetching}
          onRetry={reload}
          onImport={openImport}
          onImported={finishImport}
        />
        {importDialog}
      </>
    )
  }
  if (!data || (!data.items.length && (inventory.isFetching || refresh.isPending))) return <LoadingInventory />
  if (!data.items.length) {
    return (
      <EmptyState
        icon={<PackageOpen />}
        title="Keine CS2-Items gefunden"
        text={data.hiddenCount > 0 ? `${hiddenText(data.hiddenCount)}.` : 'Items in Lagereinheiten zeigt Steam hier nicht an.'}
      >
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" onClick={reload}>
            Neu laden
          </Button>
          <Button variant="ghost" onClick={openImport}>
            Selbst importieren
          </Button>
        </div>
        {importDialog}
      </EmptyState>
    )
  }
  return (
    <>
      <LoadedInventory
        inventory={data}
        markets={state.data?.markets ?? []}
        problem={problem}
        reloading={refresh.isPending}
        onReload={reload}
        onImport={openImport}
        openItem={openItem}
        goTo={goTo}
      />
      {importDialog}
    </>
  )
}

function LoadedInventory({ inventory, markets, problem, reloading, onReload, onImport, openItem, goTo }: Pick<ViewProps, 'openItem' | 'goTo'> & {
  inventory: Inventory
  markets: MarketStatus[]
  problem: unknown
  reloading: boolean
  onReload: () => void
  onImport: () => void
}) {
  const { items } = inventory
  const page = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<Layout>('grid')
  const [filter, setFilter] = useState(NO_FILTER)
  const [selection, setSelection] = useState<Selection>(new Map())
  const entries = useEntries()
  const addToSell = useAddToSell(items)
  const toast = useToast()
  const visible = useMemo(() => filterItems(items, filter), [items, filter])
  const listedNames = useMemo(
    () => new Set(entries.data?.filter((entry) => entry.side === 'sell').map((entry) => entry.item.name)),
    [entries.data],
  )
  const warnings = useMemo(() => marketWarnings(markets), [markets])
  const summary = summarize(items, selection)
  const patchFilter = (patch: Partial<Filter>) => setFilter((current) => ({ ...current, ...patch }))

  const setAmount = (assetId: string, amount: number) => {
    if (!addToSell.isPending) addToSell.reset()
    setSelection((current) => {
      const next = new Map(current)
      if (amount) next.set(assetId, amount)
      else next.delete(assetId)
      return next
    })
  }

  const sell = () =>
    addToSell.mutate(selection, {
      onSuccess: ({ done, added, skipped }) => {
        setSelection((current) => new Map([...current].filter(([assetId]) => !done.includes(assetId))))
        if (!done.length) return
        toast({
          tone: 'info',
          text: added
            ? `${formatCount(added)} ${added === 1 ? 'Item' : 'Items'} im Verkauf${skipped ? `, ${formatCount(skipped)} schon dabei` : ''}`
            : 'Steht schon alles im Verkauf',
          action: { label: 'Zum Plan', run: () => goTo('plan') },
        })
      },
    })
  const failed = addToSell.data?.failed
  const sellError = addToSell.error
    ? `Nicht übernommen: ${errorMessage(addToSell.error)}`
    : failed
      ? `${formatCount(failed)} nicht übernommen: ${addToSell.data?.reason}`
      : null

  return (
    <div className="relative flex h-full flex-col">
      <div ref={page} className="max-desk:relative max-desk:block max-desk:h-full max-desk:overflow-y-auto contents">
        <InventoryHeader
          inventory={inventory}
          layout={layout}
          onLayout={setLayout}
          reloading={reloading}
          onReload={onReload}
          onImport={onImport}
        />
        {!!problem && errorCode(problem) !== 'offline' && <ProblemBanner error={problem} onImport={onImport} />}
        <FilterBar items={items} filter={filter} onChange={patchFilter} />
        {visible.length ? (
          <InventoryItems
            key={`${layout}${JSON.stringify(filter)}`}
            page={page}
            items={visible}
            layout={layout}
            selection={selection}
            listedNames={listedNames}
            warnings={warnings}
            onAmount={setAmount}
            openItem={openItem}
          />
        ) : (
          <EmptyState icon={<SearchX />} title="Nichts gefunden" text="Kein Item passt zu deinen Filtern.">
            <Button onClick={() => setFilter(NO_FILTER)}>Filter zurücksetzen</Button>
          </EmptyState>
        )}
      </div>
      <AnimatePresence>
        {summary.pieces > 0 && (
          <SelectionBar
            summary={summary}
            selected={items.filter((owned) => selection.has(owned.assetId))}
            busy={addToSell.isPending}
            error={sellError}
            onSell={sell}
            onClear={() => setSelection(new Map())}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

function InventoryHeader({ inventory, layout, onLayout, reloading, onReload, onImport }: {
  inventory: Inventory
  layout: Layout
  onLayout: (layout: Layout) => void
  reloading: boolean
  onReload: () => void
  onImport: () => void
}) {
  const { items, totalBestCents, hiddenCount, fetchedAt } = inventory
  const pieces = countPieces(items)
  const unpriced = countPieces(items.filter((owned) => owned.marketable && owned.bestSellCents === null))
  const facts = [
    `${formatCount(pieces)} ${pieces === 1 ? 'Item' : 'Items'}`,
    unpriced > 0 && `${formatCount(unpriced)} ohne Preis`,
    fetchedAt !== null && `Stand ${formatAgo(fetchedAt)}`,
  ].filter(Boolean)
  return (
    <Rise className="flex flex-wrap items-end gap-x-3 px-5 pt-5 pb-4 max-desk:items-center max-md:gap-x-1 max-md:px-4 max-md:pt-4 max-md:pb-3">
      <div className="min-w-0 flex-1 max-desk:mb-3 max-desk:basis-full">
        <p className="label-mono">Bestmöglicher Erlös</p>
        <p className="mt-1 flex items-center gap-2.5">
          <span className="money text-3xl leading-9 font-semibold tracking-tight">
            {items.some((owned) => owned.bestSellCents !== null) ? <AnimatedMoney cents={totalBestCents} /> : 'unbekannt'}
          </span>
          {hiddenCount > 0 && <Badge tone="warn">unvollständig</Badge>}
        </p>
        <p className="text-soft money mt-0.5 truncate">Nach Gebühren · {facts.join(' · ')}</p>
      </div>
      <Segmented
        label="Ansicht"
        value={layout}
        onChange={onLayout}
        options={[
          { value: 'grid', label: <LayoutLabel icon={<LayoutGrid />} text="Raster" /> },
          { value: 'table', label: <LayoutLabel icon={<Rows3 />} text="Tabelle" /> },
        ]}
      />
      <IconButton label="Inventar selbst importieren" className="touch:size-11! size-8! max-desk:ml-auto" onClick={onImport}>
        <ClipboardPaste />
      </IconButton>
      <Button onClick={onReload} disabled={reloading} aria-busy={reloading}>
        <Spin active={reloading}>
          <RefreshCw className="size-3.5" />
        </Spin>
        Neu laden
      </Button>
      {hiddenCount > 0 && <p className="text-dim money w-full">{hiddenText(hiddenCount)}</p>}
    </Rise>
  )
}

const LayoutLabel = ({ icon, text }: { icon: ReactNode; text: string }) => (
  <span className="flex items-center gap-1.5 [&_svg]:size-3.5">
    {icon}
    <span className="max-[379px]:sr-only">{text}</span>
  </span>
)

const SORTS: { value: Sort; label: string }[] = [
  { value: 'value', label: 'Höchster Wert' },
  { value: 'name', label: 'Name' },
  { value: 'float', label: 'Niedrigster Float' },
]

function FilterBar({ items, filter, onChange }: {
  items: Inventory['items']
  filter: Filter
  onChange: (patch: Partial<Filter>) => void
}) {
  const categories = useMemo(() => categoriesOf(items), [items])
  return (
    <div className="flex items-center gap-2 px-5 pb-3 max-desk:flex-wrap max-md:px-4">
      <TextInput
        type="search"
        aria-label="Inventar durchsuchen"
        placeholder="Inventar durchsuchen"
        value={filter.query}
        onChange={(event) => onChange({ query: event.target.value })}
        className="min-w-0 flex-1 max-desk:basis-full"
      />
      <Select
        label="Kategorie"
        value={filter.category}
        onChange={(category) => onChange({ category })}
        options={[{ value: '', label: 'Alle Kategorien' }, ...categories.map((value) => ({ value, label: value }))]}
      />
      <Select
        label="Sortierung"
        value={filter.sort}
        onChange={(sort) => onChange({ sort })}
        options={SORTS}
      />
      <label className="text-soft flex shrink-0 items-center gap-2 pl-2 touch:min-h-11 max-md:basis-full max-md:pl-0">
        <Toggle label="Nur verkaufbar" checked={filter.sellableOnly} onChange={(sellableOnly) => onChange({ sellableOnly })} />
        Nur verkaufbar
      </label>
    </div>
  )
}

function Select<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
      className="border-line bg-surface text-soft hover:text-ink h-8 max-w-40 shrink-0 rounded-lg border px-2 text-[13px] touch:h-11 max-md:max-w-none max-md:min-w-0 max-md:flex-1"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

function LoadingInventory() {
  return (
    <div role="status" aria-label="Inventar wird geladen" className="h-full overflow-hidden px-5 pt-5 max-md:px-4 max-md:pt-4">
      <Skeleton className="h-4 w-36" />
      <Skeleton className="mt-1 h-9 w-48" />
      <Skeleton className="mt-0.5 h-5 w-64" />
      <Skeleton className="mt-4 h-8" />
      <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-3 max-md:grid-cols-2">
        {Array.from({ length: 18 }, (_, index) => (
          <Skeleton key={index} className="h-63 rounded-2xl!" />
        ))}
      </div>
    </div>
  )
}
