import { LockOpen } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { PopupAction } from '@/components/ui/Popup'
import { useToast } from '@/components/ui/Overlay'
import { errorCode, errorMessage } from '@/lib/api'
import { useCommand } from '@/lib/queries'

export function OwnInventoryButton({ variant = 'primary', look = 'button', className, onDone }: {
  variant?: 'primary' | 'secondary'
  look?: 'button' | 'short' | 'action'
  className?: string
  onDone?: () => void
}) {
  const load = useCommand('load_own_inventory')
  const toast = useToast()
  const start = () =>
    void load.mutateAsync(undefined).then(
      () => {
        onDone?.()
        if (!onDone || look === 'action') toast({ tone: 'info', text: 'Gesperrte Skins sind jetzt dabei' })
      },
      (error) => {
        if (errorCode(error) !== 'login_cancelled') toast({ tone: 'error', text: errorMessage(error) })
      },
    )
  const text = load.isPending ? 'Warte auf Steam' : 'Gesperrte Skins holen'
  if (look === 'action') {
    return (
      <PopupAction icon={<LockOpen aria-hidden />} disabled={load.isPending} onClick={start}>
        {text}
      </PopupAction>
    )
  }
  return (
    <Button variant={variant} className={className} busy={load.isPending} aria-label={text} onClick={start}>
      <LockOpen className="size-3.5" aria-hidden />
      {look === 'short' && !load.isPending ? (
        <>
          <span className="max-md:hidden">{text}</span>
          <span className="md:hidden">Holen</span>
        </>
      ) : (
        text
      )}
    </Button>
  )
}
