import { Bell, LockKeyhole, Plus, Search, Tag, TriangleAlert } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { type ReactNode, useMemo, useState } from 'react'
import type { AlertTab, ViewProps } from '@/App'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Card, EmptyState, Skeleton } from '@/components/ui/Display'
import { Rise, Swap } from '@/components/ui/Motion'
import { InfoPopup } from '@/components/ui/Popup'
import { errorMessage } from '@/lib/api'
import { useBargains } from '@/lib/insights'
import { useAlerts, useEntries, useNotices, useStoredInventory } from '@/lib/queries'
import { AlertHistory } from './AlertHistory'
import { BargainList } from './BargainList'
import { GoalRow } from './GoalRow'
import { LockCalendar } from './LockCalendar'
import { lockDays } from './locks'
import { happeningsOf, hasGoal } from './logic'

const TabLabel = ({ icon, text, count }: { icon: ReactNode; text: string; count: number }) => (
  <span className="flex items-center gap-1.5 [&_svg]:size-3.5 max-[379px]:[&_svg]:hidden">
    {icon}
    {text}
    {count > 0 && (
      <Swap value={String(count)}>
        <span className="money text-dim">{count}</span>
      </Swap>
    )}
  </span>
)

export function AlertsView(props: ViewProps) {
  const [tab, setTab] = useState<AlertTab>(props.tab ?? 'goals')
  const goals = useEntries().data?.filter(hasGoal).length ?? 0
  const bargains = useBargains().data?.filter(({ checkFirst }) => !checkFirst).length ?? 0
  const locks = lockDays(useStoredInventory().data?.items ?? []).reduce((sum, { pieces }) => sum + pieces, 0)
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5 p-5 max-md:p-4">
      <div className="border-line inline-flex max-w-full self-start rounded-full border">
        <Segmented
          label="Was willst du sehen?"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'goals', label: <TabLabel icon={<Bell />} text="Ziele" count={goals} /> },
            { value: 'bargains', label: <TabLabel icon={<Tag />} text="Schnäppchen" count={bargains} /> },
            { value: 'locks', label: <TabLabel icon={<LockKeyhole />} text="Sperren" count={locks} /> },
          ]}
        />
      </div>
      <Rise key={tab}>
        {tab === 'goals' ? <Goals {...props} /> : tab === 'bargains' ? <BargainList openItem={props.openItem} /> : <LockCalendar {...props} />}
      </Rise>
    </div>
  )
}

function Goals({ openItem, openSearch, goTo }: ViewProps) {
  const entries = useEntries()
  const alerts = useAlerts()
  const notices = useNotices()
  const goals = entries.data?.filter(hasGoal)
  const happenings = useMemo(() => happeningsOf(alerts.data ?? [], notices.data ?? []), [alerts.data, notices.data])
  const nothingYet = goals?.length === 0 && alerts.isSuccess && happenings.length === 0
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
    <div className="flex flex-col gap-8 max-md:gap-6">
      <Rise role="region" aria-labelledby="goals-title">
        <div className="relative z-20 mb-3 flex items-center gap-2">
          <h2 id="goals-title" className="text-sm font-semibold">
            Aktive Ziele
          </h2>
          <InfoPopup label="Wann kommt ein Alarm?">Wenn der beste Betrag nach Gebühren dein Ziel erreicht. Pro Treffer genau einer.</InfoPopup>
          <span className="flex-1" />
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
          <AlertHistory happenings={happenings} openItem={openItem} goTo={goTo} />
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
