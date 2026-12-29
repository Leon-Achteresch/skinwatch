import { SearchX, Store, TriangleAlert } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import type { MarketStatus } from '@/bindings/MarketStatus'
import { Button } from '@/components/ui/Button'
import { Segmented, TextInput } from '@/components/ui/Controls'
import { Card, EmptyState, MarketMark, Skeleton, SMALL_MARK } from '@/components/ui/Display'
import { Ring } from '@/components/ui/Effects'
import { Swap } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatAgo } from '@/lib/format'
import { belongsToOwner, useAppState, useCommand } from '@/lib/queries'
import { AccountsButton } from './Accounts'
import { type GroupId, GROUPS, HEALTH } from './labels'
import { MarketPanel } from './MarketPanel'
import { MARKET_GRID, MarketRow } from './MarketRow'

const LONG_LIST = 10
const POP = { type: 'spring', visualDuration: 0.3, bounce: 0.5 } as const

const groupOf = (market: MarketStatus): GroupId => (market.enabled ? HEALTH[market.health].group : 'off')

export function MarketsView() {
  const state = useAppState()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<GroupId | 'all'>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  if (state.isPending) return <LoadingMarkets />
  if (!state.data) {
    return (
      <EmptyState icon={<TriangleAlert />} title="Marktplätze nicht geladen" text={errorMessage(state.error)}>
        <Button variant="primary" busy={state.isFetching} onClick={() => void state.refetch()}>
          Erneut versuchen
        </Button>
      </EmptyState>
    )
  }

  const markets = state.data.markets.toSorted((a, b) => a.info.name.localeCompare(b.info.name, 'de'))
  if (!markets.length) {
    return (
      <EmptyState icon={<Store />} title="Keine Marktplätze" text="Die Liste der Seiten ist leer.">
        <Button variant="primary" busy={state.isFetching} onClick={() => void state.refetch()}>
          Neu laden
        </Button>
      </EmptyState>
    )
  }

  const isOwner = belongsToOwner(state.data)
  const groups = GROUPS.map((group) => ({ ...group, markets: markets.filter((market) => groupOf(market) === group.id) }))
  const filled = groups.filter((group) => group.markets.length > 0)
  const activeFilter = filled.some((group) => group.id === filter) ? filter : 'all'
  const needle = search.trim().toLowerCase()
  const visible = filled
    .filter((group) => activeFilter === 'all' || group.id === activeFilter)
    .map((group) => ({ ...group, markets: group.markets.filter((market) => market.info.name.toLowerCase().includes(needle)) }))
    .filter((group) => group.markets.length > 0)
  const order = visible.flatMap((group) => [group.id, ...group.markets.map((market) => market.info.id)]).join()
  const resetFilter = () => {
    setSearch('')
    setFilter('all')
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-3 p-5 max-md:p-4">
      <Summary
        markets={markets}
        isOwner={isOwner}
        refreshing={state.data.refreshing}
        lastRefreshAt={state.data.lastRefreshAt}
        onOpen={setSelectedId}
      />
      {markets.length > LONG_LIST && (
        <div className="flex items-center gap-3 max-desk:flex-col max-desk:items-stretch">
          <TextInput
            type="search"
            aria-label="Seite suchen"
            placeholder="Seite suchen"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="max-w-64 min-w-0 max-md:max-w-none"
          />
          <div className="max-desk:scroll-row flex max-desk:-mx-5 max-desk:px-5 max-md:-mx-4 max-md:px-4 [&>*]:shrink-0">
            <Segmented
              label="Nach Status filtern"
              value={activeFilter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'Alle' },
                ...filled.map((group) => ({
                  value: group.id,
                  label: (
                    <>
                      {group.short} <span className="money text-dim">{group.markets.length}</span>
                    </>
                  ),
                })),
              ]}
            />
          </div>
        </div>
      )}
      <Card>
        {visible.length === 0 ? (
          <EmptyState icon={<SearchX />} title="Keine Seite gefunden" text="Der Filter passt auf keine Seite.">
            <Button onClick={resetFilter}>Filter zurücksetzen</Button>
          </EmptyState>
        ) : (
          <>
            <div
              aria-hidden
              className={cx(MARKET_GRID, 'label-mono border-line bg-surface sticky top-0 z-20 rounded-t-2xl border-b py-2 max-desk:hidden')}
            >
              <span>Seite</span>
              <span>Status</span>
              <span>Verkauf</span>
              <span>Auszahlung</span>
              <span>Gebühr</span>
              <span className="text-right">An</span>
            </div>
            {visible.flatMap((group) => [
              <motion.div
                key={`group-${group.id}`}
                layout="position"
                layoutDependency={order}
                className="border-line flex items-baseline gap-2 border-b px-4 pt-4 pb-2"
              >
                <h2 className="font-semibold max-desk:shrink-0">{group.label}</h2>
                <span className="money text-dim">{group.markets.length}</span>
                <span className="text-dim min-w-0 truncate text-[11px]">{group.hint}</span>
              </motion.div>,
              ...group.markets.map((market) => (
                <MarketRow key={market.info.id} market={market} order={order} onOpen={() => setSelectedId(market.info.id)} />
              )),
            ])}
          </>
        )}
      </Card>
      <MarketPanel
        market={markets.find((market) => market.info.id === selectedId) ?? null}
        isOwner={isOwner}
        refreshing={state.data.refreshing}
        onClose={() => setSelectedId(null)}
      />
    </div>
  )
}

function Summary({ markets, isOwner, refreshing, lastRefreshAt, onOpen }: {
  markets: MarketStatus[]
  isOwner: boolean
  refreshing: boolean
  lastRefreshAt: number | null
  onOpen: (id: string) => void
}) {
  const refresh = useCommand('refresh_prices')
  const toast = useToast()
  const active = markets.filter((market) => market.enabled && market.health !== 'linkOnly')
  const live = active.filter((market) => market.health === 'ok').length
  const loading = active.filter((market) => market.health === 'loading').length
  const withoutKey = active.filter((market) => market.health === 'missingKey')
  const nextKey = withoutKey[0]
  const problems = active.filter((market) => groupOf(market) === 'problem').length
  const ordered = GROUPS.flatMap((group) => active.filter((market) => groupOf(market) === group.id))
  const notes = [
    loading > 0 && `${loading} ${loading === 1 ? 'lädt' : 'laden'} gerade`,
    withoutKey.length > 0 && `${withoutKey.length} ohne Schlüssel`,
    problems > 0 && `${problems} mit Problem`,
    lastRefreshAt === null ? 'Noch keine Preise' : `Preise ${formatAgo(lastRefreshAt)}`,
  ].filter(Boolean)

  return (
    <Card className="flex items-center gap-6 p-5 max-md:flex-col max-md:items-stretch max-md:gap-4 max-md:p-4">
      <div className="flex min-w-0 flex-1 items-center gap-5 max-md:gap-4">
        <Ring value={active.length ? live / active.length : 0} className="size-20 max-md:size-16">
          <span aria-hidden className="money text-2xl font-semibold tracking-tight max-md:text-xl">
            <Swap value={String(live)}>{live}</Swap>
          </span>
        </Ring>
        <div className="min-w-0 flex-1">
          <p className="money text-lg leading-6 font-semibold tracking-tight">
            {live} von {active.length} Seiten live
          </p>
          <p className="text-dim money text-xs">{notes.join(' · ')}</p>
          <div aria-hidden className="mt-3 flex flex-wrap gap-1.5 max-md:hidden">
            <Logos markets={ordered} onOpen={onOpen} />
          </div>
        </div>
      </div>
      <div aria-hidden className="flex flex-wrap gap-1.5 md:hidden">
        <Logos markets={ordered} onOpen={onOpen} />
      </div>
      <AccountsButton primary />
      {isOwner && problems > 0 ? (
        <Button
          variant="primary"
          busy={refreshing || refresh.isPending}
          onClick={() =>
            refresh.mutate(undefined, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) })
          }
        >
          Preise neu laden
        </Button>
      ) : (
        nextKey && (
          <Button variant="primary" onClick={() => onOpen(nextKey.info.id)}>
            <MarketMark id={nextKey.info.id} name={nextKey.info.name} className={SMALL_MARK} />
            Schlüssel für {nextKey.info.name}
          </Button>
        )
      )}
    </Card>
  )
}

const Logos = ({ markets, onOpen }: { markets: MarketStatus[]; onOpen: (id: string) => void }) =>
  markets.map(({ info, health }, index) => (
    <motion.button
      key={info.id}
      type="button"
      tabIndex={-1}
      title={`${info.name}: ${HEALTH[health].label}`}
      onClick={() => onOpen(info.id)}
      initial={{ opacity: 0, scale: 0.3, rotate: -30 }}
      animate={{ opacity: health === 'ok' ? 1 : 0.35, scale: 1, rotate: 0, transition: { ...POP, delay: index * 0.012 } }}
      whileHover={{ opacity: 1, scale: 1.3, rotate: -8, y: -3, transition: POP }}
      whileTap={{ scale: 0.9 }}
      className={cx('flex hover:z-10 hover:grayscale-0', health !== 'ok' && 'grayscale')}
    >
      <MarketMark id={info.id} name={info.name} className="size-7 rounded-lg!" />
    </motion.button>
  ))

function LoadingMarkets() {
  return (
    <div role="status" aria-label="Marktplätze werden geladen" className="mx-auto flex max-w-6xl flex-col gap-3 p-5 max-md:p-4">
      <Skeleton className="h-[122px] rounded-2xl" />
      <Skeleton className="h-8 w-2/3" />
      <Card className="divide-line divide-y">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="flex h-14 items-center gap-3 px-4">
            <Skeleton className="size-7" />
            <Skeleton className="h-4 w-40" />
            <Skeleton className="ml-auto h-4 w-64" />
          </div>
        ))}
      </Card>
    </div>
  )
}
