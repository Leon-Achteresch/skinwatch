import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import { getPlatform, setConnection } from '@/lib/platform'
import { ServerConnection } from './ServerConnection'
import { SettingsView } from './SettingsView'
import { renderWithBackend } from './testing'

const server = 'skinwatch.example.de'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
})

test('connects the computer to a server and waits for the restart', async () => {
  const { call } = renderWithBackend(<ServerConnection />)
  await userEvent.click(screen.getByRole('button', { name: 'Mit Server verbinden' }))
  const dialog = screen.getByRole('dialog', { name: 'Mit Server verbinden' })
  expect(dialog).toHaveTextContent('startet danach einmal neu')
  expect(dialog).toHaveTextContent('Deine Listen kommen mit')
  expect(screen.getByRole('button', { name: 'Verbinden und neu starten' })).toBeDisabled()

  const link = `https://${server}/#pair=ABCD-EFGH-JKMN`
  await userEvent.type(screen.getByRole('textbox', { name: 'Link vom Server' }), link)
  expect(dialog).toHaveTextContent(`Verbindet dich mit ${server}`)
  await userEvent.click(screen.getByRole('button', { name: 'Verbinden und neu starten' }))
  expect(await screen.findByRole('button', { name: 'Skinwatch startet neu' })).toBeDisabled()
  expect(call).toHaveBeenCalledWith('connection_open', { link, deviceName: 'Mac' })
  expect(getPlatform().mode).toBe('local')
})

test('disconnects only after a confirmation', async () => {
  setConnection({ device: 'mac', mode: 'remote', server, online: true })
  const { call } = renderWithBackend(<ServerConnection />)
  expect(screen.getByRole('status')).toHaveTextContent('Verbunden')
  await userEvent.click(screen.getByRole('button', { name: 'Verbindung trennen' }))
  expect(screen.getByRole('dialog')).toHaveTextContent('zeigt wieder die Listen von diesem Computer')
  expect(call).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Trennen und neu starten' }))
  await waitFor(() => expect(call).toHaveBeenCalledWith('connection_close', undefined))
})

test('lets a phone leave its server without a restart', async () => {
  setConnection({ device: 'ios', mode: 'remote', server, online: true })
  renderWithBackend(<ServerConnection />, {
    connection_close: async () => ({ device: 'ios', mode: 'none', server: null, online: false }),
  })
  await userEvent.click(screen.getByRole('button', { name: 'Verbindung trennen' }))
  await userEvent.click(screen.getByRole('button', { name: 'Trennen' }))
  await waitFor(() => expect(getPlatform().mode).toBe('none'))
})

test('keeps the way out of a dead server when nothing else loads', async () => {
  setConnection({ device: 'mac', mode: 'remote', server, online: true })
  renderWithBackend(<SettingsView />, { get_state: () => Promise.reject({ code: 'offline', message: 'Nicht erreichbar.' }) })
  expect(await screen.findByText('Einstellungen nicht geladen')).toBeInTheDocument()
  expect(screen.getByText(server)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Verbindung trennen' })).toBeEnabled()
})
