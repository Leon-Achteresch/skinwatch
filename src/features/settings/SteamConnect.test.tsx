import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import type { SteamAccount } from '@/bindings/SteamAccount'
import { SteamConnect } from './SteamConnect'
import { renderWithBackend } from './testing'

test('shows the pending login and stays quiet after a cancel', async () => {
  let abort: (error: unknown) => void = () => undefined
  const { call } = renderWithBackend(<SteamConnect />, {
    steam_login: () =>
      new Promise<SteamAccount>((_, reject) => {
        abort = reject
      }),
    steam_cancel_login: async () => {
      abort({ code: 'cancelled', message: 'Anmeldung abgebrochen' })
      return null
    },
  })
  await userEvent.click(screen.getByRole('button', { name: 'Mit Steam anmelden' }))
  expect(screen.getByRole('status')).toHaveTextContent('Warte auf die Anmeldung im Browser')

  await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Mit Steam anmelden' })).toBeEnabled())
  expect(call).toHaveBeenCalledWith('steam_cancel_login', undefined)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('shows why a login failed', async () => {
  renderWithBackend(<SteamConnect />, {
    steam_login: () => Promise.reject({ code: 'timeout', message: 'Die Anmeldung ist abgelaufen.' }),
  })
  await userEvent.click(screen.getByRole('button', { name: 'Mit Steam anmelden' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Die Anmeldung ist abgelaufen.')
})

test('explains an unknown profile and clears the error while typing', async () => {
  const { call } = renderWithBackend(<SteamConnect />)
  const input = screen.getByRole('textbox', { name: 'Profil-Link, Name oder SteamID64' })
  expect(screen.getByRole('button', { name: 'Verbinden' })).toBeDisabled()
  await userEvent.type(input, ' niemand {Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('nicht gefunden')
  expect(call).toHaveBeenCalledWith('steam_set_profile', { input: 'niemand' })
  await userEvent.type(input, 'x')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
