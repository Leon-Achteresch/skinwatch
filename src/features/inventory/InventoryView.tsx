import { Boxes, CloudOff, LayoutGrid, PackageOpen, Rows3, SearchX } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import type { ViewProps } from '@/App'
import type { Inventory } from '@/bindings/Inventory'
import type { MarketStatus } from '@/bindings/MarketStatus'
import { Button } from '@/components/ui/Button'
import { Segmented, TextInput, Toggle } from '@/components/ui/Controls'
import { EmptyState, Skeleton } from '@/components/ui/Display'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { ContractDialog } from '@/features/contract/ContractDialog'
import { ownedPicks } from '@/features/contract/model'
import { SteamConnect } from '@/features/settings/SteamConnect'
import { errorCode, errorMessage } from '@/lib/api'
import { formatCount } from '@/lib/format'
import { useAppState, useCommand, useDepot, useEntries, useInventory } from '@/lib/queries'
import { DepotHeader } from './DepotHeader'
import { type FirstPage, InventoryImport } from './InventoryImport'
import { InventoryItems, type Layout } from './InventoryItems'
import { InventoryProblem, ProblemBanner } from './InventoryProblem'
import { categoriesOf, type Filter, filterItems, hiddenText, marketWarnings, NO_FILTER, type Selection, type Sort, summarize } from './model'
import { Movers } from './Movers'
import { SelectionBar } from './SelectionBar'
import { useAddToSell } from './useAddToSell'

export function InventoryView({ openItem, goTo }: ViewProps) {
  const state = useAppState()
  const account = state.data?.account
  const inventory = useInventory(!!account)
  const depot = useDepot(!!account).data
  const hasSales = !!depot && (depot.gone.length > 0 || depot.settledCents !== null)
  const refresh = useCommand('refresh_inventory')
  const [importing, setImporting] = useState(false)
  const [first, setFirst] = useState<FirstPage | null>(null)
  const toast = useToast()
  const reload = () => (inventory.data ? refresh.mutate(undefined) : void inventory.refetch())
  const openImport = () => {
    setFirst(null)
    setImporting(true)
  }
  const closeImport = () => {
    setImporting(false)
    if (first) {
      toast({
        tone: 'error',
        text: 'Die Seite mit den gesperrten Skins fehlt noch',
        action: { label: 'Weiter', run: () => setImporting(true) },
      })
    }
  }
  const finishImport = (page?: FirstPage) => {
    refresh.reset()
    if (page && !(importing && first)) {
      setFirst(page)
      setImporting(true)
      return
    }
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
  const importTitle = !first ? 'Dein Inventar (1 von 2)' : 'Gesperrte Skins (2 von 2)'
  const importDialog = (
    <Dialog open={importing} onClose={closeImport} label={importTitle} className="w-[420px]">
      <DialogHeader title={importTitle} onClose={closeImport} />
      <div className="p-4">
        <InventoryImport key={first ? 2 : 1} first={first} onDone={finishImport} />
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
  if (!data || (!data.items.length && !hasSales && (inventory.isFetching || refresh.isPending))) return <LoadingInventory />
  if (!data.items.length) {
    const nothing = (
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
    if (!hasSales) return nothing
    return (
      <div className="h-full overflow-y-auto">
        <DepotHeader inventory={data} reloading={refresh.isPending} onReload={reload} onImport={openImport} openItem={openItem} />
        {nothing}
      </div>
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
  const [contracting, setContracting] = useState(false)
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
  const picks = useMemo(() => ownedPicks(items, selection), [items, selection])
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
    <div className="relative isolate h-full">
      <div ref={page} className="h-full overflow-y-auto">
        <div className="relative">
          <DepotHeader inventory={inventory} reloading={reloading} onReload={onReload} onImport={onImport} openItem={openItem} />
          {!!problem && errorCode(problem) !== 'offline' && <ProblemBanner error={problem} onImport={onImport} />}
          <Movers items={items} openItem={openItem} />
          <FilterBar items={items} filter={filter} onChange={patchFilter} layout={layout} onLayout={setLayout} />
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
      </div>
      <AnimatePresence>
        {summary.pieces > 0 && (
          <SelectionBar
            summary={summary}
            selected={items.filter((owned) => selection.has(owned.assetId))}
            busy={addToSell.isPending}
            error={sellError}
            onSell={sell}
            onContract={picks.length === summary.pieces ? () => setContracting(true) : null}
            onClear={() => setSelection(new Map())}
          />
        )}
      </AnimatePresence>
      <ContractDialog open={contracting} start={picks} onClose={() => setContracting(false)} />
    </div>
  )
}

const LayoutLabel = ({ icon, text }: { icon: ReactNode; text: string }) => (
  <span className="flex items-center gap-1.5 [&_svg]:size-3.5">
    {icon}
    <span className="max-[379px]:sr-only desk:max-[1180px]:sr-only">{text}</span>
  </span>
)

const SORTS: { value: Sort; label: string }[] = [
  { value: 'value', label: 'Höchster Wert' },
  { value: 'name', label: 'Name' },
  { value: 'float', label: 'Niedrigster Float' },
]

function FilterBar({ items, filter, onChange, layout, onLayout }: {
  items: Inventory['items']
  filter: Filter
  onChange: (patch: Partial<Filter>) => void
  layout: Layout
  onLayout: (layout: Layout) => void
}) {
  const categories = useMemo(() => categoriesOf(items), [items])
  return (
    <div className="bg-canvas desk:sticky desk:top-0 desk:z-20 flex items-center gap-2 px-5 py-3 max-desk:flex-wrap max-md:px-4">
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
      <label className="text-soft flex shrink-0 items-center gap-2 px-2 touch:min-h-11 max-md:flex-1 max-md:pl-0">
        <Toggle label="Nur verkaufbar" checked={filter.sellableOnly} onChange={(sellableOnly) => onChange({ sellableOnly })} />
        Nur verkaufbar
      </label>
      <Segmented
        label="Ansicht"
        value={layout}
        onChange={onLayout}
        options={[
          { value: 'grid', label: <LayoutLabel icon={<LayoutGrid />} text="Raster" /> },
          { value: 'table', label: <LayoutLabel icon={<Rows3 />} text="Tabelle" /> },
        ]}
      />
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
      className="border-line bg-surface text-soft hover:text-ink h-8 max-w-40 shrink-0 rounded-lg border px-2 text-[13px] touch:h-11 max-md:max-w-none max-md:min-w-0 max-md:flex-1 max-md:basis-2/5"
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
      <Skeleton className="h-56 rounded-2xl!" />
      <Skeleton className="mt-3 h-8" />
      <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-3 max-md:grid-cols-2">
        {Array.from({ length: 18 }, (_, index) => (
          <Skeleton key={index} className="h-63 rounded-2xl!" />
        ))}
      </div>
    </div>
  )
}
