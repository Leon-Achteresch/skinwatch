import { Boxes, Plus, Search, Tag } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import type { Side } from '@/bindings/Side'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button } from '@/components/ui/Button'
import { Card, EmptyState } from '@/components/ui/Display'
import { type EntryActions, EntryRow, type PlanContext } from './EntryRow'

const COPY = {
  sell: {
    title: 'Verkaufen',
    emptyTitle: 'Noch nichts zum Verkaufen',
    emptyText: 'Wähle Skins aus deinem Inventar.',
  },
  buy: {
    title: 'Kaufen',
    emptyTitle: 'Noch nichts zum Kaufen',
    emptyText: 'Suche den Skin, den du haben willst.',
  },
}

export function EntryColumn({ side, entries, openSearch, openInventory, ...context }: EntryActions & PlanContext & {
  side: Side
  entries: WatchEntry[]
  openSearch: () => void
  openInventory: () => void
}) {
  const copy = COPY[side]
  return (
    <Card className="@container flex min-w-0 flex-col overflow-hidden">
      <header className="border-line flex h-11 shrink-0 items-center gap-2 border-b pr-1.5 pl-3 touch:h-14">
        <h2 className="font-semibold">{copy.title}</h2>
        <span className="money text-dim flex-1 text-xs">{entries.length || null}</span>
        {side === 'sell' && entries.length > 0 && (
          <Button variant="ghost" className="touch:h-11! h-7! px-3!" onClick={openInventory}>
            <Boxes className="size-3.5" aria-hidden /> Inventar
          </Button>
        )}
        <Button className="touch:h-11! h-7! px-3!" aria-label={`Skin hinzufügen, ${copy.title}`} onClick={openSearch}>
          <Plus className="size-3.5" aria-hidden />
          <span>
            Skin<span className="hidden @[24rem]:inline"> hinzufügen</span>
          </span>
        </Button>
      </header>
      {entries.length ? (
        <ul className="divide-line divide-y">
          <AnimatePresence initial={false}>
            {entries.map((entry) => (
              <EntryRow key={entry.id} entry={entry} {...context} />
            ))}
          </AnimatePresence>
        </ul>
      ) : (
        <EmptyState icon={side === 'sell' ? <Tag /> : <Search />} title={copy.emptyTitle} text={copy.emptyText}>
          <Button onClick={side === 'sell' ? openInventory : openSearch}>
            {side === 'sell' ? 'Inventar öffnen' : 'Skin suchen'}
          </Button>
        </EmptyState>
      )}
    </Card>
  )
}
