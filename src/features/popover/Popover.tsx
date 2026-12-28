import { ArrowUpRight, Check, CircleAlert, RefreshCw } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { AppState } from '@/bindings/AppState'
import type { Plan } from '@/bindings/Plan'
import type { PlanOptions } from '@/bindings/PlanOptions'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button, IconButton } from '@/components/ui/Button'
import { ItemImage, ItemName, MarketMark, Skeleton, StatusDot } from '@/components/ui/Display'
import { AnimatedMoney, ListRow, Reveal, Spin } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { NoticePicture } from '@/features/alerts/AlertHistory'
import { type Happening, happeningsOf } from '@/features/alerts/logic'
import { planWarnings, REASON_TEXT, useEntryStatus, warningsOf } from '@/features/plan/model'
import { OfferMarkets } from '@/features/plan/OfferMarkets'
import { NetAmount } from '@/features/plan/ResultCard'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatAgo, formatMoney, formatSince, splitName } from '@/lib/format'
import { isSerious, WARNING_TEXT } from '@/lib/labels'
import { usePlatform } from '@/lib/platform'
import { useAlerts, useAppState, useCommand, useEntries, useLiveUpdates, useMarketIds, useNotices, usePlan } from '@/lib/queries'
import { useRefreshPrices } from '@/lib/refresh'

const SIDES = [
  { side: 'sell', title: 'Verkaufen' },
  { side: 'buy', title: 'Kaufen' },
] as const
const SHOWN_ALERTS = 2

function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const update = () => setNow(Date.now())
    const timer = setInterval(update, 30_000)
    window.addEventListener('focus', update)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', update)
    }
  }, [])
  return now
}

function OfferRow({
  entry,
  plan,
  planPending,
  options,
}: {
  entry: WatchEntry
  plan: Plan | undefined
  planPending: boolean
  options: PlanOptions
}) {
  const { loading, muted, reason, offers, cents, reached } = useEntryStatus(entry, plan, options)
  const notes = [
    ...(entry.inPlan ? (reason ? [REASON_TEXT[reason]] : []) : ['Nicht im Plan']),
    ...warningsOf(offers)
      .filter(isSerious)
      .map((warning) => WARNING_TEXT[warning]),
  ]
  return (
    <ListRow className="px-3.5">
      <div className="flex items-center gap-2.5 py-1">
        <ItemImage src={entry.item.imageUrl} glow={entry.item.rarityColor} className="h-9 w-12" />
        <div className="min-w-0 flex-1">
          <ItemName item={entry.item} />
        </div>
        {offers[0] ? (
          <span className="flex shrink-0 flex-col items-end">
            <span className={cx('money flex items-center gap-1 font-medium', muted && 'text-dim')}>
              {reached && <Check role="img" aria-label="Ziel erreicht" className="text-accent size-3.5" />}
              <AnimatedMoney cents={cents} />
            </span>
            <OfferMarkets offers={offers} quantity={entry.quantity} />
          </span>
        ) : planPending || loading ? (
          <Skeleton className="h-8 w-16" />
        ) : (
          <span className="text-dim">unbekannt</span>
        )}
      </div>
      {notes.length > 0 && (
        <p className={cx('truncate pb-1 text-[11px] leading-4', entry.inPlan ? 'text-warn' : 'text-dim')}>{notes.join(' · ')}</p>
      )}
    </ListRow>
  )
}

const ROW = 'hover:bg-raised flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left'

function UnseenRow({ happening, now }: { happening: Happening; now: number }) {
  const open = useCommand('open_url')
  const showMain = useCommand('show_main_window')
  const marketIds = useMarketIds()
  const time = <span className="text-dim shrink-0 text-[11px]">{formatAgo(happening.at, now)}</span>
  if ('notice' in happening) {
    const { notice } = happening
    return (
      <motion.button type="button" whileTap={{ scale: 0.98 }} onClick={() => showMain.mutate(undefined)} title={notice.text} className={ROW}>
        <NoticePicture notice={notice} className="h-7 w-9" />
        <span className="min-w-0 flex-1 truncate">
          {notice.item && <span className="font-medium">{splitName(notice.item.name).title} </span>}
          <span className={notice.item ? 'text-soft' : 'font-medium'}>{notice.title}</span>
        </span>
        {time}
      </motion.button>
    )
  }
  const { alert } = happening
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.98 }}
      onClick={() => open.mutate({ url: alert.url })}
      aria-label={`${alert.item.name} für ${formatMoney(alert.totalCents)} bei ${alert.marketName} öffnen`}
      className={ROW}
    >
      <ItemImage src={alert.item.imageUrl} glow={alert.item.rarityColor} className="h-7 w-9" />
      <span className="min-w-0 flex-1 truncate font-medium">{splitName(alert.item.name).title}</span>
      <MarketMark id={marketIds.get(alert.marketName) ?? ''} name={alert.marketName} className="size-4" />
      {time}
      <span className="money shrink-0 font-medium">{formatMoney(alert.totalCents)}</span>
      <ArrowUpRight className="text-dim size-3.5 shrink-0" aria-hidden />
    </motion.button>
  )
}

function UnseenAlerts({ unseen, now }: { unseen: Happening[]; now: number }) {
  const markSeen = useCommand('mark_alerts_seen')
  return (
    <Reveal show={unseen.length > 0} className="shrink-0">
      <section aria-label="Neue Alarme" className="border-line border-b px-2 py-2">
        <div className="flex items-center justify-between px-1.5">
          <h2 className="label-mono">Neue Alarme {unseen.length}</h2>
          <button
            type="button"
            onClick={() => markSeen.mutate(undefined)}
            className="text-dim hover:text-ink rounded text-[11px] leading-4"
          >
            Gelesen
          </button>
        </div>
        <ul className="mt-1">
          {unseen.slice(0, SHOWN_ALERTS).map((happening) => (
            <li key={happening.key}>
              <UnseenRow happening={happening} now={now} />
            </li>
          ))}
        </ul>
        {unseen.length > SHOWN_ALERTS && <p className="text-dim px-1.5 text-[11px]">und {unseen.length - SHOWN_ALERTS} weitere</p>}
      </section>
    </Reveal>
  )
}

function PopoverContent({ state, entries, now }: { state: AppState; entries: WatchEntry[]; now: number }) {
  const options = state.settings.planOptions
  const plan = usePlan(options)
  const alerts = useAlerts().data
  const notices = useNotices().data
  const unseen = happeningsOf(alerts ?? [], notices ?? []).filter(({ seen }) => !seen)
  const { refresh, isPending } = useRefreshPrices()
  return (
    <>
      <header className="border-line flex shrink-0 items-start justify-between gap-2 border-b py-3 pr-2.5 pl-3.5">
        <div className="min-h-[60px] min-w-0">
          {plan.data?.steps.length ? (
            <NetAmount netCents={plan.data.netCents} className="text-[30px] leading-9" />
          ) : plan.isPending ? (
            <Skeleton className="h-14 w-44" />
          ) : (
            <>
              <p className="text-lg font-semibold tracking-tight">
                {plan.isError ? 'Plan nicht berechnet' : entries.length ? 'Noch kein Ergebnis' : 'Tauschplan'}
              </p>
              {plan.isError && <p className="text-soft truncate">{errorMessage(plan.error)}</p>}
            </>
          )}
          {plan.data &&
            planWarnings(plan.data).map((warning) => (
              <p key={warning} className="text-warn text-[11px] leading-4">
                {warning}
              </p>
            ))}
        </div>
        <IconButton
          label="Preise aktualisieren"
          disabled={state.refreshing || isPending}
          onClick={() => {
            if (plan.isError) void plan.refetch()
            refresh()
          }}
        >
          <Spin active={state.refreshing}>
            <RefreshCw />
          </Spin>
        </IconButton>
      </header>
      <UnseenAlerts unseen={unseen} now={now} />
      <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {entries.length ? (
          SIDES.map(({ side, title }) => {
            const own = entries.filter((entry) => entry.side === side)
            return (
              own.length > 0 && (
                <section key={side} aria-label={title}>
                  <h2 className="label-mono px-3.5 pt-1.5">{title}</h2>
                  <ul>
                    <AnimatePresence initial={false}>
                      {own.map((entry) => (
                        <OfferRow key={entry.id} entry={entry} plan={plan.data} planPending={plan.isFetching} options={options} />
                      ))}
                    </AnimatePresence>
                  </ul>
                </section>
              )
            )
          })
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <p className="font-semibold">Dein Tauschplan ist leer</p>
            <p className="text-soft mt-1">Öffne Skinwatch und füge deinen ersten Skin hinzu.</p>
          </div>
        )}
      </div>
    </>
  )
}

export function Popover() {
  useLiveUpdates()
  const now = useNow()
  const { offlineSince } = usePlatform()
  const toast = useToast()
  const state = useAppState()
  const entries = useEntries()
  const showMain = useCommand('show_main_window')
  const error = state.error ?? entries.error
  return (
    <div data-popover className="h-full p-1.5">
      <main className="border-line bg-surface flex h-full flex-col overflow-hidden rounded-2xl border">
        {state.data && entries.data ? (
          <PopoverContent state={state.data} entries={entries.data} now={now} />
        ) : error ? (
          <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
            <CircleAlert className="text-soft size-5" aria-hidden />
            <p>{errorMessage(error)}</p>
            <Button
              onClick={() => {
                void state.refetch()
                void entries.refetch()
              }}
            >
              Nochmal versuchen
            </Button>
          </div>
        ) : (
          <div role="status" aria-label="Lädt" className="flex-1 space-y-3 p-3.5">
            <Skeleton className="h-14 w-44" />
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
          </div>
        )}
        <footer className="border-line flex shrink-0 items-center justify-between gap-2 border-t py-2 pr-2 pl-3.5">
          <span className="text-dim flex min-w-0 items-center gap-1.5 text-[11px]">
            {offlineSince !== null && <StatusDot tone="bad" />}
            <span className="truncate">
              {offlineSince !== null
                ? `Offline ${formatSince(offlineSince, now)}`
                : state.data?.lastRefreshAt
                  ? `Preise ${formatAgo(state.data.lastRefreshAt, now)}`
                  : 'Noch keine Preise'}
            </span>
          </span>
          <Button
            variant="primary"
            onClick={() =>
              showMain.mutate(undefined, {
                onError: (failure) => toast({ tone: 'error', text: `Fenster ließ sich nicht öffnen: ${errorMessage(failure)}` }),
              })
            }
          >
            Skinwatch öffnen
          </Button>
        </footer>
      </main>
    </div>
  )
}

export function PopoverLogin() {
  const showMain = useCommand('show_main_window')
  return (
    <div data-popover className="h-full p-1.5">
      <main className="border-line bg-surface flex h-full flex-col items-center justify-center gap-3 rounded-2xl border px-8 text-center">
        <p className="font-semibold">Du bist nicht angemeldet</p>
        <Button variant="primary" onClick={() => showMain.mutate(undefined)}>
          Anmelden
        </Button>
      </main>
    </div>
  )
}
