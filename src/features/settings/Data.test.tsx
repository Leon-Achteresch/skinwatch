import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'
import { LoginGate } from '@/features/login/LoginGate'
import { getPlatform } from '@/lib/platform'
import { Data } from './Data'
import { enter, expectKeptNowhere, renderWithBackend } from './testing'

afterEach(() => history.replaceState(null, '', '/'))

test('deletes the account only with the password and a clear yes, then nothing is left', async () => {
  history.replaceState(null, '', '/?gast')
  const { call, client } = renderWithBackend(
    <LoginGate login="Anmeldung">
      <Data />
    </LoginGate>,
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Löschen' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Konto löschen' }))
  expect(dialog.getAllByRole('listitem')).toHaveLength(5)
  const remove = dialog.getByRole('button', { name: 'Endgültig löschen' })
  const password = dialog.getByLabelText('Dein Passwort')

  enter(password, 'falsch')
  expect(remove).toBeDisabled()
  expect(call).not.toHaveBeenCalledWith('delete_account', expect.anything())
  await userEvent.click(dialog.getByRole('switch', { name: 'Ja, alles löschen' }))
  await userEvent.click(remove)
  expect(await dialog.findByRole('alert')).toHaveTextContent('Das Passwort stimmt nicht.')
  expect(password).toBeInvalid()
  expect(getPlatform().mode).toBe('remote')

  localStorage.setItem('skinwatch.last', 'meins')
  enter(password, 'streng geheim')
  await userEvent.click(remove)
  expect(await screen.findByText('Anmeldung')).toBeInTheDocument()
  expect(call).toHaveBeenLastCalledWith('delete_account', { password: 'streng geheim' })
  expect(getPlatform().mode).toBe('none')
  expect(localStorage).toHaveLength(0)
  await waitFor(() => expectKeptNowhere(client, 'geheim'))
})

test('says who can delete the account when the server cannot do it itself', async () => {
  history.replaceState(null, '', '/?gast')
  const { mock } = renderWithBackend(<Data />, { get_account: async () => ({ ...(await mock.call('get_account')), selfService: false }) })
  expect(await screen.findByText(/^Schreib dafür dem Betreiber\./)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Löschen' })).not.toBeInTheDocument()
})

test('the operator cannot delete the account the server belongs to', async () => {
  const { client } = renderWithBackend(<Data />)
  await waitFor(() => expect(client.getQueryData(['account'])).toBeDefined())
  await waitFor(() => expect(client.getQueryData(['state'])).toMatchObject({ isOwner: true }))
  expect(screen.getByRole('button', { name: 'Exportieren' })).toBeInTheDocument()
  expect(screen.queryByText('Konto löschen')).not.toBeInTheDocument()
})

test('takes everything along in one file and says so when that fails', async () => {
  let works = false
  const { call } = renderWithBackend(<Data />, {
    export_account: () => (works ? Promise.resolve(null) : Promise.reject({ code: 'offline', message: 'Kein Netz.' })),
  })
  await userEvent.click(screen.getByRole('button', { name: 'Exportieren' }))
  expect(await screen.findByText('Nicht exportiert: Kein Netz.')).toBeInTheDocument()
  works = true
  await userEvent.click(screen.getByRole('button', { name: 'Exportieren' }))
  expect(await screen.findByText('Die Datei liegt in deinen Downloads')).toBeInTheDocument()
  expect(call).toHaveBeenLastCalledWith('export_account', undefined)
})
