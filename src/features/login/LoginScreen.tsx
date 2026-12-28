import { useMutation } from '@tanstack/react-query'
import { Check, CircleAlert, Eye, EyeOff, Globe, LockKeyhole, type LucideIcon, Mail } from 'lucide-react'
import { motion } from 'motion/react'
import { type ComponentProps, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, IconButton } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { Reveal, Rise, Swap } from '@/components/ui/Motion'
import { call, errorCode, errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { useMedia } from '@/lib/media'
import { DEFAULT_SERVER, setConnection, usePlatform } from '@/lib/platform'
import { guessDeviceName } from './deviceName'
import { LogoParade } from './LogoParade'

const MODES = {
  connection_login: {
    title: 'Melde dich an',
    text: 'Deine Listen und Preise sind in deinem Konto und auf jedem Gerät gleich.',
    action: 'Anmelden',
    question: 'Noch kein Konto?',
    answer: 'Registrieren',
  },
  connection_register: {
    title: 'Erstelle dein Konto',
    text: 'E-Mail und Passwort reichen. Du bist sofort drin, ganz ohne Bestätigungsmail.',
    action: 'Konto erstellen',
    question: 'Schon ein Konto?',
    answer: 'Anmelden',
  },
}

type FieldName = 'server' | 'email' | 'password'

const WRONG_FIELDS: Partial<Record<string, FieldName[]>> = {
  invalid_login: ['email', 'password'],
  account_exists: ['email'],
  invalid_email: ['email'],
  weak_password: ['password'],
  invalid_server: ['server'],
}

const MIN_CHARACTERS = 8
const MAX_BYTES = 72

function rate(password: string) {
  if (new TextEncoder().encode(password).length > MAX_BYTES) return 'long'
  return [...password].length < MIN_CHARACTERS ? 'short' : 'fits'
}

export function LoginScreen() {
  return (
    <main className="h-full overflow-y-auto">
      <div data-tauri-drag-region className="h-11 max-md:hidden" />
      <div className="mx-auto flex min-h-full max-w-md flex-col gap-6 px-5 pt-[max(3rem,calc(env(safe-area-inset-top)+1.5rem))] pb-[max(1.25rem,env(safe-area-inset-bottom))] md:min-h-[80%] md:justify-center">
        <LogoParade className="shrink-0 [@media(max-height:600px)]:hidden" />
        <AccountForm />
      </div>
    </main>
  )
}

function AccountForm() {
  const { native } = usePlatform()
  const touch = useMedia('(pointer: coarse)')
  const asksServer = native && !DEFAULT_SERVER
  const [mode, setMode] = useState<keyof typeof MODES>('connection_login')
  const [server, setServer] = useState(DEFAULT_SERVER)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [readable, setReadable] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const hintId = useId()
  const enter = useMutation({
    mutationFn: () => call(mode, { server: server.trim(), email: email.trim(), password, deviceName: guessDeviceName() }),
    onSuccess: setConnection,
    gcTime: 0,
  })
  const registering = mode === 'connection_register'
  const { title, text, action, question, answer } = MODES[mode]
  const complete = email.trim() && (registering ? rate(password) === 'fits' : password) && (!asksServer || server.trim())
  const code = errorCode(enter.error) ?? ''
  const field = (name: FieldName, value: string, change: (value: string) => void) => {
    const wrong = !!WRONG_FIELDS[code]?.includes(name)
    return {
      value,
      onChange: (event: { target: { value: string } }) => {
        change(event.target.value)
        if (enter.isError) enter.reset()
      },
      'aria-invalid': wrong,
      'aria-describedby': cx(wrong && errorId, registering && name === 'password' && hintId) || undefined,
      autoCapitalize: 'none',
      autoCorrect: 'off',
    }
  }
  const switchMode = () => {
    flushSync(() => {
      enter.reset()
      setMode(registering ? 'connection_login' : 'connection_register')
    })
    const next = touch ? heading : email ? passwordInput : emailInput
    next.current?.focus()
  }

  return (
    <>
      <Rise key={mode} index={1}>
        <h1 ref={heading} tabIndex={-1} className="text-[28px] leading-tight font-semibold tracking-tight outline-none">
          {title}
        </h1>
        <p className="text-soft mt-2">{text}</p>
      </Rise>
      <Rise index={2}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (complete) enter.mutate()
          }}
        >
          {enter.isError && (
            <Rise className="border-bad/40 bg-bad/10 flex items-center gap-3 rounded-2xl border px-4 py-3 text-red-300">
              <CircleAlert className="size-4.5 shrink-0" aria-hidden />
              <p id={errorId} role="alert" className="min-w-0 flex-1 font-medium">
                {errorMessage(enter.error)}
              </p>
              {code === 'account_exists' && <Button onClick={switchMode}>Anmelden</Button>}
            </Rise>
          )}
          {asksServer && (
            <Field label="Server" icon={Globe} type="text" inputMode="url" autoComplete="url" {...field('server', server, setServer)} />
          )}
          <Field
            ref={emailInput}
            label="E-Mail"
            icon={Mail}
            type="email"
            inputMode="email"
            autoComplete="username"
            {...field('email', email, setEmail)}
          />
          <div>
            <Field
              ref={passwordInput}
              label="Passwort"
              icon={LockKeyhole}
              type={readable ? 'text' : 'password'}
              autoComplete={registering ? 'new-password' : 'current-password'}
              enterKeyHint="go"
              className="pr-11 [&::-ms-reveal]:hidden"
              {...field('password', password, setPassword)}
            >
              <IconButton
                label={readable ? 'Passwort verbergen' : 'Passwort anzeigen'}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setReadable(!readable)}
                className="absolute inset-y-0 right-1.5 my-auto touch:right-0"
              >
                {readable ? <EyeOff /> : <Eye />}
              </IconButton>
            </Field>
            <Reveal show={registering}>
              <PasswordHint id={hintId} password={password} />
            </Reveal>
          </div>
          <Button
            type="submit"
            variant="primary"
            busy={enter.isPending}
            disabled={!complete}
            className="mt-2 h-10 w-full touch:h-12 touch:text-[15px]"
          >
            <Swap value={action}>{action}</Swap>
          </Button>
          <Button variant="ghost" disabled={enter.isPending} onClick={switchMode} className="-mt-2 self-center">
            {question} <span className="text-accent">{answer}</span>
          </Button>
        </form>
      </Rise>
    </>
  )
}

function Field({ label, icon: Icon, className, children, ...props }: ComponentProps<typeof TextInput> & { label: string; icon: LucideIcon }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">
        {label}
      </label>
      <div className="relative">
        <Icon className="text-dim pointer-events-none absolute inset-y-0 left-3 my-auto size-4" aria-hidden />
        <TextInput id={id} className={cx('aria-invalid:border-bad! h-10 pl-9.5', className)} {...props} />
        {children}
      </div>
    </div>
  )
}

const POP = { type: 'spring', visualDuration: 0.35, bounce: 0.6 } as const
const HINTS = {
  short: `Mindestens ${MIN_CHARACTERS} Zeichen`,
  fits: 'Passt! Merk es dir gut.',
  long: 'Das ist zu lang. Kürz es ein bisschen.',
}

function PasswordHint({ id, password }: { id: string; password: string }) {
  const rating = rate(password)
  const typed = [...password].length
  return (
    <div className="pt-2.5">
      <div aria-hidden className="flex gap-1">
        {Array.from({ length: MIN_CHARACTERS }, (_, index) => (
          <span key={index} className="bg-active h-1 flex-1 overflow-hidden rounded-full">
            <motion.span
              className={cx('block h-full rounded-full', rating === 'long' ? 'bg-warn' : 'bg-accent')}
              initial={false}
              animate={{ width: index < typed ? '100%' : '0%' }}
            />
          </span>
        ))}
      </div>
      <p id={id} role="status" className={cx('mt-2 flex h-4 items-center gap-1.5 text-xs', rating === 'long' ? 'text-warn' : 'text-soft')}>
        {rating === 'fits' && (
          <motion.span initial={{ scale: 0, rotate: -45 }} animate={{ scale: 1, rotate: 0 }} transition={POP} className="text-accent">
            <Check className="size-3.5" strokeWidth={3} aria-hidden />
          </motion.span>
        )}
        <Swap value={rating}>{HINTS[rating]}</Swap>
      </p>
    </div>
  )
}
