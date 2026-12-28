import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'
import type { AppState } from '@/bindings/AppState'
import type { Settings } from '@/bindings/Settings'
import { createMockBackend } from '@/lib/mock'
import { type ConnectionStatus, setConnection } from '@/lib/platform'
import { SettingsView } from './SettingsView'
import { renderWithBackend } from './testing'

afterEach(() => history.replaceState(null, '', '/'))

const headings = () => screen.getAllByRole('heading').map(({ textContent }) => textContent)

async function openAs(device: ConnectionStatus['device'], address: string, overrides: Parameters<typeof renderWithBackend>[1] = {}) {
  history.replaceState(null, '', address)
  setConnection({ device, mode: 'remote', online: true })
  const { call } = renderWithBackend(<SettingsView />, overrides)
  await screen.findByText('Beispielspieler')
  return call.mock.calls.map(([name]) => name)
}

test('the operator sets the rhythm, the service and reads where the keys are', async () => {
  expect(await openAs('mac', '/')).toContain('service_status')
  expect(headings()).toEqual(['Steam', 'Aktualisierung', 'Konto', 'Dienst', 'Datenschutz'])
  expect(screen.getByRole('radiogroup', { name: 'Preise laden alle (Minuten)' })).toBeInTheDocument()
  expect(screen.getByText('Nur auf deinem Server und deinen Geräten')).toBeInTheDocument()
  expect(screen.getByText('API-Schlüssel')).toBeInTheDocument()
})

test('a server from before the accounts belongs to the operator', async () => {
  const older: Partial<AppState> = await createMockBackend().call('get_state')
  delete older.isOwner
  await openAs('mac', '/', { get_state: async () => older as AppState })
  expect(headings()).toEqual(['Steam', 'Aktualisierung', 'Konto', 'Dienst', 'Datenschutz'])
})

test.each([
  ['mac', ['Steam', 'App', 'Konto', 'Datenschutz']],
  ['ios', ['Steam', 'App', 'Konto', 'Datenschutz']],
  ['browser', ['Steam', 'Konto', 'Datenschutz']],
] as const)('any other account on %s sees nothing that only the operator can do', async (device, sections) => {
  expect(await openAs(device, '/?gast')).not.toContain('service_status')
  expect(headings()).toEqual(sections)
  expect(screen.queryByText('Preise laden')).not.toBeInTheDocument()
  expect(screen.getByText('Nur auf dem Skinwatch-Server und deinen Geräten')).toBeInTheDocument()
  expect(document.body).not.toHaveTextContent(/Schlüssel|deinem Server|liefert/)
})

test('saves a change at once and keeps the other settings', async () => {
  const { mock } = renderWithBackend(<SettingsView />)
  await userEvent.click(await screen.findByRole('radio', { name: '30' }))
  await userEvent.click(screen.getByRole('switch', { name: 'Mitteilungen' }))
  await waitFor(async () => {
    const { settings } = await mock.call('get_state')
    expect(settings).toMatchObject({ refreshMinutes: 30, notifications: false, onboardingDone: true })
  })
  expect(screen.getByRole('radio', { name: '30' })).toBeChecked()
})

test('shows the change immediately and rolls back when saving fails', async () => {
  let abort: (error: unknown) => void = () => undefined
  renderWithBackend(<SettingsView />, {
    update_settings: () =>
      new Promise<Settings>((_, reject) => {
        abort = reject
      }),
  })
  const autostart = await screen.findByRole('switch', { name: 'Beim Anmelden starten' })
  await userEvent.click(autostart)
  expect(autostart).toBeChecked()
  abort({ code: 'io', message: 'Speicher voll' })
  expect(await screen.findByRole('alert')).toHaveTextContent('Nicht gespeichert: Speicher voll')
  await waitFor(() => expect(autostart).not.toBeChecked())
})

test('disconnects Steam, forgets the inventory and offers the connection again', async () => {
  const { client } = renderWithBackend(<SettingsView />)
  client.setQueryData(['inventory'], { items: [] })
  await userEvent.click(await screen.findByRole('button', { name: 'Trennen' }))
  expect(await screen.findByRole('button', { name: 'Mit Steam anmelden' })).toBeInTheDocument()
  await waitFor(() => expect(client.getQueryData(['inventory'])).toBeUndefined())
})

test('offers a retry when the state cannot be loaded', async () => {
  renderWithBackend(<SettingsView />, { get_state: () => Promise.reject({ code: 'io', message: 'Datenbank gesperrt' }) })
  expect(await screen.findByText('Datenbank gesperrt')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Neu laden' })).toBeEnabled()
})
