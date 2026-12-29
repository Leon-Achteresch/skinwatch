import { LockOpen } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Overlay'
import { errorCode, errorMessage } from '@/lib/api'
import { useCommand } from '@/lib/queries'

export function OwnInventoryButton({ variant = 'primary', className, onDone }: { variant?: 'primary' | 'secondary'; className?: string; onDone?: () => void }) {
  const load = useCommand('load_own_inventory')
  const toast = useToast()
  const start = () =>
    void load.mutateAsync(undefined).then(
      () => (onDone ? onDone() : toast({ tone: 'info', text: 'Gesperrte Skins sind jetzt dabei' })),
      (error) => {
        if (errorCode(error) !== 'login_cancelled') toast({ tone: 'error', text: errorMessage(error) })
      },
    )
  return (
    <Button variant={variant} className={className} busy={load.isPending} onClick={start}>
      <LockOpen className="size-3.5" aria-hidden />
      {load.isPending ? 'Warte auf Steam' : 'Gesperrte Skins holen'}
    </Button>
  )
}
