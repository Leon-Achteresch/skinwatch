import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Toggle } from '@/components/ui/Controls'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { useAccount } from '@/lib/queries'
import { isAbout, MIN_CHARACTERS, PasswordField, SecretForm, useSecret } from './secrets'

export const PasswordDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
  <Dialog open={open} onClose={onClose} label="Passwort ändern" className="w-[400px]">
    <DialogHeader title="Passwort ändern" onClose={onClose} />
    <PasswordForm onClose={onClose} />
  </Dialog>
)

function PasswordForm({ onClose }: { onClose: () => void }) {
  const client = useQueryClient()
  const toast = useToast()
  const { data } = useAccount()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [signOutOthers, setSignOutOthers] = useState(true)
  const hasOthers = data?.devices.some((device) => !device.current)
  const change = useSecret('change_password', (account) => {
    client.setQueryData(['account'], account)
    onClose()
    toast({ tone: 'info', text: hasOthers && signOutOthers ? 'Passwort geändert, andere Geräte sind abgemeldet' : 'Passwort geändert' })
  })
  return (
    <SecretForm
      request={change}
      ready={!!current && [...next].length >= MIN_CHARACTERS}
      action="Passwort ändern"
      onSubmit={() => change.mutate({ current, next, signOutOthers })}
      onClose={onClose}
    >
      <input hidden readOnly autoComplete="username" value={data?.email ?? ''} />
      <PasswordField
        label="Jetziges Passwort"
        aria-invalid={isAbout(change.error, 'invalid_login')}
        value={current}
        onChange={(event) => setCurrent(event.target.value)}
      />
      <PasswordField
        label="Neues Passwort"
        autoComplete="new-password"
        hint={`Mindestens ${MIN_CHARACTERS} Zeichen`}
        aria-invalid={isAbout(change.error, 'weak_password')}
        value={next}
        onChange={(event) => setNext(event.target.value)}
      />
      {hasOthers && (
        <div className="flex items-center gap-4 pt-1">
          <div className="min-w-0 flex-1">
            <p className="font-medium">Andere Geräte abmelden</p>
            <p className="text-dim text-xs">Wichtig, falls jemand dein altes Passwort kennt</p>
          </div>
          <Toggle label="Andere Geräte abmelden" checked={signOutOthers} onChange={setSignOutOthers} />
        </div>
      )}
      {data?.recoveryAt && signOutOthers && (
        <p className="text-dim text-xs">Dein Wiederherstellungscode gilt danach nicht mehr. Erstell dir gleich einen neuen.</p>
      )}
    </SecretForm>
  )
}
