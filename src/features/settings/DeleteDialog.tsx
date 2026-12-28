import { Boxes, CircleUserRound, ListChecks, type LucideIcon, MonitorSmartphone, ReceiptEuro } from 'lucide-react'
import { useState } from 'react'
import { Toggle } from '@/components/ui/Controls'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { setConnection } from '@/lib/platform'
import { isAbout, PasswordField, SecretForm, useSecret } from './secrets'

const LOST: { icon: LucideIcon; text: string }[] = [
  { icon: CircleUserRound, text: 'Dein Konto und dein Profil mit allen Abzeichen' },
  { icon: ListChecks, text: 'Deine Listen, Ziele, Alarme und Loadouts' },
  { icon: ReceiptEuro, text: 'Deine Kaufpreise und dein Verlauf' },
  { icon: Boxes, text: 'Dein Inventar in Skinwatch, bei Steam bleibt alles' },
  { icon: MonitorSmartphone, text: 'Die Anmeldung auf allen deinen Geräten' },
]

export const DeleteDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
  <Dialog open={open} onClose={onClose} label="Konto löschen" className="w-[420px]">
    <DialogHeader title="Konto löschen" onClose={onClose} />
    <DeleteForm onClose={onClose} />
  </Dialog>
)

function DeleteForm({ onClose }: { onClose: () => void }) {
  const [password, setPassword] = useState('')
  const [sure, setSure] = useState(false)
  const remove = useSecret('delete_account', setConnection)
  return (
    <SecretForm
      danger
      request={remove}
      ready={sure && !!password}
      action="Endgültig löschen"
      onSubmit={() => remove.mutate({ password })}
      onClose={onClose}
    >
      <div className="bg-canvas border-line rounded-xl border p-3.5">
        <p className="mb-2.5 font-medium">Das ist danach weg:</p>
        <ul className="space-y-2">
          {LOST.map(({ icon: Icon, text }) => (
            <li key={text} className="text-soft flex items-center gap-2.5">
              <Icon className="text-alarm size-4 shrink-0" aria-hidden />
              {text}
            </li>
          ))}
        </ul>
      </div>
      <PasswordField
        label="Dein Passwort"
        aria-invalid={isAbout(remove.error, 'invalid_login')}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="font-medium">Ja, alles löschen</p>
          <p className="text-dim text-xs">Das lässt sich nicht rückgängig machen</p>
        </div>
        <Toggle label="Ja, alles löschen" checked={sure} onChange={setSure} />
      </div>
    </SecretForm>
  )
}
