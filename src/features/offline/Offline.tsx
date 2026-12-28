import { CloudOff } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState, StatusDot } from '@/components/ui/Display'
import { Reveal } from '@/components/ui/Motion'
import { formatSince } from '@/lib/format'
import { usePlatform } from '@/lib/platform'
import { useReconnect } from '@/lib/queries'

export function OfflineBar() {
  const { offlineSince } = usePlatform()
  return (
    <Reveal show={offlineSince !== null} className="shrink-0">
      {offlineSince !== null && <Offline key={offlineSince} since={offlineSince} />}
    </Reveal>
  )
}

function Offline({ since }: { since: number }) {
  const reconnect = useReconnect()
  return (
    <div role="status" className="border-line bg-surface flex shrink-0 items-center gap-3 border-b py-1.5 pr-2 pl-5 max-md:pl-4">
      <StatusDot tone="bad" />
      <p className="min-w-0 flex-1">
        <strong className="font-medium">Offline {formatSince(since)}.</strong>{' '}
        <span className="text-soft">{reconnect.isError ? 'Immer noch nicht erreichbar.' : 'Du siehst den letzten Stand.'}</span>
      </p>
      <Button busy={reconnect.isPending} onClick={() => reconnect.mutate()}>
        Erneut versuchen
      </Button>
    </div>
  )
}

export function OfflineState({ onChangeServer }: { onChangeServer: (() => void) | undefined }) {
  const { home, serverName } = usePlatform()
  const reconnect = useReconnect()
  return (
    <div role="alert" className="flex h-full items-center justify-center">
      <EmptyState
        icon={<CloudOff />}
        title={`Keine Verbindung zu ${serverName}`}
        text={`${home ? 'Ist er an und im selben WLAN?' : 'Prüf dein Internet.'} Sobald die Verbindung steht, lädt alles von selbst.`}
      >
        <Button variant="primary" busy={reconnect.isPending} onClick={() => reconnect.mutate()}>
          Erneut versuchen
        </Button>
        {onChangeServer && (
          <Button variant="ghost" onClick={onChangeServer}>
            Server ändern
          </Button>
        )}
      </EmptyState>
    </div>
  )
}
