import { act, render, screen, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { setBackend } from '@/lib/api'
import { type ConnectionStatus, getPlatform, setConnection } from '@/lib/platform'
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
const submit = () => screen.getByRole('button', { name: 'Anmelden' })

async function fill(password: string) {
  await userEvent.type(screen.getByRole('textbox', { name: 'E-Mail' }), ' ich@example.org ')
  await userEvent.type(screen.getByLabelText('Passwort'), password)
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
  expect(screen.getAllByRole('textbox')).toEqual([screen.getByRole('textbox', { name: 'E-Mail' })])
  expect(screen.getByLabelText('Passwort')).toHaveValue('')
  expect(screen.getAllByRole('button')).toEqual([submit()])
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
  expect(screen.getByLabelText('Passwort')).toBeInvalid()

  await userEvent.clear(screen.getByLabelText('Passwort'))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.type(screen.getByLabelText('Passwort'), 'streng geheim{Enter}')
  expect(await screen.findByText('App Beispielspieler')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('connection_login', {
    server: 'https://skinwatch.example.de',
    email: 'ich@example.org',
    password: 'streng geheim',
    deviceName: 'iPhone',
  })
  const kept = [client.getMutationCache().getAll(), client.getQueryCache().getAll()].flat().map(({ state }) => state)
  expect(JSON.stringify(kept)).not.toContain('geheim')
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain('geheim')
})

test('asks for the server only in an app that was built without one', async () => {
  preset.server = ''
  setConnection(signedOut('mac'))
  const { call } = renderWithBackend(<LoginScreen />)
  await fill('geheim')
  expect(submit()).toBeDisabled()
  await userEvent.type(screen.getByRole('textbox', { name: 'Server' }), 'neu.example')
  await userEvent.click(submit())
  await waitFor(() => expect(call).toHaveBeenCalledWith('connection_login', expect.objectContaining({ server: 'neu.example' })))
})

test('comes back to the login when the server ends the session and forgets what it knew', async () => {
  localStorage.setItem('skinwatch.last', '{}')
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
  expect(localStorage).toHaveLength(0)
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
