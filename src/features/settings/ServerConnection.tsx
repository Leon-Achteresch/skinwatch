import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { StatusDot } from '@/components/ui/Display'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { ConnectDialog } from '@/features/pairing/ConnectDialog'
import { errorMessage } from '@/lib/api'
import { formatSince } from '@/lib/format'
import { setConnection, usePlatform } from '@/lib/platform'
import { useCommand } from '@/lib/queries'

export function ServerConnection() {
  const { local } = usePlatform()
  return local ? <ServerOffer /> : <ConnectedServer />
}

function ServerOffer() {
  const [connecting, setConnecting] = useState(false)
  return (
    <div className="flex items-center justify-between gap-6 p-4">
      <p className="text-soft max-w-sm">Mit einem Server laufen Preise und Alarme weiter, auch wenn dieser Computer aus ist.</p>
      <Button onClick={() => setConnecting(true)}>Mit Server verbinden</Button>
      <ConnectDialog link={connecting ? '' : null} onClose={() => setConnecting(false)} />
    </div>
  )
}

function ConnectedServer() {
  const { serverName, online, offlineSince, desktop } = usePlatform()
  const [confirming, setConfirming] = useState(false)
  const client = useQueryClient()
  const close = useCommand('connection_close')
  const toast = useToast()
  const restarting = close.isSuccess && desktop
  const disconnect = () =>
    close.mutate(undefined, {
      onSuccess: (status) => {
        if (desktop) return
        client.clear()
        setConnection(status)
      },
      onError: (error) => toast({ tone: 'error', text: `Nicht getrennt: ${errorMessage(error)}` }),
    })
  return (
    <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium" title={serverName}>
          {serverName}
        </p>
        <p role="status" className="text-dim flex items-center gap-1.5 text-xs">
          <StatusDot tone={online ? 'good' : 'bad'} />
          {online ? 'Verbunden' : `Nicht erreichbar ${offlineSince ? formatSince(offlineSince) : ''}`}
        </p>
      </div>
      <Button onClick={() => setConfirming(true)}>Verbindung trennen</Button>
      <Dialog open={confirming} onClose={() => setConfirming(false)} label="Verbindung trennen" className="w-[400px]">
        <DialogHeader title="Verbindung trennen?" onClose={() => setConfirming(false)} />
        <div className="space-y-5 p-4">
          <p className="text-soft">
            {desktop
              ? 'Skinwatch startet neu und zeigt wieder die Listen von diesem Computer. '
              : 'Zum Verbinden brauchst du danach einen neuen Link. '}
            Auf dem Server bleibt alles, wie es ist.
          </p>
          <div className="flex justify-end gap-2 max-md:flex-col-reverse">
            <Button disabled={close.isPending || restarting} onClick={() => setConfirming(false)}>
              Abbrechen
            </Button>
            <Button variant="danger" busy={close.isPending || restarting} onClick={disconnect}>
              {restarting ? 'Skinwatch startet neu' : desktop ? 'Trennen und neu starten' : 'Trennen'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
