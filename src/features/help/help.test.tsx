import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { setConnection } from '@/lib/platform'
import { version } from '../../../package.json'
import { Help } from './Help'

afterEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '/')
})

test('answers questions and leads to where it is done', async () => {
  history.replaceState(null, '', '/?gast')
  const show = vi.fn()
  const goTo = vi.fn()
  const { call } = renderWithBackend(<Help show={show} goTo={goTo} />)
  const inventory = screen.getByRole('button', { name: 'Warum sehe ich mein Inventar nicht?' })
  expect(inventory).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(inventory)
  expect(inventory).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(screen.getByRole('button', { name: 'Bei Steam ändern' }))
  expect(call).toHaveBeenCalledWith('open_url', { url: 'https://steamcommunity.com/my/edit/settings' })

  await userEvent.click(screen.getByRole('button', { name: 'Was ist eine Handelssperre?' }))
  await userEvent.click(screen.getByRole('button', { name: 'Sehen, wann etwas frei wird' }))
  expect(goTo).toHaveBeenLastCalledWith('alerts', 'locks')
  await userEvent.click(screen.getByRole('button', { name: 'Sind die Gebühren schon abgezogen?' }))
  await userEvent.click(screen.getByRole('button', { name: 'Alle Gebühren ansehen' }))
  expect(goTo).toHaveBeenLastCalledWith('markets')

  await userEvent.click(screen.getByRole('button', { name: 'Was, wenn ich mein Passwort vergesse?' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Code erstellen' }))
  expect(show).toHaveBeenCalledWith('security')
  expect(screen.queryByRole('button', { name: 'Was macht der Dienst auf meinem Computer?' })).not.toBeInTheDocument()
})

test('the operator also reads what the service does', async () => {
  renderWithBackend(<Help show={vi.fn()} goTo={vi.fn()} />)
  expect(await screen.findByRole('button', { name: 'Was macht der Dienst auf meinem Computer?' })).toBeInTheDocument()
})

test('a bug report carries the version and the device, but nothing about the account', async () => {
  setConnection({ device: 'browser', mode: 'remote', online: true })
  const { call, mock, client } = renderWithBackend(<Help show={vi.fn()} goTo={vi.fn()} />)
  await waitFor(() => expect(client.getQueryData(['account'])).toBeDefined())
  await userEvent.click(screen.getByRole('button', { name: /^Fehler melden/ }))
  const { url } = call.mock.calls.find(([name]) => name === 'open_url')![1] as { url: string }
  const link = new URL(url)
  expect(link.origin + link.pathname).toBe('https://github.com/Leon-Achteresch/skinwatch/issues/new')
  expect(link.searchParams.get('body')).toContain(`Skinwatch ${version}, Browser, Browser`)
  const [{ email }, { account }] = await Promise.all([mock.call('get_account'), mock.call('get_state')])
  for (const secret of [email!, account!.steamId, account!.name!]) expect(decodeURIComponent(url)).not.toContain(secret)
})

test('marks the news until they were read and opens the legal pages', async () => {
  const { call } = renderWithBackend(<Help show={vi.fn()} goTo={vi.fn()} />, { open_page: async () => null })
  const news = screen.getByRole('button', { name: /^Neuigkeiten/ })
  expect(within(news).getByText('Neu')).toBeInTheDocument()
  await userEvent.click(news)
  expect(await screen.findByRole('dialog', { name: 'Neuigkeiten' })).toHaveTextContent('0.4.0')
  expect(within(news).queryByText('Neu')).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Impressum' }))
  await userEvent.click(screen.getByRole('button', { name: 'Datenschutz' }))
  expect(call.mock.calls.filter(([name]) => name === 'open_page').map(([, args]) => args)).toEqual([{ page: 'impressum' }, { page: 'datenschutz' }])
})
