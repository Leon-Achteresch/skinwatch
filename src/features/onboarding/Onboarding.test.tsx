import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import type { Commands } from '@/lib/api'
import { setConnection } from '@/lib/platform'
import { useAppState } from '@/lib/queries'
import { Onboarding } from './Onboarding'

beforeEach(() => history.replaceState(null, '', '/?onboarding&empty'))
afterEach(() => history.replaceState(null, '', '/'))

function Harness() {
  const { data } = useAppState()
  if (!data) return null
  return data.settings.onboardingDone ? <p>Fertig</p> : <Onboarding state={data} />
}

const stayLocal = async () => userEvent.click(await screen.findByRole('button', { name: 'Nur auf diesem Mac nutzen' }))

test('starts on a computer with the login and lets it work alone', async () => {
  const { call } = renderWithBackend(<Harness />)
  expect(await screen.findByRole('heading', { name: 'Melde dich an' })).toBeInTheDocument()
  await stayLocal()
  await userEvent.click(screen.getByRole('button', { name: 'Zurück' }))
  expect(screen.getByRole('heading', { name: 'Melde dich an' })).toBeInTheDocument()
  expect(call.mock.calls.map(([name]) => name)).not.toContain('connection_login')
})

test('runs through all steps without Steam and stores the choices', async () => {
  const { mock } = renderWithBackend(<Harness />)
  await stayLocal()
  await userEvent.click(await screen.findByRole('button', { name: 'Ohne Steam weiter' }))

  await userEvent.type(screen.getByRole('searchbox', { name: 'Skin suchen' }), 'asiimov')
  await userEvent.click(await screen.findByRole('button', { name: 'AWP | Asiimov (Field-Tested) kaufen' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'AWP | Asiimov (Field-Tested) kaufen', pressed: true })).toBeEnabled(),
  )
  expect(await mock.call('list_entries')).toMatchObject([{ side: 'buy', quantity: 1 }])

  await userEvent.click(screen.getByRole('button', { name: 'Weiter' }))
  await userEvent.click(screen.getByRole('radio', { name: '15' }))
  await userEvent.click(screen.getByRole('switch', { name: 'Mitteilungen' }))
  await userEvent.click(screen.getByRole('button', { name: 'Los geht’s' }))
  expect(await screen.findByText('Fertig')).toBeInTheDocument()
  expect((await mock.call('get_state')).settings).toMatchObject({ refreshMinutes: 15, notifications: false, onboardingDone: true })
})

test('promises no notifications on the iPhone', async () => {
  setConnection({ device: 'ios', mode: 'remote', server: 'skinwatch.example.de', online: true })
  renderWithBackend(<Harness />)
  await userEvent.click(await screen.findByRole('button', { name: 'Ohne Steam weiter' }))
  await userEvent.click(screen.getByRole('button', { name: 'Weiter' }))
  expect(screen.getByText('In der App unter „Alarme“, als Mitteilung nur am Computer')).toBeInTheDocument()
  expect(screen.queryByRole('switch', { name: 'Mitteilungen' })).not.toBeInTheDocument()
})

test('does not mention notifications on a web page', async () => {
  setConnection({ device: 'browser', mode: 'remote', server: 'skinwatch.example.de', online: true })
  renderWithBackend(<Harness />)
  await userEvent.click(await screen.findByRole('button', { name: 'Ohne Steam weiter' }))
  await userEvent.click(screen.getByRole('button', { name: 'Weiter' }))
  expect(screen.getByText('Preise laden')).toBeInTheDocument()
  expect(screen.queryByText(/Mitteilung/)).not.toBeInTheDocument()
})

test('connects Steam in the first step', async () => {
  renderWithBackend(<Harness />)
  await stayLocal()
  await userEvent.click(await screen.findByRole('button', { name: 'Mit Steam anmelden' }))
  expect(await screen.findByText('Beispielspieler')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Weiter' })).toBeInTheDocument()
})

test('stays on the last step when saving fails', async () => {
  const update_settings = (): Promise<Commands['update_settings']['result']> =>
    Promise.reject({ code: 'io', message: 'Speicher voll' })
  renderWithBackend(<Harness />, { update_settings })
  await stayLocal()
  await userEvent.click(await screen.findByRole('button', { name: 'Ohne Steam weiter' }))
  await userEvent.click(screen.getByRole('button', { name: 'Weiter' }))
  await userEvent.click(screen.getByRole('button', { name: 'Los geht’s' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Speicher voll')
  expect(screen.getByRole('button', { name: 'Los geht’s' })).toBeEnabled()
})
