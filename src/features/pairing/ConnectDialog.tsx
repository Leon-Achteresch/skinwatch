import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { usePlatform } from '@/lib/platform'
import { ConnectForm } from './ConnectForm'

export function ConnectDialog({ link, onClose }: { link: string | null; onClose: () => void }) {
  const { desktop, local, server } = usePlatform()
  const notes = [
    server && `Das ersetzt die Verbindung zu ${server}.`,
    desktop && 'Skinwatch startet danach einmal neu.',
    local && 'Deine Listen kommen mit, wenn der Server noch leer ist.',
  ].filter(Boolean)
  return (
    <Dialog open={link !== null} onClose={onClose} label="Mit Server verbinden" className="w-[440px]">
      <DialogHeader title="Mit Server verbinden" onClose={onClose} />
      <div className="space-y-5 p-4">
        <p className="text-soft">{notes.join(' ')}</p>
        <ConnectForm key={link} initialLink={link ?? ''} onConnected={onClose} />
      </div>
    </Dialog>
  )
}
