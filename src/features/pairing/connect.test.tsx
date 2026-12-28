import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { type ConnectionStatus, setConnection, setUnpaired } from '@/lib/platform'
import { useAppState } from '@/lib/queries'
import { PairingGate } from './PairingGate'
import { appLink, serverOf } from './pairingCode'

const LINK = 'https://skinwatch.example.de/#pair=ABCD-EFGH-JKMN'
const status = (patch: Partial<ConnectionStatus>): ConnectionStatus => ({
  device: 'ios',
  mode: 'remote',
  server: 'skinwatch.example.de',
  online: true,
  ...patch,
})

function Content() {
  const { data } = useAppState()
  return <p>App {data?.account?.name}</p>
}
const renderGate = (overrides?: Parameters<typeof renderWithBackend>[1]) =>
  renderWithBackend(
    <PairingGate initialCode={null}>
      <Content />
    </PairingGate>,
    overrides,
  )

const switchToCode = () => userEvent.click(screen.getByRole('button', { name: 'Mit Code koppeln' }))

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
})
afterEach(() => history.replaceState(null, '', '/'))

test('reads the server out of every kind of link', () => {
  expect(serverOf(LINK)).toBe('skinwatch.example.de')
  expect(serverOf(`skinwatch://pair?link=${encodeURIComponent(LINK)}`)).toBe('skinwatch.example.de')
  expect(serverOf('http://192.168.178.20:47800/#pair=ABCD')).toBe('192.168.178.20:47800')
  for (const link of ['', 'skinwatch', 'https://skinwatch.example.de/', 'skinwatch://pair', 'javascript:alert(1)#pair=x']) {
    expect(serverOf(link)).toBeNull()
  }
  expect(serverOf(appLink('ABCD'))).toBe(location.host)
})

test('connects a new phone with the pasted link', async () => {
  setConnection(status({ mode: 'none', server: null, online: false }))
  const { call } = renderGate()
  await switchToCode()
  expect(screen.getByRole('heading', { name: 'Koppel dieses Gerät' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Verbinden' })).toBeDisabled()
  expect(screen.getByRole('textbox', { name: 'Name für dieses Gerät' })).toHaveValue('iPhone')

  const field = screen.getByRole('textbox', { name: 'Link vom Server' })
  await userEvent.type(field, 'https://falsch.example{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('Das ist kein Link von Skinwatch.')
  await userEvent.clear(field)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.type(field, ` ${LINK}{Enter}`)
  expect(await screen.findByText('App Beispielspieler')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('connection_open', { link: LINK, deviceName: 'iPhone' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('says what to do with an expired link', async () => {
  setConnection(status({ mode: 'none', server: null }))
  renderGate({ connection_open: () => Promise.reject({ code: 'invalid_code', message: 'Falsch' }) })
  await switchToCode()
  await userEvent.type(screen.getByRole('textbox', { name: 'Link vom Server' }), `${LINK}{Enter}`)
  expect(await screen.findByRole('alert')).toHaveTextContent('stimmt nicht oder ist abgelaufen.Hol dir einen neuen')
  expect(screen.getByRole('button', { name: 'Verbinden' })).toBeEnabled()
})

test('fills in an opened link but never connects by itself', async () => {
  history.replaceState(null, '', `/?ios&link=${encodeURIComponent(LINK)}`)
  setConnection(status({ mode: 'none', server: null }))
  const { call } = renderGate()
  expect(await screen.findByDisplayValue(LINK)).toBeInTheDocument()
  expect(screen.getByText('skinwatch.example.de')).toBeInTheDocument()
  expect(call).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Verbinden' }))
  expect(await screen.findByText('App Beispielspieler')).toBeInTheDocument()
})

test('asks on a computer before an opened link replaces the server', async () => {
  history.replaceState(null, '', `/?remote&link=${encodeURIComponent('https://neu.example/#pair=ABCD')}`)
  setConnection(status({ device: 'mac' }))
  const { call } = renderGate()
  const dialog = await screen.findByRole('dialog', { name: 'Mit Code koppeln' })
  expect(dialog).toHaveTextContent('Das ersetzt die Verbindung zu skinwatch.example.de.')
  expect(dialog).toHaveTextContent('Verbindet dich mit neu.example')
  expect(call.mock.calls.map(([name]) => name)).not.toContain('connection_open')
  await userEvent.click(screen.getByRole('button', { name: 'Schließen' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('brings a phone back to the connect screen when a call says the pairing is gone', async () => {
  setConnection(status({}))
  let known = false
  const { mock } = renderGate({
    get_state: () => (known ? mock.call('get_state') : Promise.reject({ code: 'unpaired', message: 'Nicht gekoppelt' })),
  })
  expect(await screen.findByRole('heading', { name: 'Melde dieses Gerät neu an' })).toBeInTheDocument()
  known = true
  await switchToCode()
  await userEvent.type(screen.getByRole('textbox', { name: 'Link vom Server' }), `${LINK}{Enter}`)
  expect(await screen.findByText('App Beispielspieler')).toBeInTheDocument()
})

test('gives a computer without pairing two clear ways on', async () => {
  setConnection(status({ device: 'windows' }))
  const { call } = renderGate()
  act(() => setUnpaired(true))
  expect(screen.getByRole('heading', { name: 'Dieses Gerät ist getrennt' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Neu anmelden' }))
  expect(screen.getByRole('dialog', { name: 'Anmelden' })).toHaveTextContent('skinwatch.example.de')
  await switchToCode()
  expect(screen.getByRole('textbox', { name: 'Name für dieses Gerät' })).toHaveValue('Windows-PC')
  await userEvent.click(screen.getByRole('button', { name: 'Schließen' }))
  await userEvent.click(screen.getByRole('button', { name: 'Ohne Server weiter' }))
  expect(await screen.findByRole('button', { name: 'Skinwatch startet neu' })).toBeDisabled()
  expect(call).toHaveBeenCalledWith('connection_close', undefined)
})

test('offers the app on an iPhone in the browser', () => {
  setConnection(status({ device: 'browser' }))
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X)')
  renderWithBackend(<PairingGate initialCode="ABCD-EFGH-JKMN">App</PairingGate>)
  expect(screen.getByRole('link', { name: 'In der App öffnen' })).toHaveAttribute(
    'href',
    `skinwatch://pair?link=${encodeURIComponent(`${location.origin}/#pair=ABCD-EFGH-JKMN`)}`,
  )
  expect(screen.getByRole('button', { name: 'Im Browser verbinden' })).toBeEnabled()
})
