import { useState } from 'react'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { usePlatform } from '@/lib/platform'
import { EnterForm } from './EnterForm'

export function ConnectDialog({ link, onClose }: { link: string | null; onClose: () => void }) {
  const [shown, setShown] = useState(link)
  const [withCode, setWithCode] = useState(Boolean(link))
  const { desktop, local, server, unpaired } = usePlatform()
  if (link !== shown) {
    setShown(link)
    if (link !== null) setWithCode(link !== '')
  }
  const title = withCode ? 'Mit Code koppeln' : 'Anmelden'
  const notes = [
    server && !unpaired && `Das ersetzt die Verbindung zu ${server}.`,
    desktop && 'Skinwatch startet danach einmal neu.',
    local && 'Deine Listen kommen mit, wenn der Server noch leer ist.',
  ].filter(Boolean)
  return (
    <Dialog open={link !== null} onClose={onClose} label={title} className="w-[440px]">
      <DialogHeader title={title} onClose={onClose} />
      <div className="space-y-5 p-4">
        <p className="text-soft">{notes.join(' ')}</p>
        <EnterForm key={link} link={link ?? ''} withCode={withCode} onSwitch={() => setWithCode(!withCode)} onConnected={onClose} />
      </div>
    </Dialog>
  )
}
