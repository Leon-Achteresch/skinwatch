import { Bell, ChevronDown, Lightbulb, Lock, ReceiptText, Trash2, TrendingDown, TrendingUp, TriangleAlert } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useId, useState } from 'react'
import type { Offer } from '@/bindings/Offer'
import type { Plan } from '@/bindings/Plan'
import type { PlanOptions } from '@/bindings/PlanOptions'
import type { SkinInsight } from '@/bindings/SkinInsight'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button } from '@/components/ui/Button'
import { MoneyInput, Toggle } from '@/components/ui/Controls'
import { Badge, ItemName, PriceRange, Skeleton } from '@/components/ui/Display'
import { AnimatedMoney, ListRow, Reveal, Tick } from '@/components/ui/Motion'
import { lockText } from '@/features/inventory/model'
import { describeSignal } from '@/features/skin/signal'
import { useWorthMore } from '@/features/skin/specimen'
import { OwnImage } from '@/features/inventory/OwnImage'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { WARNING_TEXT, warningTone } from '@/lib/labels'
import { useStoredInventory } from '@/lib/queries'
import { REASON_TEXT, useEntryStatus, warningsOf } from './model'
import { OfferMarkets } from './OfferMarkets'
import { QuantityInput } from './QuantityInput'
import { bestTip } from './tips'
import type { EntryChange } from './useWatchEntries'

const TARGET = {
  sell: { label: 'Mindestens', short: 'mind.' },
  buy: { label: 'Höchstens', short: 'max.' },
}

export interface EntryActions {
  onUpdate: (change: EntryChange) => void
  onRemove: (entry: WatchEntry) => void
  openItem: (name: string) => void
}

export interface PlanContext {
  plan: Plan | undefined
  planPending: boolean
  options: PlanOptions
  insights: SkinInsight[]
}

function EntryPrice({ offers, cents, loading, muted }: {
  offers: Offer[]
  cents: number
  loading: boolean
  muted: boolean
}) {
  if (!offers.length) {
    return loading ? <Skeleton className="h-9 w-20 shrink-0" /> : <span className="text-dim shrink-0">Kein Preis</span>
  }
  return (
    <span className="flex shrink-0 flex-col items-end">
      <span className={cx('money text-sm font-semibold', muted && 'text-dim')}>
        <AnimatedMoney cents={cents} />
      </span>
      <OfferMarkets offers={offers} />
    </span>
  )
}

const Setting = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <div className="flex min-h-9 items-center justify-between gap-3 touch:min-h-12">
    <span className="min-w-0">
      {label}
      {hint && <span className="text-dim block text-[11px] leading-4">{hint}</span>}
    </span>
    {children}
  </div>
)

export function EntryRow({ entry, plan, planPending, options, insights, onUpdate, onRemove, openItem }: EntryActions & PlanContext & {
  entry: WatchEntry
}) {
  const [open, setOpen] = useState(false)
  const settingsId = useId()
  const target = TARGET[entry.side]
  const { name } = entry.item
  const change = (patch: EntryChange['patch']) => onUpdate({ id: entry.id, patch })
  const { loading, muted, reason, placed, offers, range, cents, creditCents, units, reached, gapCents } = useEntryStatus(entry, plan, options)
  const inventory = useStoredInventory()
  const lock = entry.side === 'sell' ? lockText(inventory.data?.items, name) : null
  const copy = entry.side === 'sell' ? inventory.data?.items.find(({ item, floatValue }) => item.name === name && floatValue !== null) : undefined
  const insight = insights.find(({ item }) => item.name === name)
  const isSpecial = useWorthMore(copy)
  const signal = insight && describeSignal(insight.signal, entry.side, isSpecial)
  const tip = bestTip(insight, entry.side)
  const each = cents / units
  const alerting = entry.alertEnabled && entry.targetCents !== null
  const warnings = warningsOf(offers)
  const hints = warnings.filter((warning) => warningTone(warning) === 'neutral')
  const signalIsGood = signal?.mood === 'good'
  const [Good, Bad] = entry.side === 'sell' ? [TrendingUp, TrendingDown] : [TrendingDown, TrendingUp]
  const good = [reached && 'Ziel erreicht', signalIsGood && signal.title].filter(Boolean).join(' · ')

  return (
    <ListRow>
      <div className="hover:bg-raised/40 relative grid grid-cols-[64px_minmax(0,1fr)] gap-x-3 px-3 py-3">
        <motion.span initial={false} animate={{ opacity: entry.inPlan ? 1 : 0.5 }}>
          <OwnImage name={entry.side === 'sell' ? name : null} src={entry.item.imageUrl} glow={entry.item.rarityColor} className="h-12 w-16" />
        </motion.span>
        <div className="min-w-0">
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
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <button
              type="button"
              aria-label={`Einstellen, ${name}`}
              aria-expanded={open}
              aria-controls={settingsId}
              onClick={() => setOpen(!open)}
              className={cx(
                'money text-soft hover:text-ink border-line relative z-10 -ml-0.5 flex h-6 items-center gap-1.5 rounded-full border px-2 text-[11px] touch:h-9 touch:px-3 touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-1',
                open && 'bg-active text-ink',
              )}
            >
              {entry.quantity} Stück
              {entry.targetCents !== null && ` · ${target.short} ${formatMoney(entry.targetCents)}`}
              {alerting && <Bell className="size-3" aria-label="Alarm an" />}
              <motion.span className="flex" initial={false} animate={{ rotate: open ? 180 : 0 }}>
                <ChevronDown className="size-3" aria-hidden />
              </motion.span>
            </button>
            {good && (
              <span title={signalIsGood ? signal.text : undefined} className="text-accent flex items-center gap-1 text-[11px]">
                {reached ? <Tick className="size-3" /> : <Good className="size-3" aria-hidden />}
                {good}
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden">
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
            {placed && reached === false && !reason && <Badge>{REASON_TEXT.targetNotReached}</Badge>}
            {lock && (
              <Badge tone="warn">
                <Lock className="size-3" aria-hidden />
                {lock}
              </Badge>
            )}
            {signal?.mood === 'bad' && (
              <Badge tone="warn" title={signal.text}>
                <Bad className="size-3" aria-hidden />
                {signal.title}
              </Badge>
            )}
            {isSpecial && (
              <Badge tone="warn">
                <ReceiptText className="size-3" aria-hidden /> Dein Exemplar ist wohl mehr wert
              </Badge>
            )}
            {creditCents > 0 && <Badge tone="warn">{formatMoney(creditCents)} bleiben als Guthaben</Badge>}
            {units > 1 && offers.length === 1 && (
              <span className="money text-soft text-[11px]">
                {Number.isInteger(each) ? 'je' : 'je etwa'} {formatMoney(each)}
              </span>
            )}
            {warnings
              .filter((warning) => !hints.includes(warning))
              .map((warning) => (
                <Badge key={warning} tone={warningTone(warning)}>
                  {WARNING_TEXT[warning]}
                </Badge>
              ))}
          </div>
        </div>
        <div id={settingsId} className="relative z-10 col-span-2">
          <Reveal show={open}>
            <div className="border-line mt-3 border-t pt-2">
              <Setting label="Menge">
                <QuantityInput value={entry.quantity} itemName={name} onCommit={(quantity) => change({ quantity })} />
              </Setting>
              <Setting label={target.label} hint="Pro Stück, nach Gebühren">
                <div className="w-32 shrink-0">
                  <MoneyInput
                    label={`${target.label} pro Stück nach Gebühren, ${name}`}
                    cents={entry.targetCents}
                    onCommit={(targetCents) => change({ targetCents })}
                    className="h-7! touch:h-11!"
                  />
                </div>
              </Setting>
              <Setting label="Alarm" hint={entry.targetCents === null ? 'Braucht erst ein Ziel' : 'Meldet sich, wenn das Ziel erreicht ist'}>
                <Toggle
                  label={`Alarm, ${name}`}
                  checked={alerting}
                  disabled={entry.targetCents === null}
                  onChange={(alertEnabled) => change({ alertEnabled })}
                />
              </Setting>
              <Setting label="Im Plan mitrechnen">
                <Toggle label={`Im Plan mitrechnen, ${name}`} checked={entry.inPlan} onChange={(inPlan) => change({ inPlan })} />
              </Setting>
              {range && range.sites > 1 && (
                <Setting label="Spanne" hint={`Über ${range.sites} Seiten, pro Stück nach Gebühren`}>
                  <span className="money text-right">
                    <PriceRange lowCents={range.lowCents} highCents={range.highCents} />
                  </span>
                </Setting>
              )}
              {tip && (
                <p className="text-soft money flex items-start gap-2 py-2 text-xs leading-4">
                  <Lightbulb className="text-accent size-3.5 shrink-0" aria-hidden /> {tip}
                </p>
              )}
              <div className="mt-1 flex items-center justify-between gap-3">
                <span className="text-dim text-[11px]">{hints.map((warning) => WARNING_TEXT[warning]).join(' · ')}</span>
                <Button variant="ghost" className="shrink-0" aria-label={`Entfernen, ${name}`} onClick={() => onRemove(entry)}>
                  <Trash2 className="size-3.5" aria-hidden /> Entfernen
                </Button>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </ListRow>
  )
}
