import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import type { Account } from '@/lib/api'
import { setConnection } from '@/lib/platform'
import { Security } from './Security'
import { enter, expectKeptNowhere, renderWithBackend } from './testing'

afterEach(() => {
  vi.restoreAllMocks()
  history.replaceState(null, '', '/')
})

const dialogNamed = (name: string) => within(screen.getByRole('dialog', { name }))
const devices = () => within(screen.getByRole('list', { name: 'Angemeldete Geräte' })).getAllByRole('listitem')

test('changes the password, points at the wrong field and keeps both passwords nowhere', async () => {
  const { call, client } = renderWithBackend(<Security />)
  await userEvent.click(await screen.findByRole('button', { name: 'Ändern' }))
  const dialog = dialogNamed('Passwort ändern')
  const current = dialog.getByLabelText('Jetziges Passwort')
  const next = dialog.getByLabelText('Neues Passwort')
  const submit = dialog.getByRole('button', { name: 'Passwort ändern' })
  expect(current).toHaveAttribute('autocomplete', 'current-password')
  expect(next).toHaveAttribute('autocomplete', 'new-password')

  enter(current, 'falsch')
  enter(next, 'geheim!')
  await userEvent.type(next, '{Enter}')
  expect(submit).toBeDisabled()
  expect(call).not.toHaveBeenCalledWith('change_password', expect.anything())

  enter(next, 'geheim!!')
  await userEvent.click(submit)
  expect(await dialog.findByRole('alert')).toHaveTextContent('Das Passwort stimmt nicht.')
  expect(current).toBeInvalid()
  expect(next).toBeValid()

  enter(current, 'altes geheim')
  await userEvent.click(submit)
  expect(await screen.findByText('Passwort geändert, andere Geräte sind abgemeldet')).toBeInTheDocument()
  expect(call).toHaveBeenLastCalledWith('change_password', { current: 'altes geheim', next: 'geheim!!', signOutOthers: true })
  expect(devices()).toHaveLength(1)
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Passwort ändern' })).not.toBeInTheDocument())
  await waitFor(() => expectKeptNowhere(client, 'geheim'))
})

test('leaves the other devices signed in when asked to', async () => {
  const { call } = renderWithBackend(<Security />)
  await userEvent.click(await screen.findByRole('button', { name: 'Ändern' }))
  const dialog = dialogNamed('Passwort ändern')
  await userEvent.click(dialog.getByRole('switch', { name: 'Andere Geräte abmelden' }))
  enter(dialog.getByLabelText('Jetziges Passwort'), 'altes geheim')
  enter(dialog.getByLabelText('Neues Passwort'), 'neues geheim')
  await userEvent.click(dialog.getByRole('button', { name: 'Passwort ändern' }))
  expect(await screen.findByText('Passwort geändert')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('change_password', { current: 'altes geheim', next: 'neues geheim', signOutOthers: false })
  expect(devices()).toHaveLength(2)
})

test('says that a password changed everywhere ends the recovery code', async () => {
  const { mock } = renderWithBackend(<Security />)
  await mock.call('create_recovery_code', { password: 'altes geheim' })
  await userEvent.click(await screen.findByRole('button', { name: 'Ändern' }))
  const dialog = dialogNamed('Passwort ändern')
  const warning = () => dialog.queryByText(/^Dein Wiederherstellungscode gilt danach nicht mehr/)
  await waitFor(() => expect(warning()).toBeInTheDocument())
  await userEvent.click(dialog.getByRole('switch', { name: 'Andere Geräte abmelden' }))
  expect(warning()).not.toBeInTheDocument()
  await userEvent.click(dialog.getByRole('switch', { name: 'Andere Geräte abmelden' }))
  enter(dialog.getByLabelText('Jetziges Passwort'), 'altes geheim')
  enter(dialog.getByLabelText('Neues Passwort'), 'neues geheim')
  await userEvent.click(dialog.getByRole('button', { name: 'Passwort ändern' }))
  expect(await screen.findByText(/^Fehlt noch\./)).toBeInTheDocument()
})

test('creates a recovery code, shows it once and keeps neither code nor password', async () => {
  const user = userEvent.setup()
  setConnection({ device: 'browser', mode: 'remote', online: true })
  const files: Blob[] = []
  URL.createObjectURL = (file: Blob) => `blob:${files.push(file)}`
  const link = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  const { client } = renderWithBackend(<Security />)
  expect(await screen.findByText(/^Fehlt noch\./)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Erstellen' }))
  const dialog = dialogNamed('Wiederherstellungscode')
  const submit = dialog.getByRole('button', { name: 'Code erstellen' })
  enter(dialog.getByLabelText('Dein Passwort'), 'falsch')
  await user.click(submit)
  expect(await dialog.findByRole('alert')).toHaveTextContent('Das Passwort stimmt nicht.')
  enter(dialog.getByLabelText('Dein Passwort'), 'streng geheim')
  await user.click(submit)

  expect(await dialog.findByRole('status')).toHaveTextContent('Wir zeigen ihn nur einmal.')
  for (const part of ['K7QF', '2M9X', 'R4TB', '8WHC']) expect(dialog.getByText(part)).toBeInTheDocument()
  expect(dialog.getByRole('button', { name: 'Kopieren' })).toHaveFocus()
  await user.click(dialog.getByRole('button', { name: 'Kopieren' }))
  expect(await dialog.findByRole('button', { name: 'Kopiert' })).toBeInTheDocument()
  expect(await navigator.clipboard.readText()).toBe('K7QF-2M9X-R4TB-8WHC')
  await user.click(dialog.getByRole('button', { name: 'Als Datei speichern' }))
  expect(link).toHaveBeenCalledOnce()
  expect(await files[0]!.text()).toContain('K7QF-2M9X-R4TB-8WHC')
  expect(await files[0]!.text()).not.toContain('ich@example.org')

  await user.click(dialog.getByRole('button', { name: 'Fertig' }))
  expect(await screen.findByText(/^Erstellt am \d/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Erneuern' })).toBeInTheDocument()
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Wiederherstellungscode' })).not.toBeInTheDocument())
  expect(document.body).not.toHaveTextContent('K7QF')
  await waitFor(() => expectKeptNowhere(client, 'geheim'))
  expectKeptNowhere(client, 'K7QF')
})

test('offers no recovery code on a server that cannot reset passwords, nor for an account kept from before', async () => {
  const { mock } = renderWithBackend(<Security />, {
    get_account: async () => {
      const { selfService, recoveryAt, ...older } = await mock.call('get_account')
      return older as Account
    },
  })
  expect(await screen.findByRole('button', { name: 'Ändern' })).toBeInTheDocument()
  expect(screen.queryByText('Wiederherstellungscode')).not.toBeInTheDocument()
})

test('lists this device first and signs another one out after a confirmation', async () => {
  const { call } = renderWithBackend(<Security />)
  await screen.findByRole('list', { name: 'Angemeldete Geräte' })
  const [here, other] = devices()
  expect(here).toHaveTextContent('Dieses Gerät')
  expect(within(here!).queryByRole('button')).not.toBeInTheDocument()
  await userEvent.click(within(other!).getByRole('button', { name: 'iPhone abmelden' }))
  expect(call).not.toHaveBeenCalledWith('remove_device', expect.anything())
  await userEvent.click(within(other!).getByRole('button', { name: 'Abmelden' }))
  expect(await screen.findByText('iPhone ist abgemeldet')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('remove_device', { id: 'b2' })
  await waitFor(() => expect(devices()).toHaveLength(1))
  expect(screen.queryByRole('button', { name: 'Überall sonst abmelden' })).not.toBeInTheDocument()
})

test('leaves an AI out of the devices but says that it goes too', async () => {
  const { mock, client } = renderWithBackend(<Security />)
  await screen.findByRole('list', { name: 'Angemeldete Geräte' })
  await mock.call('create_ai_key', { name: 'Claude Code' })
  await client.invalidateQueries({ queryKey: ['account'] })
  expect(await screen.findByText(/Auch deine KI wird getrennt/)).toBeInTheDocument()
  expect(devices()).toHaveLength(2)
})

test('signs out everywhere else, and says so when it fails', async () => {
  let works = false
  const { mock } = renderWithBackend(<Security />, {
    sign_out_others: () => (works ? mock.call('sign_out_others') : Promise.reject({ code: 'offline', message: 'Kein Netz.' })),
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Überall sonst abmelden' }))
  await userEvent.click(screen.getByRole('button', { name: 'Abmelden' }))
  expect(await screen.findByText('Nicht abgemeldet: Kein Netz.')).toBeInTheDocument()
  expect(devices()).toHaveLength(2)
  works = true
  await userEvent.click(screen.getByRole('button', { name: 'Abmelden' }))
  expect(await screen.findByText('Alle anderen Geräte sind abgemeldet')).toBeInTheDocument()
  await waitFor(() => expect(devices()).toHaveLength(1))
})
