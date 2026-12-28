import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type Events, setBackend } from '@/lib/api'
import { createMockBackend } from '@/lib/mock'
import { setConnection } from '@/lib/platform'
import { createQueryClient } from '@/lib/queries'
import { PairingGate } from './PairingGate'
import { guessDeviceName, readCode, takePairingCode } from './pairingCode'

const fetchMock = vi.fn<typeof fetch>()
let unpair: () => void = () => undefined

function renderGate(initialCode: string | null) {
  const client = createQueryClient()
  client.setQueryData(['state'], 'alt')
  render(
    <QueryClientProvider client={client}>
      <PairingGate initialCode={initialCode}>
        <p>App</p>
      </PairingGate>
    </QueryClientProvider>,
  )
  return client
}

beforeEach(() => {
  setConnection({ device: 'browser', mode: 'remote', server: null, online: true })
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  const mock = createMockBackend()
  setBackend({
    call: mock.call,
    on: async (name, handler) => {
      if (name === 'unpaired') unpair = () => handler(null as Events[typeof name])
      return () => undefined
    },
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})

test('takes the code out of the address at once', () => {
  history.replaceState(null, '', '/?http#pair=ABCD-EFGH-JKMN')
  expect(takePairingCode()).toBe('ABCD-EFGH-JKMN')
  expect(location.href).toMatch(/\/\?http$/)
  expect(takePairingCode()).toBeNull()
})

test('understands a typed code and a pasted link', () => {
  expect(readCode(' abcd-efgh-jkmn ')).toBe('abcd-efgh-jkmn')
  expect(readCode('http://192.168.178.20:47800/#pair=ABCD-EFGH-JKMN')).toBe('ABCD-EFGH-JKMN')
})

test('suggests a name that fits the device', () => {
  const agent = vi.spyOn(navigator, 'userAgent', 'get')
  agent.mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X)')
  expect(guessDeviceName()).toBe('iPhone')
  agent.mockReturnValue('Mozilla/5.0 (Linux; Android 16) Mobile Safari/537.36')
  expect(guessDeviceName()).toBe('Android-Handy')
  setConnection({ device: 'mac', mode: 'local', server: null, online: true })
  expect(guessDeviceName()).toBe('Mac')
})

test('pairs with the scanned code and the chosen name, then shows the app with fresh data', async () => {
  fetchMock.mockImplementation(async () => Response.json({ id: 'a1' }))
  const client = renderGate('ABCD-EFGH-JKMN')
  const name = screen.getByRole('textbox', { name: 'Name für dieses Gerät' })
  await userEvent.clear(name)
  expect(screen.getByRole('button', { name: 'Verbinden' })).toBeDisabled()
  await userEvent.type(name, 'Mein Handy{Enter}')
  expect(await screen.findByText('App')).toBeInTheDocument()
  expect(fetchMock.mock.lastCall?.[1]?.body).toBe('{"code":"ABCD-EFGH-JKMN","deviceName":"Mein Handy"}')
  expect(client.getQueryData(['state'])).toBeUndefined()
})

test('explains a used or expired code and accepts a new one', async () => {
  fetchMock.mockImplementation(async () => Response.json({ code: 'invalid_code', message: 'Falsch' }, { status: 403 }))
  renderGate('ABCD-EFGH-JKMN')
  await userEvent.click(screen.getByRole('button', { name: 'Verbinden' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('stimmt nicht oder ist abgelaufen')
  expect(screen.getByRole('alert')).toHaveTextContent('am Computer unter Einstellungen einen neuen')
  expect(screen.getByRole('button', { name: 'Verbinden' })).toBeDisabled()

  fetchMock.mockImplementation(async () => Response.json({ id: 'a1' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Oder Code eintippen' }), 'wxyz-1234-5678{Enter}')
  expect(await screen.findByText('App')).toBeInTheDocument()
  expect(fetchMock.mock.lastCall?.[1]?.body).toContain('"code":"wxyz-1234-5678"')
})

test('keeps the code when the server asks to wait or is away', async () => {
  fetchMock.mockImplementation(async () => Response.json({ code: 'locked', message: 'Zu viele Versuche. Warte eine Minute.' }, { status: 429 }))
  renderGate('ABCD-EFGH-JKMN')
  await userEvent.click(screen.getByRole('button', { name: 'Verbinden' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Zu viele Versuche. Warte eine Minute.')
  expect(screen.getByRole('button', { name: 'Verbinden' })).toBeEnabled()
})

test('replaces the app by the pairing screen when the server no longer knows the phone', async () => {
  renderGate(null)
  expect(screen.getByText('App')).toBeInTheDocument()
  await act(async () => undefined)
  act(() => unpair())
  expect(await screen.findByRole('heading', { name: 'Melde dich an' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Mit Code koppeln' }))
  expect(screen.getByRole('heading', { name: 'Verbinde dieses Gerät' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Mit E-Mail anmelden' }))
  expect(screen.getByRole('heading', { name: 'Melde dich an' })).toBeInTheDocument()

  history.replaceState(null, '', '/#pair=ABCD-EFGH-JKMN')
  act(() => void window.dispatchEvent(new HashChangeEvent('hashchange')))
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Dieses Gerät verbinden?' })).toBeInTheDocument())
})

test('shows only the way with a code when the server has no login', async () => {
  history.replaceState(null, '', '/?nologin')
  renderGate(null)
  await act(async () => undefined)
  act(() => unpair())
  expect(await screen.findByRole('heading', { name: 'Verbinde dieses Gerät' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Mit E-Mail anmelden' })).not.toBeInTheDocument()
})
