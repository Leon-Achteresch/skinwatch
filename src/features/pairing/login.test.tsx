import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { type ConnectionStatus, getPlatform, setConnection } from '@/lib/platform'
import { ConnectScreen } from './ConnectScreen'
import { LoginForm } from './LoginForm'
import { PairingGate } from './PairingGate'
import { copiedText } from './useCopiedLists'

const preset = vi.hoisted(() => ({ server: '' }))
vi.mock('@/lib/platform', async (load) => ({
  ...(await load<typeof import('@/lib/platform')>()),
  get DEFAULT_SERVER() {
    return preset.server
  },
}))

const phone: ConnectionStatus = { device: 'ios', mode: 'none', server: null, online: true }
const submit = () => screen.getByRole('button', { name: 'Anmelden' })

async function fill(password: string) {
  await userEvent.type(screen.getByRole('textbox', { name: 'E-Mail' }), ' ich@example.org ')
  await userEvent.type(screen.getByLabelText('Passwort'), password)
}

beforeEach(() => setConnection(phone))
afterEach(() => {
  preset.server = ''
  history.replaceState(null, '', '/')
})

test('signs a phone in, after a wrong password too, and keeps the password nowhere', async () => {
  const { call, client } = renderWithBackend(<ConnectScreen />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Server' }), 'skinwatch.example.de')
  expect(submit()).toBeDisabled()
  await fill('falsch')
  await userEvent.click(submit())
  expect(await screen.findByRole('alert')).toHaveTextContent('E-Mail oder Passwort stimmt nicht.')
  expect(screen.getByLabelText('Passwort')).toBeInvalid()

  await userEvent.clear(screen.getByLabelText('Passwort'))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.type(screen.getByLabelText('Passwort'), 'streng geheim{Enter}')
  await waitFor(() => expect(getPlatform().mode).toBe('remote'))
  expect(call).toHaveBeenLastCalledWith('connection_login', {
    server: 'skinwatch.example.de',
    email: 'ich@example.org',
    password: 'streng geheim',
    deviceName: 'iPhone',
  })
  const kept = [client.getMutationCache().getAll(), client.getQueryCache().getAll()].flat().map(({ state }) => state)
  expect(JSON.stringify(kept)).not.toContain('geheim')
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain('geheim')
})

test('uses the built-in server and lets it be changed', async () => {
  preset.server = 'https://skinwatch.example.de'
  const { call } = renderWithBackend(<LoginForm />)
  expect(screen.queryByRole('textbox', { name: 'Server' })).not.toBeInTheDocument()
  expect(screen.getByText('skinwatch.example.de')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Ändern' }))
  const server = screen.getByRole('textbox', { name: 'Server' })
  expect(server).toHaveValue('https://skinwatch.example.de')
  await userEvent.clear(server)
  await userEvent.type(server, 'neu.example')
  await fill('geheim')
  await userEvent.click(submit())
  await waitFor(() => expect(call).toHaveBeenLastCalledWith('connection_login', expect.objectContaining({ server: 'neu.example' })))
})

test('waits for the restart on a computer', async () => {
  setConnection({ ...phone, device: 'mac', mode: 'local' })
  preset.server = 'skinwatch.example.de'
  renderWithBackend(<LoginForm />)
  await fill('geheim{Enter}')
  expect(await screen.findByRole('button', { name: 'Skinwatch startet neu' })).toBeDisabled()
  expect(getPlatform().mode).toBe('local')
})

test('never asks for a server in the browser', () => {
  setConnection({ ...phone, device: 'browser', mode: 'remote' })
  preset.server = 'skinwatch.example.de'
  renderWithBackend(<LoginForm />)
  expect(screen.queryByRole('textbox', { name: 'Server' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Ändern' })).not.toBeInTheDocument()
})

test('tells once what was copied to the server', async () => {
  history.replaceState(null, '', '/?copied')
  setConnection({ ...phone, device: 'mac', mode: 'remote', server: 'skinwatch.example.de' })
  renderWithBackend(<PairingGate initialCode={null}>App</PairingGate>)
  expect(await screen.findAllByText('12 Einträge und 2 Loadouts von diesem Computer sind jetzt auch auf dem Server.')).toHaveLength(1)
  expect(copiedText({ entries: 1, loadouts: 0, missed: 0 })).toBe('1 Eintrag von diesem Computer ist jetzt auch auf dem Server.')
  expect(copiedText({ entries: 0, loadouts: 1, missed: 0 })).toBe('1 Loadout von diesem Computer ist jetzt auch auf dem Server.')
  expect(copiedText({ entries: 0, loadouts: 0, missed: 2 })).toBe('2 Teile kennt der Server nicht. Sie bleiben nur auf diesem Computer.')
})
