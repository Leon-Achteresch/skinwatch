import { Bell, Plus, Search, TriangleAlert } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import type { ViewProps } from '@/App'
import { Button } from '@/components/ui/Button'
import { Card, EmptyState, Skeleton } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { errorMessage } from '@/lib/api'
import { useAlerts, useEntries } from '@/lib/queries'
import { AlertHistory } from './AlertHistory'
import { GoalRow } from './GoalRow'
import { hasGoal } from './logic'

export function AlertsView({ openItem, openSearch }: ViewProps) {
  const entries = useEntries()
  const alerts = useAlerts()
  const goals = entries.data?.filter(hasGoal)
  const nothingYet = goals?.length === 0 && alerts.data?.length === 0
  const noGoals = (
    <EmptyState
      icon={<Bell />}
      title="Noch kein Ziel"
      text="Such einen Skin und setz deinen Wunschpreis. Du bekommst einen Alarm, sobald er erreicht ist."
    >
      <Button variant="primary" onClick={openSearch}>
        <Search className="size-3.5" aria-hidden />
        Skin suchen
      </Button>
    </EmptyState>
  )

  if (nothingYet) return noGoals

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-8 p-5 max-md:gap-6 max-md:p-4">
      <Rise role="region" aria-labelledby="goals-title">
        <div className="mb-3 flex items-end gap-4">
          <div className="min-w-0 flex-1">
            <h2 id="goals-title" className="text-sm font-semibold">
              Aktive Ziele
            </h2>
            <p className="text-soft">
              Ein Alarm pro Treffer: wenn der beste Betrag nach Gebühren dein Ziel erreicht.
            </p>
          </div>
          {!!goals?.length && (
            <Button onClick={openSearch}>
              <Plus className="size-3.5" aria-hidden />
              Neues Ziel
            </Button>
          )}
        </div>
        <Card>
          {goals ? (
            goals.length ? (
              <ul className="divide-line divide-y">
                <AnimatePresence initial={false}>
                  {goals.map((entry) => (
                    <GoalRow key={entry.id} entry={entry} onOpen={() => openItem(entry.item.name)} />
                  ))}
                </AnimatePresence>
              </ul>
            ) : (
              noGoals
            )
          ) : entries.isPending ? (
            <LoadingRows label="Ziele werden geladen" count={4} />
          ) : (
            <LoadError
              title="Ziele nicht geladen"
              error={entries.error}
              busy={entries.isFetching}
              retry={() => void entries.refetch()}
            />
          )}
        </Card>
      </Rise>

      <Rise index={3} role="region" aria-labelledby="history-title">
        <h2 id="history-title" className="mb-3 text-sm font-semibold">
          Verlauf
        </h2>
        {alerts.data ? (
          <AlertHistory alerts={alerts.data} openItem={openItem} />
        ) : (
          <Card>
            {alerts.isPending ? (
              <LoadingRows label="Verlauf wird geladen" count={2} />
            ) : (
              <LoadError
                title="Verlauf nicht geladen"
                error={alerts.error}
                busy={alerts.isFetching}
                retry={() => void alerts.refetch()}
              />
            )}
          </Card>
        )}
      </Rise>
    </div>
  )
}

function LoadError({ title, error, busy, retry }: { title: string; error: unknown; busy: boolean; retry: () => void }) {
  return (
    <EmptyState icon={<TriangleAlert />} title={title} text={errorMessage(error)}>
      <Button variant="primary" busy={busy} onClick={retry}>
        Erneut versuchen
      </Button>
    </EmptyState>
  )
}

function LoadingRows({ label, count }: { label: string; count: number }) {
  return (
    <div role="status" aria-label={label} className="divide-line divide-y">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex h-16 items-center gap-3 px-4">
          <Skeleton className="size-11" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="ml-auto h-4 w-72" />
        </div>
      ))}
    </div>
  )
}
