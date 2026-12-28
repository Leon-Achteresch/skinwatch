import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { AppState } from '@/bindings/AppState'
import { createMockBackend } from '@/lib/mock'
import { setConnection } from '@/lib/platform'
import type { Push } from '@/lib/push'
import { Notifications } from './Notifications'
import { renderWithBackend } from './testing'

const push = vi.hoisted((): Push => ({ problem: null, enabled: false, busy: false, enable: async () => undefined, disable: async () => undefined }))
vi.mock('@/lib/push', () => ({ usePush: () => push }))

beforeEach(() => {
  Object.assign(push, { problem: null, enabled: false, enable: vi.fn(async () => undefined), disable: vi.fn(async () => undefined) })
})
afterEach(() => history.replaceState(null, '', '/'))

const toggle = (name: string) => screen.findByRole('switch', { name })

test('switches single kinds off and on again, and hides them all with the main switch', async () => {
  const { mock } = renderWithBackend(<Notifications show={vi.fn()} />)
  const muted = async () => (await mock.call('get_state')).settings.muted
  await userEvent.click(await toggle('Schnäppchen'))
  await waitFor(async () => expect(await muted()).toEqual(['bargain']))
  await userEvent.click(await toggle('Freie Skins'))
  await waitFor(async () => expect(await muted()).toEqual(['bargain', 'locksOpen']))
  expect(await toggle('Ziele')).toBeChecked()
  expect(await toggle('Schnäppchen')).not.toBeChecked()
  await userEvent.click(await toggle('Schnäppchen'))
  await waitFor(async () => expect(await muted()).toEqual(['locksOpen']))

  await userEvent.click(await toggle('Mitteilungen erlauben'))
  await waitFor(() => expect(screen.queryByRole('switch', { name: 'Ziele' })).not.toBeInTheDocument())
  expect(await muted()).toEqual(['locksOpen'])
})

test('a state kept from before the kinds mutes nothing', async () => {
  const older = await createMockBackend().call('get_state')
  delete (older.settings as Partial<AppState['settings']>).muted
  renderWithBackend(<Notifications show={vi.fn()} />, { get_state: async () => older })
  expect(await toggle('Ziele')).toBeChecked()
  expect(await toggle('Schnäppchen')).toBeChecked()
  expect(await toggle('Freie Skins')).toBeChecked()
})

test('turns on for this browser, says why it did not work and sends a test', async () => {
  setConnection({ device: 'browser', mode: 'remote', online: true })
  push.enable = vi.fn(() => Promise.reject({ code: 'push_failed', message: 'Geht gerade nicht.' }))
  const { call } = renderWithBackend(<Notifications show={vi.fn()} />)
  await userEvent.click(await toggle('Hier Bescheid geben'))
  expect(await screen.findByText('Geht gerade nicht.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Testen' })).not.toBeInTheDocument()

  push.enabled = true
  await userEvent.click(await toggle('Schnäppchen'))
  await userEvent.click(await screen.findByRole('button', { name: 'Testen' }))
  expect(await screen.findByText('Ist unterwegs')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('push_test', undefined)
  await userEvent.click(await toggle('Hier Bescheid geben'))
  expect(push.disable).toHaveBeenCalledOnce()
})

test.each([
  ['unsupported', 'Geht in diesem Browser nicht'],
  ['install', 'Dafür fehlt noch ein Schritt'],
  ['denied', 'Im Browser gesperrt'],
] as const)('explains what to do when the browser says %s', async (problem, text) => {
  setConnection({ device: 'browser', mode: 'remote', online: true })
  push.problem = problem
  const show = vi.fn()
  renderWithBackend(<Notifications show={show} />)
  expect(await screen.findByText(text)).toBeInTheDocument()
  expect(screen.queryByRole('switch', { name: 'Hier Bescheid geben' })).not.toBeInTheDocument()
  const help = screen.queryByRole('button', { name: 'So geht’s' })
  if (problem !== 'install') return expect(help).not.toBeInTheDocument()
  await userEvent.click(help!)
  expect(show).toHaveBeenCalledWith('app')
})
