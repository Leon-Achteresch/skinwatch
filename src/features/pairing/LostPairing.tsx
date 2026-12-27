import { Unplug } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { usePlatform } from '@/lib/platform'
import { useCommand } from '@/lib/queries'
import { PairingPage } from './PairingPage'

export function LostPairing({ onConnect }: { onConnect: () => void }) {
  const { serverName } = usePlatform()
  const close = useCommand('connection_close')
  const toast = useToast()
  const restarting = close.isPending || close.isSuccess
  return (
    <PairingPage
      icon={<Unplug />}
      title="Dieses Gerät ist getrennt"
      text={`Der Server ${serverName} kennt dieses Gerät nicht mehr. Deine Listen sind dort noch da.`}
    >
      <div className="space-y-3">
        <Button variant="primary" className="h-10 w-full" disabled={restarting} onClick={onConnect}>
          Neu verbinden
        </Button>
        <Button
          className="h-10 w-full"
          busy={restarting}
          onClick={() =>
            close.mutate(undefined, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) })
          }
        >
          {restarting ? 'Skinwatch startet neu' : 'Ohne Server weiter'}
        </Button>
      </div>
    </PairingPage>
  )
}
