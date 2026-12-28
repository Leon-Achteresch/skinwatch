import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { setConnection } from '@/lib/platform'
import { Service } from './Service'
import { SettingsView } from './SettingsView'
import { renderWithBackend } from './testing'

const fresh = { available: true, active: true, deliveredAt: null, markets: 0 }

test('shows the last delivery and can be paused', async () => {
  const { call } = renderWithBackend(<Service />)
  const toggle = await screen.findByRole('switch', { name: 'Dieser Mac liefert Preise' })
  expect(toggle).toBeChecked()
  expect(screen.getByText(/^Zuletzt vor \d+ Minuten, 38 Seiten in 24 Stunden$/)).toBeInTheDocument()
  await userEvent.click(toggle)
  expect(call).toHaveBeenCalledWith('service_set_active', { active: false })
  expect(await screen.findByText('Pausiert. Dein Server lädt die Preise allein.')).toBeInTheDocument()
  await waitFor(() => expect(toggle).toBeEnabled())
  expect(toggle).not.toBeChecked()
})

test('goes back when the choice cannot be saved', async () => {
  renderWithBackend(<Service />, {
    service_status: async () => fresh,
    service_set_active: () => Promise.reject({ code: 'storage', message: 'Platte voll.' }),
  })
  expect(await screen.findByText('Noch nichts geliefert')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('switch'))
  expect(await screen.findByText('Nicht gespeichert: Platte voll.')).toBeInTheDocument()
  expect(screen.getByRole('switch')).toBeChecked()
})

test('says what to do when it could not start', async () => {
  setConnection({ device: 'windows', mode: 'remote', online: true })
  renderWithBackend(<Service />, { service_status: async () => ({ ...fresh, available: false }) })
  expect(await screen.findByRole('switch', { name: 'Dieser Computer liefert Preise' })).toBeDisabled()
  expect(screen.getByText('Geht gerade nicht. Starte Skinwatch neu.')).toBeInTheDocument()
})

test.each(['ios', 'browser'] as const)('a plain client (%s) has an account but no service', async (device) => {
  setConnection({ device, mode: 'remote', online: true })
  const { call } = renderWithBackend(<SettingsView />)
  expect(await screen.findByText('ich@example.org')).toBeInTheDocument()
  expect(screen.queryByText('Dienst')).not.toBeInTheDocument()
  expect(screen.queryByText('Am Handy öffnen')).not.toBeInTheDocument()
  expect(call.mock.calls.map(([name]) => name)).not.toContain('service_status')
})
