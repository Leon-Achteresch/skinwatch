import { CircleAlert } from 'lucide-react'
import { useRef } from 'react'
import type { ViewProps } from '@/App'
import type { AppState } from '@/bindings/AppState'
import type { PlanOptions } from '@/bindings/PlanOptions'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button } from '@/components/ui/Button'
import { Card, EmptyState, Skeleton } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorCode, errorMessage } from '@/lib/api'
import { useInsights, useSwaps } from '@/lib/insights'
import { useAppState, useCommand, usePlan } from '@/lib/queries'
import { Scales } from './Balance'
import { EntryColumn } from './EntryColumn'
import { PlanOptionsBar } from './PlanOptionsBar'
import { ResultCard, ResultSkeleton } from './ResultCard'
import { StepList } from './StepList'
import { SwapOffers } from './SwapOffers'
import { type EntryChange, useWatchEntries } from './useWatchEntries'

const PAGE = 'mx-auto max-w-[1200px] space-y-3 p-5 max-md:p-4'

function PlanSkeleton() {
  return (
    <div className={PAGE}>
      <ResultSkeleton />
      <Skeleton className="h-8 w-2/3 rounded-full" />
      <div className="grid gap-3 desk:grid-cols-2">
        <Skeleton className="h-80 rounded-2xl" />
        <Skeleton className="h-80 rounded-2xl" />
      </div>
    </div>
  )
}

function ErrorState({ title, error, onRetry }: { title: string; error: unknown; onRetry: () => void }) {
  return (
    <EmptyState icon={<CircleAlert />} title={title} text={errorMessage(error)}>
      <Button variant="primary" onClick={onRetry}>
        Nochmal versuchen
      </Button>
    </EmptyState>
  )
}

function PlanContent({
  state,
  entries,
  onUpdate,
  onRemove,
  openItem,
  openSearch,
  goTo,
}: ViewProps & {
  state: AppState
  entries: WatchEntry[]
  onUpdate: (change: EntryChange) => void
  onRemove: (entry: WatchEntry) => void
}) {
  const toast = useToast()
  const save = useCommand('update_settings')
  const settings = save.isPending ? save.variables.settings : state.settings
  const options = settings.planOptions
  const plan = usePlan(options)
  const insights = useInsights(entries.map(({ item }) => item.name)).data ?? []
  const swaps = useSwaps().data ?? []
  const stepsHeading = useRef<HTMLHeadingElement>(null)

  const setOptions = (planOptions: PlanOptions) =>
    save.mutate(
      { settings: { ...settings, planOptions } },
      {
        onError: (error) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` }),
      },
    )
  const showSteps = () => {
    stepsHeading.current?.focus({ preventScroll: true })
    stepsHeading.current?.scrollIntoView({ behavior: 'smooth' })
  }
  const column = {
    plan: plan.data,
    planPending: plan.isFetching,
    options,
    insights,
    onUpdate,
    onRemove,
    openItem,
    openSearch,
    openInventory: () => goTo('inventory'),
  }

  return (
    <div className={PAGE}>
      <Rise>
        {plan.data ? (
          <ResultCard
            plan={plan.data}
            busy={plan.isFetching}
            failed={plan.isError && errorCode(plan.error) !== 'offline'}
            onRetry={() => void plan.refetch()}
            onShowSteps={showSteps}
          />
        ) : plan.isError ? (
          <Card>
            <ErrorState title="Plan ließ sich nicht berechnen" error={plan.error} onRetry={() => void plan.refetch()} />
          </Card>
        ) : (
          <ResultSkeleton />
        )}
      </Rise>
      <Rise index={2} className="relative z-20">
        <PlanOptionsBar options={options} onChange={setOptions} />
      </Rise>
      <div className="grid gap-3 desk:grid-cols-2">
        <Rise index={4} className="grid min-w-0">
          <EntryColumn side="sell" entries={entries.filter((entry) => entry.side === 'sell')} {...column} />
        </Rise>
        <Rise index={6} className="grid min-w-0">
          <EntryColumn side="buy" entries={entries.filter((entry) => entry.side === 'buy')} {...column} />
        </Rise>
      </div>
      {swaps.length > 0 && (
        <Rise index={7}>
          <SwapOffers swaps={swaps} />
        </Rise>
      )}
      {!!plan.data?.steps.length && (
        <Rise index={8}>
          <StepList plan={plan.data} insights={insights} headingRef={stepsHeading} />
        </Rise>
      )}
    </div>
  )
}

export function PlanView(props: ViewProps) {
  const state = useAppState()
  const { query, entries, update, remove } = useWatchEntries()

  if (state.data && entries) {
    if (entries.length) {
      return <PlanContent state={state.data} entries={entries} onUpdate={update} onRemove={remove} {...props} />
    }
    return (
      <div className="flex h-full items-center justify-center">
        <EmptyState
          picture={<Scales />}
          title="Was willst du tauschen?"
          text="Füge Skins zum Verkaufen und Kaufen hinzu. Dann siehst du, was du am Ende zahlst."
        >
          <Button variant="primary" onClick={props.openSearch}>
            Skin suchen
          </Button>
        </EmptyState>
      </div>
    )
  }
  const error = state.error ?? query.error
  if (!error) return <PlanSkeleton />
  return (
    <ErrorState
      title="Plan ließ sich nicht laden"
      error={error}
      onRetry={() => {
        void state.refetch()
        void query.refetch()
      }}
    />
  )
}
