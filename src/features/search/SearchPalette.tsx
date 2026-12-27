import { Check, CloudOff, CornerDownLeft, LoaderCircle, Plus, Search, SearchX, X } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Side } from '@/bindings/Side'
import { Button, IconButton } from '@/components/ui/Button'
import { EmptyState, ItemImage, ItemName, Kbd, Skeleton } from '@/components/ui/Display'
import { Dialog } from '@/components/ui/Overlay'
import { rarityName } from '@/features/compare/rarity'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { modKey } from '@/lib/platform'
import { useCommand, useEntries, useSearch } from '@/lib/queries'
import { readRecent, rememberItem } from './recent'

const LISTS: Record<Side, { button: string; list: string }> = {
  sell: { button: 'Verkaufen', list: 'Verkaufsliste' },
  buy: { button: 'Kaufen', list: 'Kaufliste' },
}
const MAX_RESULTS = 30
export const CATALOG_LOADING = { title: 'Die Skin-Liste lädt noch', text: 'Das passiert nur beim ersten Start. Deine Suche läuft gleich von selbst weiter.' }

function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}

interface PaletteProps {
  onClose: () => void
  openItem: (name: string) => void
}

export function SearchPalette({ open, ...props }: PaletteProps & { open: boolean }) {
  return (
    <Dialog open={open} onClose={props.onClose} label="Skin suchen" side="top" className="w-[640px] overflow-hidden">
      <Palette {...props} />
    </Dialog>
  )
}

function Palette({ onClose, openItem }: PaletteProps) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [message, setMessage] = useState<string | null>(null)
  const [recent] = useState(readRecent)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const term = query.trim()
  const settled = useDebounced(term, 150)
  const search = useSearch(settled)
  const entries = useEntries()
  const add = useCommand('add_entry')

  const searching = term.length >= 2
  const outdated = searching && (settled !== term || search.isPlaceholderData)
  const failed = searching && !outdated && search.isError
  const results = searching && !failed ? search.data : undefined
  const items = term ? (results ?? []) : recent
  const index = Math.min(active, items.length - 1)
  const current = outdated ? undefined : items[index]

  const isListed = (item: CatalogItem, side: Side) =>
    !!entries.data?.some((entry) => entry.side === side && entry.item.name === item.name)

  const changeQuery = (next: string) => {
    setQuery(next)
    setActive(0)
    setMessage(null)
  }
  const openResult = (item: CatalogItem) => {
    rememberItem(item)
    onClose()
    openItem(item.name)
  }
  const addResult = (item: CatalogItem, side: Side) => {
    const { list } = LISTS[side]
    if (add.isPending) return
    if (isListed(item, side)) return setMessage(`Steht schon auf deiner ${list}.`)
    setMessage(null)
    add.mutate(
      { entry: { side, name: item.name, quantity: 1, targetCents: null } },
      {
        onSuccess: () => {
          rememberItem(item)
          setMessage(`Steht jetzt auf deiner ${list}.`)
        },
        onError: (error) => setMessage(`Nicht hinzugefügt: ${errorMessage(error)}`),
      },
    )
  }

  const optionId = (position: number) => `${listId}-${position}`
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!items.length) return
      const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      setActive(next)
      document.getElementById(optionId(next))?.scrollIntoView?.({ block: 'nearest' })
    }
    if (event.key === 'Enter' && current && !event.repeat) {
      event.preventDefault()
      if (event.metaKey || event.ctrlKey) addResult(current, 'buy')
      else if (event.shiftKey) addResult(current, 'sell')
      else openResult(current)
    }
  }

  const found = results && !outdated && results.length > 0
  const summary = found
    ? results.length >= MAX_RESULTS
      ? `Die ersten ${results.length} Treffer`
      : `${results.length} Treffer`
    : null

  return (
    <div className="compact:h-full flex flex-col">
      <div className="border-line flex h-12 shrink-0 items-center gap-2.5 border-b px-4 max-md:h-14 max-md:pr-2">
        <Search className="text-dim size-4 shrink-0" aria-hidden />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Skin suchen"
          aria-expanded={items.length > 0}
          aria-controls={items.length > 0 ? listId : undefined}
          aria-activedescendant={current ? optionId(index) : undefined}
          aria-autocomplete="list"
          aria-describedby={`${listId}-keys`}
          placeholder="Skin suchen, z. B. awp asiimov"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => changeQuery(event.target.value)}
          onKeyDown={onKeyDown}
          className="placeholder:text-dim h-full min-w-0 flex-1 bg-transparent text-sm outline-none select-text"
        />
        <span className="compact:hidden flex">
          <Kbd>Esc</Kbd>
        </span>
        <span className="compact:flex hidden">
          <IconButton label="Suche schließen" onClick={onClose}>
            <X />
          </IconButton>
        </span>
      </div>

      <div className="compact:h-auto compact:min-h-0 compact:flex-1 h-[min(400px,calc(88vh-7rem))] overflow-y-auto p-2">
        {items.length > 0 ? (
          <>
            {!term && <p className="label-mono px-2 pt-1 pb-1.5">Zuletzt angesehen</p>}
            <ul
              id={listId}
              role="listbox"
              aria-label={term ? 'Treffer' : 'Zuletzt angesehen'}
              className={cx('transition-opacity', outdated && 'opacity-50')}
            >
              {items.map((item, position) => (
                <ResultRow
                  key={item.name}
                  id={optionId(position)}
                  item={item}
                  active={position === index}
                  listed={{ sell: isListed(item, 'sell'), buy: isListed(item, 'buy') }}
                  onHover={() => setActive(position)}
                  onOpen={() => openResult(item)}
                  onAdd={(side) => addResult(item, side)}
                />
              ))}
            </ul>
          </>
        ) : failed ? (
          <div role="alert">
            <EmptyState icon={<CloudOff />} title="Suche gerade nicht möglich" text={errorMessage(search.error)}>
              <p className="text-dim -mt-1">Beim ersten Start lädt Skinwatch erst die Skin-Liste.</p>
              <Button
                onClick={() => {
                  void search.refetch()
                  input.current?.focus()
                }}
              >
                Erneut versuchen
              </Button>
            </EmptyState>
          </div>
        ) : searching && !outdated && results === null ? (
          <div role="status">
            <EmptyState icon={<LoaderCircle className="animate-spin" />} title={CATALOG_LOADING.title} text={CATALOG_LOADING.text} />
          </div>
        ) : searching && (outdated || !results) ? (
          <div role="status" aria-label="Suche läuft">
            {Array.from({ length: 7 }, (_, row) => (
              <div key={row} className="flex h-[52px] items-center gap-3 px-2">
                <Skeleton className="size-10" />
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-44" />
                  <Skeleton className="h-3 w-28" />
                </div>
              </div>
            ))}
          </div>
        ) : searching ? (
          <EmptyState icon={<SearchX />} title="Kein Skin gefunden" text={`Für „${term}“ gibt es keinen Treffer. Oft hilft ein Wort weniger.`}>
            <Button
              onClick={() => {
                changeQuery('')
                input.current?.focus()
              }}
            >
              Suche leeren
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            icon={<Search />}
            title={term ? 'Noch ein Zeichen' : 'Welchen Skin suchst du?'}
            text={term ? 'Die Suche startet ab zwei Zeichen.' : 'Tipp Waffe und Namen ein, die Reihenfolge ist egal.'}
          />
        )}
      </div>

      <footer className="border-line flex h-10 shrink-0 items-center gap-4 border-t px-4 [@media(height<15rem)]:sr-only">
        <p role="status" className="text-soft min-w-0 flex-1 truncate text-xs">
          {message ?? summary}
        </p>
        <p id={`${listId}-keys`} className="text-dim flex items-center gap-3 text-[11px] touch:hidden">
          <Hint keys={<CornerDownLeft className="inline size-2.5" aria-label="Enter" />}>Öffnen</Hint>
          <Hint keys={<>{modKey} <CornerDownLeft className="inline size-2.5" aria-label="Enter" /></>}>Kaufen</Hint>
          <Hint keys={<>⇧ <CornerDownLeft className="inline size-2.5" aria-label="Enter" /></>}>Verkaufen</Hint>
        </p>
      </footer>
    </div>
  )
}

function Hint({ keys, children }: { keys: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <Kbd>{keys}</Kbd>
      {children}
    </span>
  )
}

function ResultRow({ id, item, active, listed, onHover, onOpen, onAdd }: {
  id: string
  item: CatalogItem
  active: boolean
  listed: Record<Side, boolean>
  onHover: () => void
  onOpen: () => void
  onAdd: (side: Side) => void
}) {
  const details = [rarityName(item), item.category].filter(Boolean).join(' · ')
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      onMouseMove={active ? undefined : onHover}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onOpen}
      className={cx(
        'flex h-[52px] items-center gap-3 rounded-lg px-2 max-md:h-auto max-md:flex-wrap max-md:gap-y-1.5 max-md:py-2',
        active && 'bg-active touch:bg-transparent',
      )}
    >
      <ItemImage src={item.imageUrl} className="size-10" />
      <span className="min-w-0 flex-1">
        <ItemName item={item} />
      </span>
      <span className="text-soft max-w-44 shrink-0 truncate text-[11px] max-md:hidden">{details}</span>
      <span aria-hidden className="flex shrink-0 gap-1 max-md:basis-full max-md:gap-2 max-md:pl-13">
        {(['sell', 'buy'] as const).map((side) => {
          const Icon = listed[side] ? Check : Plus
          return (
            <button
              key={side}
              type="button"
              tabIndex={-1}
              title={listed[side] ? `Steht auf deiner ${LISTS[side].list}` : `Auf die ${LISTS[side].list}`}
              onClick={(event) => {
                event.stopPropagation()
                onAdd(side)
              }}
              className={cx(
                'inline-flex h-7 items-center gap-1 rounded-full pr-2.5 pl-2 text-xs font-medium transition-colors touch:h-11 max-md:flex-1 max-md:justify-center',
                listed[side] ? 'bg-accent/10 text-accent' : 'bg-raised text-soft hover:text-ink',
                !active && !listed[side] && 'invisible touch:visible',
              )}
            >
              <Icon className="size-3.5" />
              {LISTS[side].button}
            </button>
          )
        })}
      </span>
      {(listed.sell || listed.buy) && (
        <span className="sr-only">
          Auf deiner {listed.sell && listed.buy ? 'Verkaufs- und Kaufliste' : LISTS[listed.sell ? 'sell' : 'buy'].list}
        </span>
      )}
    </li>
  )
}
