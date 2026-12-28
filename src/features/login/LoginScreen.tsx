import { useMutation } from '@tanstack/react-query'
import { type ComponentProps, useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { Rise } from '@/components/ui/Motion'
import { call, errorMessage } from '@/lib/api'
import { DEFAULT_SERVER, setConnection, usePlatform } from '@/lib/platform'
import { guessDeviceName } from './deviceName'
import { LogoParade } from './LogoParade'

export function LoginScreen() {
  return (
    <main className="h-full overflow-y-auto">
      <div data-tauri-drag-region className="h-11 max-md:hidden" />
      <div className="mx-auto flex min-h-full max-w-md flex-col gap-6 px-5 pt-[max(3rem,calc(env(safe-area-inset-top)+1.5rem))] pb-[max(1.25rem,env(safe-area-inset-bottom))] md:min-h-[80%] md:justify-center">
        <LogoParade className="shrink-0 [@media(max-height:600px)]:hidden" />
        <Rise index={1}>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight">Melde dich an</h1>
          <p className="text-soft mt-2">Deine Listen und Preise sind in deinem Konto und auf jedem Gerät gleich.</p>
        </Rise>
        <Rise index={2}>
          <LoginForm />
        </Rise>
      </div>
    </main>
  )
}

function LoginForm() {
  const { native } = usePlatform()
  const asksServer = native && !DEFAULT_SERVER
  const [server, setServer] = useState(DEFAULT_SERVER)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const errorId = useId()
  const login = useMutation({
    mutationFn: () => call('connection_login', { server: server.trim(), email: email.trim(), password, deviceName: guessDeviceName() }),
    onSuccess: setConnection,
    gcTime: 0,
  })
  const complete = email.trim() && password && (!asksServer || server.trim())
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
      {login.isError && (
        <Rise id={errorId} role="alert" className="border-bad/40 bg-bad/10 rounded-2xl border px-4 py-3 font-medium text-red-300">
          {errorMessage(login.error)}
        </Rise>
      )}
      {asksServer && <Field label="Server" type="text" inputMode="url" autoComplete="url" {...field(server, setServer)} />}
      <Field label="E-Mail" type="email" inputMode="email" autoComplete="username" {...field(email, setEmail)} />
      <Field label="Passwort" type="password" autoComplete="current-password" enterKeyHint="go" {...field(password, setPassword)} />
      <Button
        type="submit"
        variant="primary"
        busy={login.isPending}
        disabled={!complete}
        className="mt-2 h-10 w-full touch:h-12 touch:text-[15px]"
      >
        Anmelden
      </Button>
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
