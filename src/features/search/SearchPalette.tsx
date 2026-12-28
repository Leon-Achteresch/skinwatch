import { CloudOff, CornerDownLeft, Search, SearchX, X } from 'lucide-react'
import { motion } from 'motion/react'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { SkinHit } from '@/bindings/SkinHit'
import { Button, IconButton } from '@/components/ui/Button'
import { EmptyState, ItemImage, ItemName, Kbd, PriceRange, Skeleton } from '@/components/ui/Display'
import { ActivePill, Spinner } from '@/components/ui/Motion'
import { Dialog } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { useSkinSearch } from '@/lib/queries'
import { withoutPhase } from '@/lib/skins'
import { readRecent, rememberItem } from './recent'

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
  const [recent] = useState(() => readRecent().map((item): SkinHit => ({ item, variants: 1, anyPhase: false, lowCents: null, highCents: null })))
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const term = query.trim()
  const settled = useDebounced(term, 150)
  const search = useSkinSearch(settled)

  const searching = term.length >= 2
  const outdated = searching && (settled !== term || search.isPlaceholderData)
  const failed = searching && !outdated && search.isError
  const results = searching && !failed ? search.data : undefined
  const items = term ? (results ?? []) : recent
  const index = Math.min(active, items.length - 1)
  const current = outdated ? undefined : items[index]

  const changeQuery = (next: string) => {
    setQuery(next)
    setActive(0)
  }
  const openResult = (item: CatalogItem) => {
    rememberItem(item)
    flushSync(onClose)
    openItem(item.name)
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
      openResult(current.item)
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

      <motion.div
        layoutScroll
        className="compact:h-auto compact:min-h-0 compact:flex-1 relative h-[min(400px,calc(88vh-7rem))] overflow-y-auto p-2"
      >
        {items.length > 0 ? (
          <>
            {!term && <p className="label-mono px-2 pt-1 pb-1.5">Zuletzt angesehen</p>}
            <motion.ul
              id={listId}
              role="listbox"
              aria-label={term ? 'Treffer' : 'Zuletzt angesehen'}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: outdated ? 0.5 : 1, y: 0 }}
            >
              {items.map((hit, position) => (
                <ResultRow
                  key={hit.item.name}
                  id={optionId(position)}
                  pillId={`${listId}-active`}
                  hit={hit}
                  active={position === index}
                  onHover={() => setActive(position)}
                  onOpen={() => openResult(hit.item)}
                />
              ))}
            </motion.ul>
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
            <EmptyState icon={<Spinner />} title={CATALOG_LOADING.title} text={CATALOG_LOADING.text} />
          </div>
        ) : searching && (outdated || !results) ? (
          <div role="status" aria-label="Suche läuft">
            {Array.from({ length: 7 }, (_, row) => (
              <div key={row} className="flex h-16 items-center gap-3 px-2">
                <Skeleton className="h-12 w-16" />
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
      </motion.div>

      <footer className="border-line flex h-10 shrink-0 items-center gap-4 border-t px-4 [@media(height<15rem)]:sr-only">
        <p role="status" className="text-soft min-w-0 flex-1 truncate text-xs">
          {summary}
        </p>
        <p id={`${listId}-keys`} className="text-dim flex items-center gap-1.5 text-[11px] touch:hidden">
          <Kbd>
            <CornerDownLeft className="inline size-2.5" aria-label="Enter" />
          </Kbd>
          Öffnen
        </p>
      </footer>
    </div>
  )
}

function ResultRow({ id, pillId, hit, active, onHover, onOpen }: {
  id: string
  pillId: string
  hit: SkinHit
  active: boolean
  onHover: () => void
  onOpen: () => void
}) {
  const { item, variants, anyPhase, lowCents, highCents } = hit
  const family = variants > 1
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      onMouseMove={active ? undefined : onHover}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onOpen}
      className="relative isolate flex h-16 items-center gap-3 rounded-lg px-2"
    >
      {active && <ActivePill id={pillId} value={id} radius={8} className="touch:hidden -z-10" />}
      <ItemImage src={item.imageUrl} glow={item.rarityColor} className="h-12 w-16" />
      <span className="min-w-0 flex-1">
        <ItemName item={anyPhase ? { ...item, name: withoutPhase(item.name) } : item} wearless={family} />
      </span>
      {lowCents !== null && highCents !== null && (
        <span className="money shrink-0 text-right">
          <span className="block font-medium">
            <PriceRange lowCents={lowCents} highCents={highCents} />
          </span>
          {lowCents !== highCents && (
            <span className="text-dim block text-[11px] leading-4">{anyPhase ? 'je nach Phase' : family ? 'je nach Zustand' : 'je nach Seite'}</span>
          )}
        </span>
      )}
    </li>
  )
}
