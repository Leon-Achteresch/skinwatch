import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { expectKeptNowhere, renderWithBackend } from '@/features/settings/testing'
import { setBackend } from '@/lib/api'
import { type ConnectionStatus, getPlatform, setConnection } from '@/lib/platform'
import { setPrivate } from '@/lib/privacy'
import { createQueryClient, useAppState } from '@/lib/queries'
import { LoginGate } from './LoginGate'
import { LoginScreen } from './LoginScreen'
import { copiedText, useCopiedLists } from './useCopiedLists'

const preset = vi.hoisted(() => ({ server: '' }))
vi.mock('@/lib/platform', async (load) => ({
  ...(await load<typeof import('@/lib/platform')>()),
  get DEFAULT_SERVER() {
    return preset.server
  },
}))

const signedOut = (device: ConnectionStatus['device']): ConnectionStatus => ({ device, mode: 'none', online: true })
const button = (name: string) => screen.getByRole('button', { name })
const submit = () => button('Anmelden')
const emailField = () => screen.getByRole('textbox', { name: 'E-Mail' })
const passwordField = () => screen.getByLabelText('Passwort')
const startRegistering = () => userEvent.click(button('Noch kein Konto? Registrieren'))
const codeField = () => screen.getByRole('textbox', { name: 'Wiederherstellungscode' })
const newPasswordField = () => screen.getByLabelText('Neues Passwort')

async function fill(password: string, email = ' ich@example.org ') {
  await userEvent.type(emailField(), email)
  await userEvent.type(passwordField(), password)
}

function Content() {
  const { data } = useAppState()
  return <p>App {data?.account?.name}</p>
}

beforeEach(() => {
  preset.server = 'https://skinwatch.example.de'
})
afterEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '/')
})

test.each(['mac', 'windows', 'ios', 'browser'] as const)('starts on %s with e-mail and password and nothing else', (device) => {
  setConnection(signedOut(device))
  renderWithBackend(<LoginGate login={<LoginScreen />}>App</LoginGate>)
  expect(screen.getByRole('heading', { name: 'Melde dich an' })).toBeInTheDocument()
  expect(screen.getAllByRole('textbox')).toEqual([emailField()])
  expect(passwordField()).toHaveValue('')
  expect(screen.getAllByRole('button')).toEqual([
    button('Passwort anzeigen'),
    button('Passwort vergessen?'),
    submit(),
    button('Noch kein Konto? Registrieren'),
  ])
  expect(document.body).not.toHaveTextContent('skinwatch.example.de')
  expect(screen.queryByText('App')).not.toBeInTheDocument()
})

test('signs in, after a wrong password too, and keeps the password nowhere', async () => {
  setConnection(signedOut('ios'))
  const { call, client } = renderWithBackend(
    <LoginGate login={<LoginScreen />}>
      <Content />
    </LoginGate>,
  )
  expect(submit()).toBeDisabled()
  await fill('falsch')
  await userEvent.click(submit())
  expect(await screen.findByRole('alert')).toHaveTextContent('E-Mail oder Passwort stimmt nicht.')
  expect(passwordField()).toBeInvalid()

  await userEvent.clear(passwordField())
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.type(passwordField(), 'streng geheim{Enter}')
  expect(await screen.findByText('App Beispielspieler')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('connection_login', {
    server: 'https://skinwatch.example.de',
    email: 'ich@example.org',
    password: 'streng geheim',
    deviceName: 'iPhone',
  })
  expectKeptNowhere(client, 'geheim')
})

test('creates an account, is signed in at once and keeps the password nowhere', async () => {
  setConnection(signedOut('browser'))
  const { call, client } = renderWithBackend(
    <LoginGate login={<LoginScreen />}>
      <Content />
    </LoginGate>,
  )
  await startRegistering()
  expect(screen.getByRole('heading', { name: 'Erstelle dein Konto' })).toBeInTheDocument()
  expect(passwordField()).toHaveAttribute('autocomplete', 'new-password')
  await fill('geheim!{Enter}')
  expect(button('Konto erstellen')).toBeDisabled()
  expect(call).not.toHaveBeenCalled()

  await userEvent.type(passwordField(), '!{Enter}')
  expect(await screen.findByText('App Beispielspieler')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('connection_register', {
    server: 'https://skinwatch.example.de',
    email: 'ich@example.org',
    password: 'geheim!!',
    deviceName: 'Browser',
  })
  expect(call).not.toHaveBeenCalledWith('connection_login', expect.anything())
  expectKeptNowhere(client, 'geheim')
})

test('an e-mail that is taken leads to the login without typing anything again', async () => {
  setConnection(signedOut('mac'))
  const { call, client } = renderWithBackend(
    <LoginGate login={<LoginScreen />}>
      <Content />
    </LoginGate>,
  )
  await startRegistering()
  await fill('streng geheim{Enter}', 'vergeben@example.org')
  expect(await screen.findByRole('alert')).toHaveTextContent('Diese E-Mail hat schon ein Konto.')
  expect(emailField()).toBeInvalid()
  expect(emailField()).toHaveAccessibleDescription('Diese E-Mail hat schon ein Konto.')
  expect(passwordField()).toBeValid()

  await userEvent.click(submit())
  expect(screen.getByRole('heading', { name: 'Melde dich an' })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(emailField()).toHaveValue('vergeben@example.org')
  expect(passwordField()).toHaveValue('streng geheim')
  expect(passwordField()).toHaveFocus()
  expect(passwordField()).toHaveAttribute('autocomplete', 'current-password')

  await userEvent.keyboard('{Enter}')
  expect(await screen.findByText('App Beispielspieler')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('connection_login', expect.objectContaining({ email: 'vergeben@example.org', password: 'streng geheim' }))
  expectKeptNowhere(client, 'geheim')
})

test('sets a new password with the recovery code, is signed in at once and keeps neither', async () => {
  setConnection(signedOut('browser'))
  const { call, client } = renderWithBackend(
    <LoginGate login={<LoginScreen />}>
      <Content />
    </LoginGate>,
  )
  await fill('halb vergessen')
  await userEvent.click(button('Passwort vergessen?'))
  expect(screen.getByRole('heading', { name: 'Neues Passwort setzen' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Du hast keinen Code?' })).toBeInTheDocument()
  expect(emailField()).toHaveValue('ich@example.org')
  expect(newPasswordField()).toHaveValue('')
  expect(newPasswordField()).toHaveAttribute('autocomplete', 'new-password')
  expect(codeField()).toHaveFocus()

  await userEvent.type(codeField(), 'abcd-efgh-jkmn')
  await userEvent.type(newPasswordField(), 'ganz neu und geheim')
  expect(button('Passwort speichern')).toBeDisabled()
  await userEvent.type(codeField(), '-pqr2 {Enter}')
  expect(await screen.findByText('App Beispielspieler')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('connection_recover', {
    server: 'https://skinwatch.example.de',
    email: 'ich@example.org',
    password: 'ganz neu und geheim',
    code: 'abcd-efgh-jkmn-pqr2',
    deviceName: 'Browser',
  })
  expect(screen.getByText(/Dein neues Passwort gilt\./)).toBeInTheDocument()
  expectKeptNowhere(client, 'geheim')
  expectKeptNowhere(client, 'pqr2')
})

test('a wrong code marks e-mail and code, and the way back forgets the new password', async () => {
  setConnection(signedOut('mac'))
  renderWithBackend(<LoginScreen />, {
    connection_recover: () => Promise.reject({ code: 'invalid_code', message: 'E-Mail oder Code stimmt nicht.' }),
  })
  await userEvent.click(button('Passwort vergessen?'))
  expect(emailField()).toHaveFocus()
  await userEvent.type(emailField(), 'ich@example.org')
  await userEvent.type(codeField(), 'ABCDEFGHJKMNPQRS')
  await userEvent.type(newPasswordField(), 'streng geheim{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('E-Mail oder Code stimmt nicht.')
  expect([emailField(), codeField(), newPasswordField()].map((field) => field.getAttribute('aria-invalid'))).toEqual(['true', 'true', 'false'])
  await userEvent.type(codeField(), '{Backspace}')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()

  await userEvent.click(button('Doch eingefallen? Anmelden'))
  expect(screen.getByRole('heading', { name: 'Melde dich an' })).toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Wiederherstellungscode' })).not.toBeInTheDocument()
  expect(emailField()).toHaveValue('ich@example.org')
  expect(passwordField()).toHaveValue('')
})

test('points to the privacy page before an account is created', async () => {
  setConnection(signedOut('browser'))
  renderWithBackend(<LoginScreen />)
  expect(screen.queryByRole('link', { name: 'Datenschutzerklärung' })).not.toBeInTheDocument()
  await startRegistering()
  expect(screen.getByText(/Mit dem Erstellen gilt die/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Datenschutzerklärung' })).toHaveAttribute('href', '/datenschutz')
})

test.each([
  ['1234567', 'Mindestens 8 Zeichen'],
  ['😀😀😀😀', 'Mindestens 8 Zeichen'],
  ['12345678', 'Passt! Merk es dir gut.'],
  ['ü'.repeat(36), 'Passt! Merk es dir gut.'],
  ['ü'.repeat(37), 'Das ist zu lang. Kürz es ein bisschen.'],
])('says about the new password %s: %s', async (password, hint) => {
  setConnection(signedOut('ios'))
  renderWithBackend(<LoginScreen />)
  await startRegistering()
  fireEvent.change(emailField(), { target: { value: 'ich@example.org' } })
  fireEvent.change(passwordField(), { target: { value: password } })
  expect(passwordField()).toHaveAccessibleDescription(hint)
  expect(button('Konto erstellen').matches(':enabled')).toBe(hint.startsWith('Passt'))
})

test.each([
  ['invalid_email', [true, false]],
  ['weak_password', [false, true]],
  ['too_many_tries', [false, false]],
  ['registration_closed', [false, false]],
] as const)('marks only the field that %s is about', async (code, [email, password]) => {
  setConnection(signedOut('browser'))
  renderWithBackend(<LoginScreen />, { connection_register: () => Promise.reject({ code, message: 'Das ging nicht.' }) })
  await startRegistering()
  await fill('streng geheim{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('Das ging nicht.')
  expect(emailField()).toHaveAttribute('aria-invalid', String(email))
  expect(passwordField()).toHaveAttribute('aria-invalid', String(password))
  expect(screen.queryByRole('button', { name: 'Anmelden' })).not.toBeInTheDocument()
})

test('shows the password without leaving the field or sending it', async () => {
  setConnection(signedOut('mac'))
  const { call } = renderWithBackend(<LoginScreen />)
  await fill('geheim')
  await userEvent.click(button('Passwort anzeigen'))
  expect(passwordField()).toHaveAttribute('type', 'text')
  expect(passwordField()).toHaveFocus()
  await userEvent.click(button('Passwort verbergen'))
  expect(passwordField()).toHaveAttribute('type', 'password')
  expect(passwordField()).toHaveValue('geheim')
  expect(call).not.toHaveBeenCalled()
})

test('goes on in the first empty field, but opens no keyboard on a phone', async () => {
  setConnection(signedOut('mac'))
  renderWithBackend(<LoginScreen />)
  await startRegistering()
  expect(emailField()).toHaveFocus()
  cleanup()

  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(pointer: coarse)',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  renderWithBackend(<LoginScreen />)
  await startRegistering()
  expect(screen.getByRole('heading', { name: 'Erstelle dein Konto' })).toHaveFocus()
  vi.unstubAllGlobals()
})

test('asks for the server only in an app that was built without one', async () => {
  preset.server = ''
  setConnection(signedOut('mac'))
  const { call } = renderWithBackend(<LoginScreen />, { open_page: async () => null })
  await fill('geheim')
  expect(submit()).toBeDisabled()
  await userEvent.type(screen.getByRole('textbox', { name: 'Server' }), 'neu.example')
  await userEvent.click(screen.getByRole('link', { name: 'Impressum' }))
  expect(call).toHaveBeenCalledWith('open_page', { page: 'impressum', server: 'neu.example' })
  await userEvent.click(submit())
  await waitFor(() => expect(call).toHaveBeenCalledWith('connection_login', expect.objectContaining({ server: 'neu.example' })))
})

test('comes back to the login when the server ends the session and forgets what it knew', async () => {
  for (const key of ['last', 'recent', 'tryon', 'steps', 'theme', 'news']) localStorage.setItem(`skinwatch.${key}`, '{}')
  setPrivate(true)
  const { client } = renderWithBackend(
    <LoginGate login={<LoginScreen />}>
      <Content />
    </LoginGate>,
    { get_state: () => Promise.reject({ code: 'unpaired', message: 'Du bist nicht angemeldet.' }) },
  )
  client.setQueryData(['entries'], [])
  expect(await screen.findByRole('heading', { name: 'Melde dich an' })).toBeInTheDocument()
  expect(getPlatform().mode).toBe('none')
  expect(client.getQueryCache().getAll()).toEqual([])
  expect(Object.keys(localStorage).sort()).toEqual(['skinwatch.news', 'skinwatch.theme'])
  expect(document.documentElement).not.toHaveAttribute('data-private')
})

test('follows a login and a logout in the other window', async () => {
  let tell: ((status: ConnectionStatus) => void) | undefined
  setBackend({
    call: async () => null as never,
    on: async (name, handler) => {
      if (name === 'session') tell = handler as typeof tell
      return () => undefined
    },
  })
  setConnection(signedOut('mac'))
  render(
    <QueryClientProvider client={createQueryClient()}>
      <LoginGate login="Abgemeldet">Angemeldet</LoginGate>
    </QueryClientProvider>,
  )
  await waitFor(() => expect(tell).toBeDefined())
  act(() => tell?.({ device: 'mac', mode: 'remote', online: true }))
  expect(screen.getByText('Angemeldet')).toBeInTheDocument()
  act(() => tell?.(signedOut('mac')))
  expect(screen.getByText('Abgemeldet')).toBeInTheDocument()
})

test('tells once what was taken over from this computer', async () => {
  history.replaceState(null, '', '/?copied')
  const Told = () => <>{useCopiedLists()}</>
  const { call } = renderWithBackend(<Told />)
  expect(
    await screen.findAllByText('Von diesem Computer sind jetzt in deinem Konto: 12 Einträge, 2 Loadouts und dein Inventar.'),
  ).toHaveLength(1)
  expect(call).toHaveBeenCalledExactlyOnceWith('connection_copied')
  const nothing = { entries: 0, loadouts: 0, inventory: false, missed: 0 }
  expect(copiedText({ ...nothing, entries: 1 })).toBe('Von diesem Computer ist jetzt in deinem Konto: 1 Eintrag.')
  expect(copiedText({ ...nothing, inventory: true })).toBe('Von diesem Computer ist jetzt in deinem Konto: dein Inventar.')
  expect(copiedText({ ...nothing, missed: 2 })).toBe('2 Teile ließen sich nicht übernehmen.')
})

test('leaves a phone alone with what a computer took over', () => {
  setConnection({ device: 'ios', mode: 'remote', online: true })
  const Told = () => <>{useCopiedLists()}</>
  const { call } = renderWithBackend(<Told />)
  expect(call).not.toHaveBeenCalled()
})
