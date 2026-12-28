import { BellRing, CloudOff, SlidersHorizontal } from 'lucide-react'
import { useMemo } from 'react'
import { flushSync } from 'react-dom'
import type { ViewProps } from '@/App'
import { Button, IconButton } from '@/components/ui/Button'
import { EmptyState, Skeleton } from '@/components/ui/Display'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { useAlerts, useNotices } from '@/lib/queries'
import { AlertHistory } from './AlertHistory'
import { happeningsOf } from './logic'

interface PanelProps extends Pick<ViewProps, 'openItem' | 'goTo' | 'openSearch'> {
  onClose: () => void
}

export function NotificationsPanel({ open, ...props }: PanelProps & { open: boolean }) {
  return (
    <Dialog open={open} onClose={props.onClose} label="Mitteilungen" side="right" className="flex flex-col">
      <Panel {...props} />
    </Dialog>
  )
}

function Panel({ onClose, openItem, goTo, openSearch }: PanelProps) {
  const alerts = useAlerts()
  const notices = useNotices()
  const happenings = useMemo(() => happeningsOf(alerts.data ?? [], notices.data ?? []), [alerts.data, notices.data])
  const leaveTo = <Args extends unknown[]>(run: (...args: Args) => void) => (...args: Args) => {
    flushSync(onClose)
    run(...args)
  }
  return (
    <>
      <DialogHeader title="Mitteilungen" onClose={onClose}>
        <IconButton label="Mitteilungen einstellen" onClick={() => leaveTo(goTo)('settings', 'notifications')}>
          <SlidersHorizontal />
        </IconButton>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {happenings.length ? (
          <AlertHistory happenings={happenings} openItem={leaveTo(openItem)} goTo={leaveTo(goTo)} />
        ) : alerts.isPending ? (
          <div role="status" aria-label="Mitteilungen werden geladen" className="space-y-2">
            <Skeleton className="h-16 rounded-2xl!" />
            <Skeleton className="h-16 rounded-2xl!" />
          </div>
        ) : alerts.isError ? (
          <EmptyState icon={<CloudOff />} title="Mitteilungen nicht geladen" text={errorMessage(alerts.error)}>
            <Button variant="primary" busy={alerts.isFetching} onClick={() => void alerts.refetch()}>
              Erneut versuchen
            </Button>
          </EmptyState>
        ) : (
          <EmptyState icon={<BellRing />} title="Noch nichts passiert" text="Hier stehen erreichte Ziele, freie Skins und Schnäppchen.">
            <Button variant="primary" onClick={leaveTo(openSearch)}>
              Wunschpreis setzen
            </Button>
          </EmptyState>
        )}
      </div>
      <footer className="border-line flex shrink-0 gap-2 border-t p-3 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button className="flex-1" onClick={() => leaveTo(goTo)('alerts', 'goals')}>
          Deine Ziele
        </Button>
        <Button className="flex-1" onClick={() => leaveTo(goTo)('alerts', 'bargains')}>
          Schnäppchen
        </Button>
      </footer>
    </>
  )
}
