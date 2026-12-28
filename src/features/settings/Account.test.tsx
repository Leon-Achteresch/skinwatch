import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { LoginGate } from '@/features/login/LoginGate'
import { getPlatform, setConnection } from '@/lib/platform'
import { Account } from './Account'
import { enter, expectKeptNowhere, renderWithBackend } from './testing'

afterEach(() => history.replaceState(null, '', '/'))

test('shows who is signed in and signs out only after a confirmation', async () => {
  const { call } = renderWithBackend(
    <LoginGate login="Anmeldung">
      <Account />
    </LoginGate>,
  )
  expect(await screen.findByText('ich@example.org')).toBeInTheDocument()
  expect(await screen.findByText('Alex')).toBeInTheDocument()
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

test('changes the e-mail with the password, points at the wrong field and keeps the password nowhere', async () => {
  history.replaceState(null, '', '/?gast')
  const { call, client } = renderWithBackend(<Account />)
  await userEvent.click(await screen.findByRole('button', { name: 'Ändern' }))
  const dialog = within(screen.getByRole('dialog', { name: 'E-Mail ändern' }))
  const email = dialog.getByRole('textbox', { name: 'Neue E-Mail' })
  const password = dialog.getByLabelText('Dein Passwort')
  const submit = dialog.getByRole('button', { name: 'E-Mail ändern' })
  expect(submit).toBeDisabled()

  enter(email, 'vergeben@example.org')
  enter(password, 'falsch')
  await userEvent.click(submit)
  expect(await dialog.findByRole('alert')).toHaveTextContent('Das Passwort stimmt nicht.')
  expect(password).toBeInvalid()
  expect(email).toBeValid()

  enter(password, 'streng geheim')
  await userEvent.click(submit)
  expect(await dialog.findByText('Mit dieser E-Mail gibt es schon ein Konto.')).toBeInTheDocument()
  expect(email).toBeInvalid()

  enter(email, 'neu@example.org')
  await userEvent.type(email, '{Enter}')
  expect(await screen.findByText('neu@example.org')).toBeInTheDocument()
  expect(call).toHaveBeenLastCalledWith('change_email', { email: 'neu@example.org', password: 'streng geheim' })
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'E-Mail ändern' })).not.toBeInTheDocument())
  await waitFor(() => expectKeptNowhere(client, 'geheim'))
})

test('the operator cannot change the e-mail here', async () => {
  renderWithBackend(<Account />)
  expect(await screen.findByText('ich@example.org')).toBeInTheDocument()
  expect(await screen.findByText('Als Betreiber auf dem Server festgelegt')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Ändern' })).not.toBeInTheDocument()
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
