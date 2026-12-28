import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { Field, isAbout, PasswordField, SecretForm, useSecret } from './secrets'

export const EmailDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
  <Dialog open={open} onClose={onClose} label="E-Mail ändern" className="w-[400px]">
    <DialogHeader title="E-Mail ändern" onClose={onClose} />
    <EmailForm onClose={onClose} />
  </Dialog>
)

function EmailForm({ onClose }: { onClose: () => void }) {
  const client = useQueryClient()
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const change = useSecret('change_email', (account) => {
    client.setQueryData(['account'], account)
    onClose()
    toast({ tone: 'info', text: 'E-Mail geändert' })
  })
  return (
    <SecretForm
      request={change}
      ready={!!email.trim() && !!password}
      action="E-Mail ändern"
      onSubmit={() => change.mutate({ email: email.trim(), password })}
      onClose={onClose}
    >
      <Field
        label="Neue E-Mail"
        type="email"
        inputMode="email"
        autoComplete="email"
        hint="Prüf sie auf Tippfehler, es kommt keine Bestätigungsmail."
        aria-invalid={isAbout(change.error, 'account_exists', 'invalid_email')}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <PasswordField
        label="Dein Passwort"
        aria-invalid={isAbout(change.error, 'invalid_login')}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
    </SecretForm>
  )
}
