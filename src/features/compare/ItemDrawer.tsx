import { ArrowUpRight, Ban, Check, CloudOff, SearchX, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Side } from '@/bindings/Side'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Badge, EmptyState, ItemImage, MarketMark, Skeleton } from '@/components/ui/Display'
import { Dialog, markAsInitialFocus } from '@/components/ui/Overlay'
import { call, errorCode, errorMessage } from '@/lib/api'
import { splitName } from '@/lib/format'
import { useAppState, useCommand, useComparison, useEntries, useStoredInventory } from '@/lib/queries'
import { OfferList, type OfferMode } from './OfferList'
import { PriceHistory } from './PriceHistory'
import { marketsByRelevance } from './ranking'
import { rarityName } from './rarity'

const SIDES = {
  sell: { add: 'Ich verkaufe das', listed: 'Du verkaufst das', short: 'Im Verkauf', remove: 'Nicht mehr verkaufen' },
  buy: { add: 'Ich will das kaufen', listed: 'Du willst das kaufen', short: 'Kaufliste', remove: 'Nicht mehr kaufen' },
}

interface Notice {
  text: string
  undo?: WatchEntry
}

export function ItemDrawer({ name, onClose }: { name: string | null; onClose: () => void }) {
  return (
    <Dialog open={name !== null} onClose={onClose} label={`Preisvergleich ${name ?? ''}`} side="right" className="w-[480px]!">
      {name !== null && <ItemPanel key={name} name={name} onClose={onClose} />}
    </Dialog>
  )
}

function ItemPanel({ name, onClose }: { name: string; onClose: () => void }) {
  const [chosen, setChosen] = useState<Side | null>(null)
  const [sellMode, setSellMode] = useState<Exclude<OfferMode, 'buy'>>('sell')
  const [notice, setNotice] = useState<Notice | null>(null)
  useEffect(() => void call('open_item', { name }).catch(() => {}), [name])
  const comparison = useComparison(name)
  const entries = useEntries()
  const state = useAppState()
  const add = useCommand('add_entry')
  const remove = useCommand('remove_entry')
  const refresh = useCommand('refresh_prices')
  const openUrl = useCommand('open_url')

  const entryFor = (side: Side) => entries.data?.find((entry) => entry.side === side && entry.item.name === name)
  const side = chosen ?? (entryFor('buy') && !entryFor('sell') ? 'buy' : 'sell')
  const mode = side === 'buy' ? 'buy' : sellMode
  const showError = (error: unknown) => setNotice({ text: errorMessage(error) })

  const addEntry = (target: Side, quantity = 1, targetCents: number | null = null) => {
    setNotice(null)
    setChosen(target)
    add.mutate({ entry: { side: target, name, quantity, targetCents } }, { onError: showError })
  }
  const removeEntry = (entry: WatchEntry) => {
    setNotice(null)
    remove.mutate({ id: entry.id }, { onSuccess: () => setNotice({ text: 'Von deiner Liste entfernt.', undo: entry }), onError: showError })
  }
  const open = (url: string) => {
    setNotice(null)
    openUrl.mutate({ url }, { onError: showError })
  }

  const { data } = comparison
  const owned = useStoredInventory().data?.items.filter((candidate) => candidate.item.name === name) ?? []
  const unsellable = data
    ? ![data.sell, data.sellNow, data.buy, data.links].some((list) => list.length)
    : errorCode(comparison.error) === 'not_found' && !owned.some((candidate) => candidate.marketable)
  const { title, subtitle, wear } = splitName(name)
  const rarity = data && rarityName(data.item)
  const nameOf = (id: string) => state.data?.markets.find(({ info }) => info.id === id)?.info.name ?? id

  return (
    <div className="flex h-full flex-col">
      <header className="border-line shrink-0 border-b p-4">
        <div className="flex items-start gap-3">
          {data || comparison.isError ? <ItemImage src={(data ?? owned[0])?.item.imageUrl ?? null} className="size-16" /> : <Skeleton className="size-16 shrink-0" />}
          <div className="min-w-0 flex-1">
            <h2
              ref={markAsInitialFocus}
              tabIndex={-1}
              title={name}
              className="line-clamp-2 text-[17px] leading-6 font-semibold tracking-tight outline-none select-text"
            >
              {title}
            </h2>
            {subtitle && <p className="text-soft truncate">{subtitle}</p>}
            <p className="mt-1 flex h-5 items-center gap-1.5">
              {wear && <Badge>{wear}</Badge>}
              {rarity && (
                <Badge>
                  <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: data.item.rarityColor ?? undefined }} />
                  {rarity}
                </Badge>
              )}
              {data?.item.category && <span className="text-dim truncate text-[11px]">{data.item.category}</span>}
            </p>
          </div>
          <IconButton label="Schließen" className="touch:-mt-2 touch:-mr-2" onClick={onClose}>
            <X />
          </IconButton>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 empty:hidden">
          {(['sell', 'buy'] as const).map((target) => {
            const entry = entryFor(target)
            const busy = add.isPending || remove.isPending
            return entry ? (
              <div key={target} className="bg-accent/10 text-accent flex h-8 items-center gap-1.5 rounded-full pr-0.5 pl-3 font-medium touch:h-11">
                <Check className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  <span className="max-md:hidden">{SIDES[target].listed}</span>
                  <span className="md:hidden">{SIDES[target].short}</span>
                </span>
                <IconButton label={SIDES[target].remove} disabled={busy} onClick={() => removeEntry(entry)}>
                  <X />
                </IconButton>
              </div>
            ) : unsellable ? null : (
              <Button key={target} className="max-md:px-2" disabled={!entries.data || busy || comparison.isPending} onClick={() => addEntry(target)}>
                {SIDES[target].add}
              </Button>
            )
          })}
        </div>
        {entries.isError && (
          <p role="alert" className="text-soft mt-2 flex items-center gap-2">
            <span className="min-w-0 flex-1">Deine Liste wurde nicht geladen.</span>
            <Button variant="ghost" onClick={() => void entries.refetch()}>
              Erneut versuchen
            </Button>
          </p>
        )}
        <div role="status">
          {notice && (
            <p className="text-soft mt-2 flex min-h-8 items-center gap-2">
              <span className="min-w-0 flex-1">{notice.text}</span>
              {notice.undo && (
                <Button
                  variant="ghost"
                  onClick={() => notice.undo && addEntry(notice.undo.side, notice.undo.quantity, notice.undo.targetCents)}
                >
                  Rückgängig
                </Button>
              )}
            </p>
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        {unsellable ? (
          <EmptyState icon={<Ban />} title="Nicht verkaufbar" text="Für diesen Gegenstand gibt es keinen Markt." />
        ) : (
          <section aria-label="Angebote">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="border-line inline-flex rounded-full border">
                <Segmented
                  label="Was hast du vor?"
                  value={side}
                  onChange={setChosen}
                  options={[
                    { value: 'sell', label: 'Verkaufen' },
                    { value: 'buy', label: 'Kaufen' },
                  ]}
                />
              </div>
              {side === 'sell' && (
                <div className="border-line inline-flex rounded-full border">
                  <Segmented
                    label="Wie schnell verkaufen?"
                    value={sellMode}
                    onChange={setSellMode}
                    options={[
                      { value: 'sell', label: 'Warten' },
                      { value: 'sellNow', label: 'Sofort verkaufen' },
                    ]}
                  />
                </div>
              )}
            </div>
            {data ? (
              data[mode].length > 0 ? (
                <OfferList offers={data[mode]} mode={mode} onOpen={open} />
              ) : mode === 'sellNow' ? (
                <EmptyState
                  icon={<SearchX />}
                  title="Keine Kaufangebote bekannt"
                  text="Skinwatch kennt gerade niemanden, der diesen Skin sofort kauft."
                >
                  <Button onClick={() => setSellMode('sell')}>Preise mit Warten zeigen</Button>
                </EmptyState>
              ) : (
                <EmptyState
                  icon={<SearchX />}
                  title={side === 'sell' ? 'Kein Verkaufspreis bekannt' : 'Kein Kaufpreis bekannt'}
                  text="Keine deiner Seiten hat gerade einen Preis für diesen Skin."
                >
                  <Button busy={refresh.isPending || state.data?.refreshing} onClick={() => refresh.mutate(undefined, { onError: showError })}>
                    Preise neu laden
                  </Button>
                </EmptyState>
              )
            ) : comparison.isError ? (
              <div role="alert">
                <EmptyState icon={<CloudOff />} title="Vergleich nicht geladen" text={errorMessage(comparison.error)}>
                  <Button onClick={() => void comparison.refetch()}>Erneut versuchen</Button>
                </EmptyState>
              </div>
            ) : (
              <OffersSkeleton />
            )}
          </section>
        )}

        {data && data.links.length > 0 && (
          <section aria-label="Selbst nachsehen" className="border-line border-t pt-4">
            <h3 className="font-semibold">Selbst nachsehen</h3>
            <p className="text-soft mb-2.5">Von diesen Seiten kennt Skinwatch keine Preise.</p>
            <ul className="flex flex-wrap gap-1.5">
              {data.links.map((link) => (
                <li key={link.marketId}>
                  <Button className="px-2.5!" onClick={() => open(link.url)}>
                    <MarketMark id={link.marketId} name={link.marketName} className="size-4!" />
                    {link.marketName}
                    <ArrowUpRight className="text-dim size-3.5" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {data && !unsellable && (
          <div className="border-line border-t pt-4">
            <PriceHistory name={name} relevance={marketsByRelevance(data)} nameOf={nameOf} />
          </div>
        )}
      </div>
    </div>
  )
}

function OffersSkeleton() {
  return (
    <div role="status" aria-label="Preise werden geladen">
      <Skeleton className="h-5 w-72" />
      <Skeleton className="mt-2 mb-3 h-4 w-40" />
      <Skeleton className="h-36 rounded-2xl" />
      <Skeleton className="mt-4 mb-2 h-4 w-56" />
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} className="mt-2 h-18" />
      ))}
    </div>
  )
}
