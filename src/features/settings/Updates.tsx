import { Download } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage, type UpdateStatus } from '@/lib/api'
import { useCommand, useUpdate } from '@/lib/queries'
import { version } from '../../../package.json'
import { Row } from './Row'

function hint({ checking, failed, ready }: UpdateStatus): string {
  if (ready) return `Version ${ready} ist bereit`
  if (checking) return 'Sucht nach Updates'
  if (failed) return 'Hat gerade nicht geklappt'
  return `Version ${version}, Updates kommen von selbst`
}

export function RestartButton({ className }: { className?: string }) {
  const { data } = useUpdate()
  const restart = useCommand('update_restart')
  const toast = useToast()
  if (!data?.ready) return null
  return (
    <Button
      variant="primary"
      className={className}
      title={`Version ${data.ready} ist bereit`}
      busy={restart.isPending}
      onClick={() => restart.mutate(undefined, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) })}
    >
      Neu starten
    </Button>
  )
}

export function Updates() {
  const { data } = useUpdate()
  const check = useCommand('update_check')
  if (!data) return null
  const busy = check.isPending || data.checking
  return (
    <Row icon={Download} label="Updates" hint={hint({ ...data, checking: busy })}>
      {data.ready ? (
        <RestartButton />
      ) : (
        <Button busy={busy} onClick={() => check.mutate(undefined)}>
          Jetzt suchen
        </Button>
      )}
    </Row>
  )
}
