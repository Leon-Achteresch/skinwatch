import { Bell, BellOff, Boxes, Check, Lock, Plus, Search, Tag, Trash2, TriangleAlert } from 'lucide-react'
import type { Offer } from '@/bindings/Offer'
import type { Plan } from '@/bindings/Plan'
import type { PlanOptions } from '@/bindings/PlanOptions'
import type { Side } from '@/bindings/Side'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button, IconButton } from '@/components/ui/Button'
import { MoneyInput, Toggle } from '@/components/ui/Controls'
import { Badge, Card, EmptyState, ItemImage, ItemName, MarketMark, Skeleton } from '@/components/ui/Display'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { WARNING_TEXT, warningTone } from '@/lib/labels'
import { lockText } from '@/features/inventory/model'
import { useStoredInventory } from '@/lib/queries'
import { REASON_TEXT, useEntryStatus, warningsOf } from './model'
import { QuantityInput } from './QuantityInput'
import type { EntryChange } from './useWatchEntries'

const COPY = {
  sell: {
    title: 'Verkaufen',
    target: 'Mindestens',
    targetShort: 'Mind.',
    emptyTitle: 'Noch nichts zum Verkaufen',
    emptyText: 'Wähle Skins aus deinem Inventar.',
  },
  buy: {
    title: 'Kaufen',
    target: 'Höchstens',
    targetShort: 'Max.',
    emptyTitle: 'Noch nichts zum Kaufen',
    emptyText: 'Suche den Skin, den du haben willst.',
  },
}

interface EntryActions {
  onUpdate: (change: EntryChange) => void
  onRemove: (entry: WatchEntry) => void
  openItem: (name: string) => void
}

interface PlanContext {
  plan: Plan | undefined
  planPending: boolean
  options: PlanOptions
}

function EntryPrice({ offers, cents, loading, muted }: {
  offers: Offer[]
  cents: number
  loading: boolean
  muted: boolean
}) {
  const [first, ...more] = offers
  if (!first) {
    return loading ? <Skeleton className="h-9 w-20 shrink-0" /> : <span className="text-dim shrink-0">unbekannt</span>
  }
  return (
    <span className="flex shrink-0 flex-col items-end">
      <span className={cx('money font-medium', muted && 'text-dim')}>{formatMoney(cents)}</span>
      <span className="text-dim flex items-center gap-1 text-[11px] leading-4">
        <MarketMark id={first.marketId} name={first.marketName} className="size-3.5! rounded-[3px]! text-[8px]!" />
        {more.length ? `${offers.length} Seiten` : first.marketName}
      </span>
    </span>
  )
}

function EntryRow({ entry, plan, planPending, options, onUpdate, onRemove, openItem }: EntryActions & PlanContext & {
  entry: WatchEntry
}) {
  const copy = COPY[entry.side]
  const { name } = entry.item
  const change = (patch: EntryChange['patch']) => onUpdate({ id: entry.id, patch })
  const { loading, muted, reason, placed, offers, cents, creditCents, units, reached, gapCents } = useEntryStatus(entry, plan, options)
  const inventory = useStoredInventory()
  const lock = entry.side === 'sell' ? lockText(inventory.data?.items, name) : null
  const each = cents / units
  const hasTarget = entry.targetCents !== null
  const alerting = entry.alertEnabled && hasTarget
  const alertLabel = !hasTarget ? 'Alarm braucht erst ein Ziel' : alerting ? 'Alarm ausschalten' : 'Alarm einschalten'

  return (
    <li className="hover:bg-raised/40 relative grid grid-cols-[36px_minmax(0,1fr)] gap-x-2.5 gap-y-2 px-3 py-3 transition-colors">
      <ItemImage src={entry.item.imageUrl} className={cx('size-9', !entry.inPlan && 'opacity-50')} />
      <div className={cx('flex min-w-0 items-center gap-3', !entry.inPlan && 'text-dim')}>
        <button
          type="button"
          aria-label={`Details zu ${name}`}
          onClick={() => openItem(name)}
          className="min-w-0 flex-1 rounded text-left after:absolute after:inset-0"
        >
          <ItemName item={entry.item} />
        </button>
        <EntryPrice offers={offers} cents={cents} loading={planPending || loading} muted={muted} />
      </div>
      <span title="Im Plan mitrechnen" className="relative z-10 flex items-center touch:h-11 touch:self-start">
        <Toggle
          label={`Im Plan mitrechnen, ${name}`}
          checked={entry.inPlan}
          onChange={(inPlan) => change({ inPlan })}
        />
      </span>
      <div className="touch:@max-md:flex-wrap relative z-10 flex min-w-0 items-center gap-2">
        <QuantityInput value={entry.quantity} itemName={name} onCommit={(quantity) => change({ quantity })} />
        <div className="touch:@max-md:order-1 touch:@max-md:flex touch:@max-md:basis-full touch:@max-md:items-center touch:@max-md:gap-2 contents">
          <span className="text-dim text-xs" aria-hidden title="Pro Stück, nach allen Gebühren">
            <span className="touch:@max-md:inline hidden @[24rem]:inline">{copy.target}</span>
            <span className="touch:@max-md:hidden @[24rem]:hidden">{copy.targetShort}</span>
          </span>
          <div className="touch:@max-md:max-w-none max-w-28 min-w-0 flex-1">
            <MoneyInput
              label={`${copy.target} pro Stück nach Gebühren, ${name}`}
              cents={entry.targetCents}
              onCommit={(targetCents) => change({ targetCents })}
              className="touch:h-11! h-7! px-2!"
            />
          </div>
        </div>
        <span className="ml-auto flex">
          <IconButton
            label={alertLabel}
            aria-label={`${alertLabel}, ${name}`}
            disabled={!hasTarget}
            onClick={() => change({ alertEnabled: !entry.alertEnabled })}
            className={cx('touch:size-11! touch:[&_svg]:size-5! size-6! [&_svg]:size-3.5!', alerting && 'text-ink!')}
          >
            {alerting ? <Bell /> : <BellOff />}
          </IconButton>
          <IconButton
            label="Entfernen"
            aria-label={`Entfernen, ${name}`}
            onClick={() => onRemove(entry)}
            className="touch:size-11! touch:[&_svg]:size-5! size-6! [&_svg]:size-3.5!"
          >
            <Trash2 />
          </IconButton>
        </span>
      </div>
      <div className="col-start-2 flex flex-wrap items-center gap-1.5 empty:hidden">
        {!entry.inPlan && <Badge>Nicht im Plan</Badge>}
        {reason && (
          <Badge tone="warn">
            <TriangleAlert className="size-3" aria-hidden />
            {placed ? `Nur teilweise: ${REASON_TEXT[reason]}` : REASON_TEXT[reason]}
          </Badge>
        )}
        {reason === 'targetNotReached' && reached === false && (
          <span className="money text-soft text-[11px]">
            {entry.side === 'sell' ? `Es fehlen ${formatMoney(gapCents)}` : `${formatMoney(gapCents)} zu teuer`}
          </span>
        )}
        {reached && (
          <Badge tone="accent">
            <Check className="size-3" aria-hidden /> Ziel erreicht
          </Badge>
        )}
        {placed && reached === false && !reason && <Badge>{REASON_TEXT.targetNotReached}</Badge>}
        {lock && (
          <Badge tone="warn">
            <Lock className="size-3" aria-hidden />
            {lock}
          </Badge>
        )}
        {creditCents > 0 && <Badge tone="warn">{formatMoney(creditCents)} bleiben als Guthaben</Badge>}
        {units > 1 && offers.length === 1 && (
          <span className="money text-soft text-[11px]">
            {Number.isInteger(each) ? 'je' : 'je etwa'} {formatMoney(each)}
          </span>
        )}
        {warningsOf(offers).map((warning) => (
          <Badge key={warning} tone={warningTone(warning)}>
            {WARNING_TEXT[warning]}
          </Badge>
        ))}
      </div>
    </li>
  )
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
          {entries.map((entry) => (
            <EntryRow key={entry.id} entry={entry} {...context} />
          ))}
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
