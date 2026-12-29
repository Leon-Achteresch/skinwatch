import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { Ai } from './Ai'
import { AI_CLIENTS } from './aiClients'
import { expectKeptNowhere, renderWithBackend } from './testing'

const TOKEN = /skinwatch_[0-9a-f]{64}/
const connected = () => within(screen.getByRole('list', { name: 'Verbundene KIs' })).getAllByRole('listitem')

test('connects an assistant, shows its key once and copies the whole setup', async () => {
  const user = userEvent.setup()
  const { call, client } = renderWithBackend(<Ai />)
  await user.click(await screen.findByRole('button', { name: 'Claude Code verbinden' }))
  const setup = await screen.findByText(TOKEN)
  expect(call).toHaveBeenCalledWith('create_ai_key', { name: 'Claude Code' })
  expect(setup).toHaveTextContent('claude mcp add --transport http --scope user skinwatch https://skinwatch.example.de/mcp --header')
  await user.click(screen.getByRole('button', { name: 'Kopieren' }))
  expect(await screen.findByRole('button', { name: 'Kopiert' })).toBeInTheDocument()
  expect(await navigator.clipboard.readText()).toBe(setup.textContent)
  expect(connected()[0]).toHaveTextContent('Claude Code')

  const key = TOKEN.exec(setup.textContent!)![0]
  await user.click(screen.getByRole('button', { name: 'Fertig' }))
  expect(document.body).not.toHaveTextContent(key)
  await waitFor(() => expectKeptNowhere(client, key))
  expect(screen.getByRole('button', { name: 'Codex verbinden' })).toBeInTheDocument()
})

test('disconnects an assistant after a confirmation', async () => {
  const { mock, call } = renderWithBackend(<Ai />, { get_account: async () => ({ ...(await mock.call('get_account')) }) })
  await userEvent.click(await screen.findByRole('button', { name: 'Codex verbinden' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Codex trennen' }))
  expect(screen.getByText('Sie kommt danach nicht mehr an deine Daten')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Trennen' }))
  expect(await screen.findByText('Codex ist getrennt')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('remove_device', expect.objectContaining({ id: expect.stringMatching(/^ai/) }))
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Verbundene KIs' })).not.toBeInTheDocument())
})

test('says why no key was made', async () => {
  const create = vi.fn().mockRejectedValue({ code: 'invalid_input', message: 'Mehr als 5 KI-Zugänge gehen nicht.' })
  renderWithBackend(<Ai />, { create_ai_key: create })
  await userEvent.click(await screen.findByRole('button', { name: 'Cursor verbinden' }))
  expect(await screen.findByText('Mehr als 5 KI-Zugänge gehen nicht.')).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: 'Verbundene KIs' })).not.toBeInTheDocument()
})

test('every setup carries the address and the key, and Cursor gets valid JSON', () => {
  for (const { setup } of AI_CLIENTS) {
    expect(setup('https://a.example/mcp', 'geheim')).toContain('https://a.example/mcp')
    expect(setup('https://a.example/mcp', 'geheim')).toContain('Bearer geheim')
  }
  const cursor = AI_CLIENTS.find(({ name }) => name === 'Cursor')!
  expect(JSON.parse(cursor.setup('u', 'k'))).toEqual({ mcpServers: { skinwatch: { url: 'u', headers: { Authorization: 'Bearer k' } } } })
})
