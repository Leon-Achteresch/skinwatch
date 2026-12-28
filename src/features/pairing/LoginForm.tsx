import { useMutation } from '@tanstack/react-query'
import { type ComponentProps, useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { call, errorMessage } from '@/lib/api'
import { DEFAULT_SERVER, usePlatform } from '@/lib/platform'
import { PairingError } from './PairingPage'
import { guessDeviceName } from './pairingCode'
import { useEntered } from './useEntered'

export function LoginForm({ onConnected }: { onConnected?: () => void }) {
  const { native, desktop, server: lastServer } = usePlatform()
  const known = DEFAULT_SERVER || (lastServer ?? '')
  const [server, setServer] = useState(known)
  const [changingServer, setChangingServer] = useState(!known)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const errorId = useId()
  const login = useMutation({
    mutationFn: () => call('connection_login', { server: server.trim(), email: email.trim(), password, deviceName: guessDeviceName() }),
    onSuccess: useEntered(onConnected),
    gcTime: 0,
  })
  const complete = email.trim() && password && (!native || server.trim())
  const restarting = login.isSuccess && desktop
  const field = (value: string, change: (value: string) => void) => ({
    value,
    onChange: (event: { target: { value: string } }) => {
      change(event.target.value)
      if (login.isError) login.reset()
    },
    'aria-invalid': login.isError,
    'aria-describedby': login.isError ? errorId : undefined,
    autoCapitalize: 'none',
    autoCorrect: 'off',
  })

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (complete) login.mutate()
      }}
    >
      {login.isError && <PairingError id={errorId} title={errorMessage(login.error)} />}
      {native && changingServer && (
        <Field label="Server" type="text" inputMode="url" autoComplete="url" placeholder="skinwatch.example.de" autoFocus={Boolean(known)} {...field(server, setServer)} />
      )}
      <Field label="E-Mail" type="email" inputMode="email" autoComplete="username" {...field(email, setEmail)} />
      <Field label="Passwort" type="password" autoComplete="current-password" enterKeyHint="go" {...field(password, setPassword)} />
      <Button
        type="submit"
        variant="primary"
        busy={login.isPending || restarting}
        disabled={!complete}
        className="mt-2 h-10 w-full touch:h-12 touch:text-[15px]"
      >
        {restarting ? 'Skinwatch startet neu' : 'Anmelden'}
      </Button>
      {native && !changingServer && (
        <p className="text-dim flex items-center justify-center gap-1 text-xs">
          <span className="min-w-0 truncate">{server.replace(/^https:\/\//, '')}</span>
          <button
            type="button"
            className="text-soft hover:text-ink touch:min-h-11 shrink-0 px-1 font-medium underline underline-offset-2"
            onClick={() => setChangingServer(true)}
          >
            Ändern
          </button>
        </p>
      )}
    </form>
  )
}

function Field({ label, ...props }: ComponentProps<typeof TextInput> & { label: string }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">
        {label}
      </label>
      <TextInput id={id} className="h-10" {...props} />
    </div>
  )
}
