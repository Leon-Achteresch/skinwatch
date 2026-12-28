import { RadioTower } from 'lucide-react'
import { Toggle } from '@/components/ui/Controls'
import { Skeleton } from '@/components/ui/Display'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage, type ServiceStatus } from '@/lib/api'
import { formatAgo } from '@/lib/format'
import { usePlatform } from '@/lib/platform'
import { useCommand, useService } from '@/lib/queries'
import { Row } from './Row'

function hint({ available, active, deliveredAt, markets }: ServiceStatus): string {
  if (!available) return 'Geht gerade nicht. Starte Skinwatch neu.'
  if (!active) return 'Pausiert. Dein Server lädt die Preise allein.'
  if (deliveredAt === null) return 'Noch nichts geliefert'
  return `Zuletzt ${formatAgo(deliveredAt)}, ${markets} ${markets === 1 ? 'Seite' : 'Seiten'} in 24 Stunden`
}

export function Service() {
  const { device } = usePlatform()
  const { data } = useService()
  const setActive = useCommand('service_set_active')
  const toast = useToast()
  if (!data) return <Skeleton className="m-4 h-9" />
  const status = setActive.isPending ? { ...data, ...setActive.variables } : data
  const label = `${device === 'mac' ? 'Dieser Mac' : 'Dieser Computer'} liefert Preise`
  return (
    <Row icon={RadioTower} label={label} hint={hint(status)}>
      <Toggle
        label={label}
        checked={status.active}
        disabled={!status.available || setActive.isPending}
        onChange={(active) =>
          setActive.mutate({ active }, { onError: (error) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` }) })
        }
      />
    </Row>
  )
}
