import { useMutation } from '@tanstack/react-query'
import { ArrowLeft, Check, CircleAlert, Eye, EyeOff, Globe, KeyRound, LifeBuoy, LockKeyhole, type LucideIcon, Mail } from 'lucide-react'
import { motion } from 'motion/react'
import { type ComponentProps, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, IconButton } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { Card } from '@/components/ui/Display'
import { Reveal, Rise, Swap } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { PageLink } from '@/features/legal/PageLink'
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
    other: 'connection_register',
  },
  connection_register: {
    title: 'Erstelle dein Konto',
    text: 'E-Mail und Passwort reichen. Du bist sofort drin, ganz ohne Bestätigungsmail.',
    action: 'Konto erstellen',
    question: 'Schon ein Konto?',
    answer: 'Anmelden',
    other: 'connection_login',
  },
  connection_recover: {
    title: 'Neues Passwort setzen',
    text: 'Dafür brauchst du den Code, den du dir in den Einstellungen unter Sicherheit erstellt hast.',
    action: 'Passwort speichern',
    question: 'Doch eingefallen?',
    answer: 'Anmelden',
    other: 'connection_login',
  },
} as const

export type LoginMode = keyof typeof MODES
type FieldName = 'server' | 'email' | 'code' | 'password'

const WRONG_FIELDS: Partial<Record<string, FieldName[]>> = {
  invalid_login: ['email', 'password'],
  invalid_code: ['email', 'code'],
  account_exists: ['email'],
  invalid_email: ['email'],
  weak_password: ['password'],
  invalid_server: ['server'],
}

const MIN_CHARACTERS = 8
const MAX_BYTES = 72
const CODE_CHARACTERS = 16

function rate(password: string) {
  if (new TextEncoder().encode(password).length > MAX_BYTES) return 'long'
  return [...password].length < MIN_CHARACTERS ? 'short' : 'fits'
}

const isWholeCode = (code: string) => code.replace(/[^a-z\d]/gi, '').length === CODE_CHARACTERS

export function LoginScreen({ start = 'connection_login', onBack }: { start?: LoginMode; onBack?: () => void }) {
  const [server, setServer] = useState(DEFAULT_SERVER)
  return (
    <main className="flex h-full flex-col overflow-y-auto">
      {onBack ? (
        <div className="shrink-0 px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 md:p-4">
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft className="size-4" aria-hidden />
            Startseite
          </Button>
        </div>
      ) : (
        <div data-tauri-drag-region className="h-11 shrink-0 max-md:hidden" />
      )}
      <div
        className={cx(
          'mx-auto flex w-full max-w-md shrink-0 flex-col gap-6 px-5 pb-6 md:min-h-[80%] md:justify-center',
          !onBack && 'pt-[max(3rem,calc(env(safe-area-inset-top)+1.5rem))]',
        )}
      >
        <LogoParade className="shrink-0 [@media(max-height:600px)]:hidden" />
        <AccountForm start={start} opened={!!onBack} server={server} setServer={setServer} />
      </div>
      <footer className="text-dim mt-auto flex shrink-0 justify-center gap-5 pb-[max(1rem,env(safe-area-inset-bottom))] text-xs">
        <PageLink page="impressum" server={server} className={FOOT_LINK}>
          Impressum
        </PageLink>
        <PageLink page="datenschutz" server={server} className={FOOT_LINK}>
          Datenschutz
        </PageLink>
      </footer>
    </main>
  )
}

const FOOT_LINK = 'hover:text-ink flex items-center touch:h-11'
const TEXT_LINK = 'text-soft hover:text-ink underline underline-offset-2'

type AccountFormProps = { start: LoginMode; opened: boolean; server: string; setServer: (server: string) => void }

function AccountForm({ start, opened, server, setServer }: AccountFormProps) {
  const { native } = usePlatform()
  const touch = useMedia('(pointer: coarse)')
  const toast = useToast()
  const asksServer = native && !DEFAULT_SERVER
  const [mode, setMode] = useState(start)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [readable, setReadable] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const hintId = useId()
  const recovering = mode === 'connection_recover'
  const newPassword = mode !== 'connection_login'
  const enter = useMutation({
    mutationFn: () => {
      const login = { server: server.trim(), email: email.trim(), password, deviceName: guessDeviceName() }
      return recovering ? call(mode, { ...login, code: code.trim() }) : call(mode, login)
    },
    onSuccess: (status) => {
      if (recovering) toast({ tone: 'info', text: 'Dein neues Passwort gilt. Der Code ist jetzt verbraucht, erstell dir unter Sicherheit einen neuen.' })
      setConnection(status)
    },
    gcTime: 0,
  })
  const { title, text, action, question, answer, other } = MODES[mode]
  const complete =
    email.trim() &&
    (newPassword ? rate(password) === 'fits' : password) &&
    (!recovering || isWholeCode(code)) &&
    (!asksServer || server.trim())
  const problem = errorCode(enter.error) ?? ''
  const field = (name: FieldName, value: string, change: (value: string) => void) => {
    const wrong = !!WRONG_FIELDS[problem]?.includes(name)
    return {
      value,
      onChange: (event: { target: { value: string } }) => {
        change(event.target.value)
        if (enter.isError) enter.reset()
      },
      'aria-invalid': wrong,
      'aria-describedby': cx(wrong && errorId, newPassword && name === 'password' && hintId) || undefined,
      autoCapitalize: 'none',
      autoCorrect: 'off',
    }
  }
  const focusIn = (shown: LoginMode) => {
    const next = touch ? heading : !email ? emailInput : shown === 'connection_recover' ? codeInput : passwordInput
    next.current?.focus()
  }
  const switchTo = (next: LoginMode) => {
    flushSync(() => {
      enter.reset()
      setMode(next)
      if (recovering || next === 'connection_recover') setPassword('')
    })
    focusIn(next)
  }
  useEffect(() => {
    if (opened) focusIn(start)
  }, [])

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
            <Rise className="border-bad/40 bg-bad/10 flex items-center gap-3 rounded-2xl border px-4 py-3 text-alarm">
              <CircleAlert className="size-4.5 shrink-0" aria-hidden />
              <p id={errorId} role="alert" className="min-w-0 flex-1 font-medium">
                {errorMessage(enter.error)}
              </p>
              {problem === 'account_exists' && <Button onClick={() => switchTo('connection_login')}>Anmelden</Button>}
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
          {recovering && (
            <Field
              ref={codeInput}
              label="Wiederherstellungscode"
              icon={KeyRound}
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              className="font-mono uppercase"
              {...field('code', code, setCode)}
              autoCapitalize="characters"
            />
          )}
          <div>
            <Field
              ref={passwordInput}
              label={recovering ? 'Neues Passwort' : 'Passwort'}
              icon={LockKeyhole}
              type={readable ? 'text' : 'password'}
              autoComplete={newPassword ? 'new-password' : 'current-password'}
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
            <Reveal show={newPassword}>
              <PasswordHint id={hintId} password={password} />
            </Reveal>
            {!newPassword && (
              <div className="mt-1 -mr-2.5 flex justify-end">
                <Button variant="ghost" disabled={enter.isPending} onClick={() => switchTo('connection_recover')} className="px-2.5!">
                  Passwort vergessen?
                </Button>
              </div>
            )}
          </div>
          <Button type="submit" variant="primary" busy={enter.isPending} disabled={!complete} className="h-10 w-full touch:h-12 touch:text-[15px]">
            <Swap value={action}>{action}</Swap>
          </Button>
          {mode === 'connection_register' && (
            <p className="text-dim -mt-1 text-center text-xs">
              Mit dem Erstellen gilt die{' '}
              <PageLink page="datenschutz" server={server} className={TEXT_LINK}>
                Datenschutzerklärung
              </PageLink>
            </p>
          )}
          <Button variant="ghost" disabled={enter.isPending} onClick={() => switchTo(other)} className="-mt-2 self-center">
            {question} <span className="text-accent">{answer}</span>
          </Button>
        </form>
      </Rise>
      {recovering && (
        <Rise index={3}>
          <Card className="flex gap-3 p-4">
            <span className="bg-raised flex size-9 shrink-0 items-center justify-center rounded-xl">
              <LifeBuoy className="size-4.5" aria-hidden />
            </span>
            <div>
              <h2 className="font-medium">Du hast keinen Code?</h2>
              <p className="text-soft mt-1">
                Geräte, an denen du noch angemeldet bist, funktionieren weiter. Ein neues Passwort kann dir dann nur der Betreiber setzen, du
                erreichst ihn über das{' '}
                <PageLink page="impressum" server={server} className={TEXT_LINK}>
                  Impressum
                </PageLink>
                .
              </p>
            </div>
          </Card>
        </Rise>
      )}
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
