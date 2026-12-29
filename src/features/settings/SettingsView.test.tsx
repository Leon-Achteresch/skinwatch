import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import type { AppState } from '@/bindings/AppState'
import type { Settings } from '@/bindings/Settings'
import { createMockBackend } from '@/lib/mock'
import { type ConnectionStatus, setConnection } from '@/lib/platform'
import { SettingsView } from './SettingsView'
import { renderWithBackend } from './testing'

afterEach(() => {
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})

const goTo = vi.fn()
const sections = () => within(screen.getByRole('navigation', { name: 'Bereiche' })).getAllByRole('button')
const names = () => sections().map(({ textContent }) => textContent)
const labels = () => names().map((name) => name?.replace('Hier fehlt noch etwas', ''))
const open = (name: string) => userEvent.click(sections().find(({ textContent }) => textContent?.startsWith(name))!)

const ALL = ['Konto', 'Sicherheit', 'Steam', 'KI-Zugang', 'Mitteilungen', 'Aussehen', 'App', 'Daten', 'Hilfe', 'Betreiber']

async function openAs(device: ConnectionStatus['device'], address: string, overrides: Parameters<typeof renderWithBackend>[1] = {}) {
  history.replaceState(null, '', address)
  setConnection({ device, mode: 'remote', online: true })
  const backend = renderWithBackend(<SettingsView goTo={goTo} />, overrides)
  await waitFor(() => expect(backend.client.getQueryData(['state'])).toBeDefined())
  return backend
}

test('the operator sets the rhythm, the service and reads where the keys are', async () => {
  await openAs('mac', '/')
  await waitFor(() => expect(labels()).toEqual(ALL))
  await open('App')
  expect(screen.getByRole('radiogroup', { name: 'Preise laden alle (Minuten)' })).toBeInTheDocument()
  expect(await screen.findByRole('switch', { name: 'Dieser Mac liefert Preise' })).toBeInTheDocument()
  await open('Daten')
  expect(screen.getByText('Nur auf deinem Server und deinen Geräten')).toBeInTheDocument()
  expect(screen.getByText('API-Schlüssel')).toBeInTheDocument()
})

test('a server from before the accounts belongs to the operator', async () => {
  const older: Partial<AppState> = await createMockBackend().call('get_state')
  delete older.isOwner
  await openAs('mac', '/', { get_state: async () => older as AppState })
  await waitFor(() => expect(labels()).toEqual(ALL))
})

test.each([
  ['mac', ALL.slice(0, -1)],
  ['ios', ALL.slice(0, -1).filter((name) => name !== 'App')],
  ['browser', ALL.slice(0, -1)],
] as const)('any other account on %s sees nothing that only the operator can do', async (device, allowed) => {
  const { call } = await openAs(device, '/?gast')
  expect(labels()).toEqual(allowed)
  for (const name of allowed) {
    await open(name)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(name)
    expect(document.body).not.toHaveTextContent(/Preise laden|API-Schlüssel|deinem Server|liefert/)
  }
  expect(call.mock.calls.map(([name]) => name)).not.toContain('service_status')
})

test('points at what is still missing until it is done', async () => {
  const { mock, client } = await openAs('mac', '/', { get_legal: async () => ({ operator: 'Erika Muster', hosting: '' }) })
  const marked = () => names().filter((name) => name?.endsWith('Hier fehlt noch etwas'))
  await waitFor(() => expect(marked()).toEqual(['SicherheitHier fehlt noch etwas', 'BetreiberHier fehlt noch etwas']))
  await mock.call('create_recovery_code', { password: 'streng geheim' })
  await client.invalidateQueries({ queryKey: ['account'] })
  await waitFor(() => expect(marked()).toEqual(['BetreiberHier fehlt noch etwas']))
})

test('opens the section it was sent to', async () => {
  renderWithBackend(<SettingsView goTo={goTo} section="data" />)
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Daten')
  expect(screen.getByRole('button', { name: 'Daten' })).toHaveAttribute('aria-current', 'page')
})

test('starts with a list on the phone and comes back to it with the back button of the browser', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 959.98px)', addEventListener: () => undefined, removeEventListener: () => undefined }))
  goTo.mockClear()
  await openAs('browser', '/')
  expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument()
  expect(await screen.findByRole('button', { name: /Konto, Profil und E-Mail$/ })).toBeInTheDocument()

  expect(names()).toEqual([
    'AlexKonto, Profil und E-Mail',
    'SicherheitHier fehlt noch etwas',
    'SteamBeispielspieler',
    'KI-Zugang',
    'MitteilungenAn',
    'AussehenDunkel',
    'App',
    'Daten',
    'Hilfe',
    'Betreiber',
  ])
  await open('Steam')
  expect(goTo).toHaveBeenLastCalledWith('settings', 'steam')
  expect(screen.getByRole('heading', { level: 2, name: 'Steam' })).toHaveFocus()
  expect(screen.queryByRole('navigation', { name: 'Bereiche' })).not.toBeInTheDocument()

  await waitFor(() => expect(history.state).toMatchObject({ depth: 1 }))
  act(() => history.back())
  await waitFor(() => expect(sections()[0]).toHaveTextContent('Konto, Profil und E-Mail'))
  expect(goTo).toHaveBeenLastCalledWith('settings', undefined)

  await open('Daten')
  await userEvent.click(screen.getByRole('button', { name: 'Alle Einstellungen' }))
  expect(sections()).toHaveLength(ALL.length)
})

test('saves a change at once and keeps the other settings', async () => {
  const { mock } = await openAs('mac', '/')
  await open('App')
  await userEvent.click(await screen.findByRole('radio', { name: '30' }))
  expect(screen.getByRole('radio', { name: '30' })).toBeChecked()
  await open('Mitteilungen')
  await userEvent.click(screen.getByRole('switch', { name: 'Mitteilungen erlauben' }))
  await waitFor(async () => {
    const { settings } = await mock.call('get_state')
    expect(settings).toMatchObject({ refreshMinutes: 30, notifications: false, onboardingDone: true })
  })
})

test('shows the change immediately and rolls back when saving fails', async () => {
  let abort: (error: unknown) => void = () => undefined
  await openAs('mac', '/', {
    update_settings: () =>
      new Promise<Settings>((_, reject) => {
        abort = reject
      }),
  })
  await open('App')
  const autostart = await screen.findByRole('switch', { name: 'Beim Anmelden starten' })
  await userEvent.click(autostart)
  expect(autostart).toBeChecked()
  abort({ code: 'io', message: 'Speicher voll' })
  expect(await screen.findByRole('alert')).toHaveTextContent('Nicht gespeichert: Speicher voll')
  await waitFor(() => expect(autostart).not.toBeChecked())
})

test('disconnects Steam, forgets the inventory and offers the connection again', async () => {
  const { client } = await openAs('mac', '/')
  client.setQueryData(['inventory'], { items: [] })
  await open('Steam')
  const skins = await screen.findByRole('button', { name: /^\d+ Skins ?Geladen/ })
  await userEvent.click(skins)
  expect(goTo).toHaveBeenLastCalledWith('inventory')
  await userEvent.click(await screen.findByRole('button', { name: 'Trennen' }))
  expect(await screen.findByRole('button', { name: 'Mit Steam anmelden' })).toBeInTheDocument()
  await waitFor(() => expect(client.getQueryData(['inventory'])).toBeUndefined())
  expect(skins).not.toBeInTheDocument()
})

test('keeps the way out and offers a retry when the server is gone', async () => {
  const gone = () => Promise.reject({ code: 'offline', message: 'Nicht erreichbar.' })
  renderWithBackend(<SettingsView goTo={goTo} />, { get_state: gone, get_account: gone })
  expect(await screen.findByText('Dein Konto')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Abmelden' })).toBeEnabled()
  for (const name of ['Sicherheit', 'Steam', 'Mitteilungen', 'App']) {
    await open(name)
    expect(await screen.findByText('Nicht erreichbar.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Neu laden' })).toBeEnabled()
  }
})
