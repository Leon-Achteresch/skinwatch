import type { LucideIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { Row } from './Row'

export function SignOutRow({ icon, label, hint, name, busy, done, action = 'Abmelden', failed = 'Nicht abgemeldet', warning = 'Dort braucht man danach wieder dein Passwort', signOut }: {
  icon: LucideIcon
  label: string
  hint: ReactNode
  name: string
  busy: boolean
  done: string
  action?: string
  failed?: string
  warning?: string
  signOut: () => Promise<unknown>
}) {
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const confirm = () =>
    signOut().then(
      () => toast({ tone: 'info', text: done }),
      (error) => toast({ tone: 'error', text: `${failed}: ${errorMessage(error)}` }),
    )
  return (
    <Row icon={icon} label={label} hint={confirming ? warning : hint}>
      {confirming ? (
        <div className="flex gap-2">
          <Button autoFocus variant="ghost" onClick={() => setConfirming(false)}>
            Abbrechen
          </Button>
          <Button variant="danger" busy={busy} onClick={() => void confirm()}>
            {action}
          </Button>
        </div>
      ) : (
        <Button aria-label={name} onClick={() => setConfirming(true)}>
          {action}
        </Button>
      )}
    </Row>
  )
}
