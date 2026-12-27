import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { KeySection } from '@/features/markets/KeySection'
import { createMockBackend } from '@/lib/mock'
import type { PhoneStatus } from '@/lib/phone'
import { type ConnectionStatus, setConnection } from '@/lib/platform'
import { PhoneAccess } from './PhoneAccess'
import { SettingsView } from './SettingsView'
import { SteamConnect } from './SteamConnect'
import { renderWithBackend } from './testing'

const HOME: ConnectionStatus = { device: 'browser', mode: 'remote', server: null, online: true }
const REMOTE: ConnectionStatus = { device: 'mac', mode: 'remote', server: 'skinwatch.example.de', online: true }
const device = (id: string, name: string) => ({ id, name, createdAt: 0, lastSeenAt: Date.now() })

test('shows the code right after switching on and reports the connected phone', async () => {
  let status: PhoneStatus = { enabled: false, url: null, devices: [] }
  renderWithBackend(<PhoneAccess />, {
    phone_status: async () => status,
    phone_set_enabled: async ({ enabled }) => (status = { ...status, enabled, url: 'http://192.168.178.20:47800' }),
    phone_create_pairing: async () => ({
      url: 'http://192.168.178.20:47800/#pair=ABCD-EFGH-JKMN',
      qrSvg: '<svg onload="alert(1)"/>',
      expiresAt: Date.now() + 299_500,
    }),
  })
  await userEvent.click(await screen.findByRole('switch', { name: 'Handy verbinden' }))
  const code = await screen.findByRole('img', { name: 'QR-Code zum Verbinden' })
  expect(code).toHaveAttribute('src', `data:image/svg+xml,${encodeURIComponent('<svg onload="alert(1)"/>')}`)
  expect(screen.getByText('http://192.168.178.20:47800/#pair=ABCD-EFGH-JKMN')).toBeInTheDocument()
  expect(screen.getByText(/^Noch (5:00|4:59) Minuten gültig$/)).toBeInTheDocument()

  status = { ...status, devices: [device('b2', 'Mein Handy')] }
  expect(await screen.findByText('Mein Handy ist verbunden', {}, { timeout: 4_000 })).toBeInTheDocument()
  expect(screen.queryByRole('img', { name: 'QR-Code zum Verbinden' })).not.toBeInTheDocument()
})

test('offers a new code when the old one has expired', async () => {
  const create = vi.fn(async () => ({ url: 'http://192.168.178.20:47800/#pair=ABCD', qrSvg: '<svg/>', expiresAt: Date.now() - 1 }))
  renderWithBackend(<PhoneAccess />, { phone_create_pairing: create })
  await userEvent.click(await screen.findByRole('button', { name: 'Weiteres Handy verbinden' }))
  expect(await screen.findByText('Der Code ist abgelaufen.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Neuer Code' }))
  expect(create).toHaveBeenCalledTimes(2)
})

test('removes a device and says honestly what the connection is', async () => {
  const { mock } = renderWithBackend(<PhoneAccess />)
  const list = await screen.findByRole('list', { name: 'Verbundene Geräte' })
  expect(screen.getByText(/nicht verschlüsselt/)).toHaveTextContent('wenn dieser Computer an ist')
  await userEvent.click(within(list).getByRole('button', { name: 'iPhone entfernen' }))
  expect((await mock.call('phone_status')).devices).toHaveLength(1)
  await userEvent.click(within(list).getByRole('button', { name: 'Entfernen' }))
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Verbundene Geräte' })).not.toBeInTheDocument())
  expect((await mock.call('phone_status')).devices).toEqual([])
})

test('says when the computer has no network and when switching fails', async () => {
  renderWithBackend(<PhoneAccess />, {
    phone_status: async () => ({ enabled: true, url: null, devices: [] }),
    phone_set_enabled: () => Promise.reject({ code: 'bind', message: 'Anschluss belegt' }),
  })
  expect(await screen.findByText(/Kein WLAN gefunden/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('switch', { name: 'Handy verbinden' }))
  expect(await screen.findByText('Nicht gespeichert: Anschluss belegt')).toBeInTheDocument()
  expect(screen.getByRole('switch', { name: 'Handy verbinden' })).toBeChecked()
})

test('hides everything on the phone that only the computer can do', async () => {
  setConnection(HOME)
  const { call } = renderWithBackend(
    <>
      <SettingsView />
      <SteamConnect />
    </>,
  )
  expect(await screen.findByRole('radio', { name: '30' })).toBeInTheDocument()
  expect(screen.queryByText('Mitteilungen')).not.toBeInTheDocument()
  expect(screen.queryByRole('switch', { name: 'Beim Anmelden starten' })).not.toBeInTheDocument()
  expect(screen.queryByRole('switch', { name: 'Handy verbinden' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Mit Steam anmelden' })).not.toBeInTheDocument()
  expect(screen.getByText(/Die Anmeldung mit Steam geht nur in der App/)).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Profil-Link, Name oder SteamID64' })).toBeInTheDocument()
  expect(call.mock.calls.map(([name]) => name)).not.toContain('phone_status')
})

test('shows no key field on the phone', async () => {
  setConnection(HOME)
  const { markets } = await createMockBackend().call('get_state')
  const market = markets.find(({ info }) => info.access === 'requiresKey')!
  renderWithBackend(<KeySection market={market} />)
  expect(screen.getByText(/Ändern geht nur am Computer/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument()
})

test('lists the devices of the server, marks this one and asks before removing another', async () => {
  setConnection(REMOTE)
  const { call } = renderWithBackend(<PhoneAccess />, {
    phone_status: async () => ({
      enabled: true,
      url: 'https://skinwatch.example.de',
      devices: [{ ...device('b1', 'MacBook'), current: true }, device('b2', 'iPhone')],
    }),
  })
  const list = await screen.findByRole('list', { name: 'Verbundene Geräte' })
  expect(within(list).getByText('Dieses Gerät').closest('li')).toHaveTextContent('MacBook')
  expect(within(list).queryByRole('button', { name: 'MacBook entfernen' })).not.toBeInTheDocument()
  expect(screen.queryByRole('switch')).not.toBeInTheDocument()

  await userEvent.click(within(list).getByRole('button', { name: 'iPhone entfernen' }))
  await userEvent.click(within(list).getByRole('button', { name: 'Abbrechen' }))
  expect(call).not.toHaveBeenCalledWith('phone_revoke', expect.anything())
  await userEvent.click(within(list).getByRole('button', { name: 'iPhone entfernen' }))
  await userEvent.click(within(list).getByRole('button', { name: 'Entfernen' }))
  expect(call).toHaveBeenCalledWith('phone_revoke', { id: 'b2' })
})

test('shows a code and a link for another device of the server', async () => {
  setConnection(REMOTE)
  const user = userEvent.setup()
  renderWithBackend(<PhoneAccess />)
  await user.click(await screen.findByRole('button', { name: 'iPhone hinzufügen' }))
  expect(await screen.findByRole('img', { name: 'QR-Code zum Verbinden' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Link kopieren' }))
  expect(await screen.findByText('Link kopiert')).toBeInTheDocument()
  expect(await navigator.clipboard.readText()).toMatch(/#pair=/)
})
