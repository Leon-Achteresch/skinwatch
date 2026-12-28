import { Button } from '@/components/ui/Button'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { setConnection, usePlatform } from '@/lib/platform'
import { belongsToOwner, useAppState, useCommand } from '@/lib/queries'

export function SignOutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { device, desktop } = usePlatform()
  const isOwner = belongsToOwner(useAppState().data)
  const close = useCommand('connection_close')
  const toast = useToast()
  const signOut = () =>
    close.mutate(undefined, {
      onSuccess: setConnection,
      onError: (error) => toast({ tone: 'error', text: `Nicht abgemeldet: ${errorMessage(error)}` }),
    })
  return (
    <Dialog open={open} onClose={onClose} label="Abmelden" className="w-[400px]">
      <DialogHeader title="Abmelden?" onClose={onClose} />
      <div className="space-y-5 p-4">
        <p className="text-soft">
          Deine Listen bleiben in deinem Konto.
          {desktop && isOwner && ` Dieser ${device === 'mac' ? 'Mac' : 'Computer'} liefert dann keine Preise mehr.`}
        </p>
        <div className="flex justify-end gap-2 max-md:flex-col-reverse">
          <Button disabled={close.isPending} onClick={onClose}>
            Abbrechen
          </Button>
          <Button variant="danger" busy={close.isPending} onClick={signOut}>
            Abmelden
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
