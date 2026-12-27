import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import type { Settings } from '@/bindings/Settings'
import { SettingsView } from './SettingsView'
import { renderWithBackend } from './testing'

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
