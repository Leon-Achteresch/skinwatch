import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { LoginGate } from '@/features/login/LoginGate'
import { getPlatform, setConnection } from '@/lib/platform'
import { Account } from './Account'
import { SettingsView } from './SettingsView'
import { renderWithBackend } from './testing'

afterEach(() => history.replaceState(null, '', '/'))

test('shows who is signed in and signs out only after a confirmation', async () => {
  const { call } = renderWithBackend(
    <LoginGate login="Anmeldung">
      <Account />
    </LoginGate>,
  )
  expect(await screen.findByText('ich@example.org')).toBeInTheDocument()
  expect(screen.getByText('Angemeldet')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Abmelden' }))
  const dialog = screen.getByRole('dialog', { name: 'Abmelden' })
  expect(dialog).toHaveTextContent('Deine Listen bleiben in deinem Konto. Dieser Mac liefert dann keine Preise mehr.')
  expect(call).not.toHaveBeenCalledWith('connection_close', undefined)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Abmelden' }))
  expect(await screen.findByText('Anmeldung')).toBeInTheDocument()
  expect(getPlatform().mode).toBe('none')
})

test('promises nothing about delivered prices to anyone but the operator', async () => {
  history.replaceState(null, '', '/?gast')
  const { client } = renderWithBackend(<Account />)
  await waitFor(() => expect(client.getQueryData(['state'])).toMatchObject({ isOwner: false }))
  await userEvent.click(screen.getByRole('button', { name: 'Abmelden' }))
  expect(within(screen.getByRole('dialog', { name: 'Abmelden' })).getByText(/^Deine Listen/)).toHaveTextContent(
    /^Deine Listen bleiben in deinem Konto\.$/,
  )
})

test('stays signed in and says so when signing out fails', async () => {
  setConnection({ device: 'browser', mode: 'remote', online: true })
  renderWithBackend(<Account />, { connection_close: () => Promise.reject({ code: 'offline', message: 'Kein Netz.' }) })
  await userEvent.click(screen.getByRole('button', { name: 'Abmelden' }))
  const dialog = screen.getByRole('dialog', { name: 'Abmelden' })
  expect(dialog).not.toHaveTextContent('liefert')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Abmelden' }))
  expect(await screen.findByText('Nicht abgemeldet: Kein Netz.')).toBeInTheDocument()
  expect(getPlatform().mode).toBe('remote')
})

test('signs another device out after a confirmation, but never lists this one', async () => {
  const { call } = renderWithBackend(<Account />)
  const others = await screen.findByRole('list', { name: 'Andere angemeldete Geräte' })
  expect(within(others).getAllByRole('listitem')).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: 'iPhone abmelden' }))
  expect(call).not.toHaveBeenCalledWith('remove_device', expect.anything())
  await userEvent.click(within(others).getByRole('button', { name: 'Abmelden' }))
  expect(await screen.findByText('iPhone ist abgemeldet')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('remove_device', { id: 'b2' })
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Andere angemeldete Geräte' })).not.toBeInTheDocument())
})

test('tells on a computer how to open it on the phone', async () => {
  const user = userEvent.setup()
  renderWithBackend(<Account />)
  expect(await screen.findByText('Öffne skinwatch.example.de und melde dich an')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Adresse kopieren' }))
  expect(await screen.findByText('Adresse kopiert')).toBeInTheDocument()
  expect(await navigator.clipboard.readText()).toBe('https://skinwatch.example.de')

  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('verboten'))
  await user.click(screen.getByRole('button', { name: 'Adresse kopieren' }))
  expect(await screen.findByText('Nicht kopiert. Tipp die Adresse am Handy selbst ein.')).toBeInTheDocument()
})

test('keeps the way out when the server is gone and nothing else loads', async () => {
  const gone = () => Promise.reject({ code: 'offline', message: 'Nicht erreichbar.' })
  renderWithBackend(<SettingsView />, { get_state: gone, get_account: gone })
  expect(await screen.findByText('Einstellungen nicht geladen')).toBeInTheDocument()
  expect(screen.getByText('Dein Konto')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Abmelden' })).toBeEnabled()
})
