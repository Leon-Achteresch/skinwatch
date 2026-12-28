import { Check } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { type ReactNode, useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Side } from '@/bindings/Side'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { ItemImage, ItemName, Skeleton } from '@/components/ui/Display'
import { ListRow } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { CATALOG_LOADING } from '@/features/search/SearchPalette'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { useMedia } from '@/lib/media'
import { useCommand, useEntries, useSearch } from '@/lib/queries'

export function ListSearch() {
  const [query, setQuery] = useState('')
  const touch = useMedia('(pointer: coarse)')
  const search = useSearch(query)
  const entries = useEntries()
  const searching = query.trim().length >= 2
  const listed = entries.data ?? []
  const items = searching ? (search.data ?? []) : [...new Map(listed.map((entry) => [entry.item.name, entry.item])).values()]
  const error = search.error ?? entries.error

  return (
    <div className="w-full space-y-3">
      <TextInput
        type="search"
        autoFocus={!touch}
        aria-label="Skin suchen"
        placeholder="Skin suchen, zum Beispiel AK-47 Redline"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="bg-surface h-10 px-3.5"
      />
      <div className="border-line h-64 overflow-y-auto rounded-2xl border">
        {error ? (
          <Hint>
            {errorMessage(error)}
            <Button onClick={() => void (search.error ? search.refetch() : entries.refetch())}>Noch einmal</Button>
          </Hint>
        ) : searching && search.isPending ? (
          <div className="space-y-2 p-3">
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} className="h-12" />
            ))}
          </div>
        ) : items.length ? (
          <ul className="divide-line divide-y">
            <AnimatePresence key={String(searching)} initial={false}>
              {items.map((item) => (
                <ResultRow key={item.name} item={item} listed={listed} disabled={!entries.data} />
              ))}
            </AnimatePresence>
          </ul>
        ) : (
          <Hint>
            {!searching
              ? 'Such einen Skin und wähle Verkaufen oder Kaufen.'
              : search.data === null
                ? `${CATALOG_LOADING.title}. ${CATALOG_LOADING.text}`
                : 'Kein Skin gefunden.'}
          </Hint>
        )}
      </div>
    </div>
  )
}

const Hint = ({ children }: { children: ReactNode }) => (
  <div className="text-soft flex h-full flex-col items-center justify-center gap-3 px-6 text-center">{children}</div>
)

function ResultRow({ item, listed, disabled }: { item: CatalogItem; listed: WatchEntry[]; disabled: boolean }) {
  return (
    <ListRow>
      <div className="flex h-14 items-center gap-3 px-3 max-md:h-auto max-md:flex-wrap max-md:gap-y-1.5 max-md:py-2">
        <ItemImage src={item.imageUrl} glow={item.rarityColor} className="h-10 w-13" />
        <span className="min-w-0 flex-1 text-left max-md:basis-3/5">
          <ItemName item={item} />
        </span>
        {(['sell', 'buy'] as const).map((side) => (
          <SideButton
            key={side}
            side={side}
            name={item.name}
            entry={listed.find((entry) => entry.side === side && entry.item.name === item.name)}
            disabled={disabled}
          />
        ))}
      </div>
    </ListRow>
  )
}

function SideButton({ side, name, entry, disabled }: { side: Side; name: string; entry: WatchEntry | undefined; disabled: boolean }) {
  const add = useCommand('add_entry')
  const remove = useCommand('remove_entry')
  const label = side === 'sell' ? 'Verkaufen' : 'Kaufen'
  const toast = useToast()
  const onError = (error: unknown) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` })
  return (
    <Button
      aria-pressed={!!entry}
      aria-label={`${name} ${label.toLowerCase()}`}
      disabled={disabled || add.isPending || remove.isPending}
      onClick={() =>
        entry
          ? remove.mutate({ id: entry.id }, { onError })
          : add.mutate({ entry: { side, name, quantity: 1, targetCents: null } }, { onError })
      }
      className={cx('touch:h-11! h-7! px-3! max-md:flex-1', entry && 'bg-accent/15! text-accent!')}
    >
      {entry && <Check className="size-3.5" aria-hidden />}
      {label}
    </Button>
  )
}
