import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { ToastProvider } from '@/components/ui/Overlay'
import { type Backend, setBackend } from '@/lib/api'
import { createMockBackend } from '@/lib/mock'
import { createQueryClient } from '@/lib/queries'
import { MarketsView } from './MarketsView'

let backend: Backend
const calls = (name: string) =>
  vi.mocked(backend.call).mock.calls.filter(([command]) => command === name).map((entry) => (entry as unknown[])[1])

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  const mock = createMockBackend()
  backend = { ...mock, call: vi.fn(mock.call) as Backend['call'] }
  setBackend(backend)
})

const show = () =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <MarketsView />
      </ToastProvider>
    </QueryClientProvider>,
  )

async function openPanel(name: string) {
  show()
  await userEvent.click(await screen.findByRole('button', { name }))
  return within(screen.getByRole('dialog', { name: `${name} einstellen` }))
}

test('knows its own fees again after a round trip and offers the way back', async () => {
  const panel = await openPanel('Skinport')
  expect(panel.getByRole('button', { name: 'Gebühren speichern' })).toBeDisabled()
  const fee = panel.getByLabelText('Verkaufsgebühr')
  await userEvent.clear(fee)
  await userEvent.type(fee, '7')
  await userEvent.click(panel.getByRole('button', { name: 'Gebühren speichern' }))
  await userEvent.click(await panel.findByRole('button', { name: 'Auf Standard zurück' }))
  expect(calls('set_market_fees').at(-1)).toEqual({ id: 'skinport', fees: null })
})

test('counts live pages without link-only pages and names the reason of a failure', async () => {
  show()
  expect(await screen.findByText('7 von 10 Seiten live')).toBeVisible()
  expect(within(screen.getByRole('group', { name: 'ShadowPay' })).getByText('Zeitüberschreitung nach 30 Sekunden')).toBeVisible()
  expect(within(screen.getByRole('group', { name: 'BUFF163' })).getByText('unbekannt')).toBeVisible()
})

test('search and status filter narrow the list and can be reset', async () => {
  show()
  await userEvent.click(await screen.findByRole('radio', { name: 'Problem 2' }))
  expect(screen.queryByRole('group', { name: 'Skinport' })).not.toBeInTheDocument()
  await userEvent.type(screen.getByRole('searchbox', { name: 'Seite suchen' }), 'skinport')
  await userEvent.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }))
  expect(screen.getByRole('group', { name: 'Skinport' })).toBeInTheDocument()
})

test('switching a page off can be undone and keeps the focus', async () => {
  show()
  const toggle = await screen.findByRole('switch', { name: 'Skinport nutzen' })
  await userEvent.click(toggle)
  expect(await screen.findByRole('heading', { name: 'Ausgeschaltet' })).toBeVisible()
  expect(screen.getByRole('switch', { name: 'Skinport nutzen' })).toHaveFocus()
  await userEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }))
  expect(await screen.findByText('7 von 10 Seiten live')).toBeVisible()
  expect(calls('set_market_enabled')).toEqual([
    { id: 'skinport', enabled: false },
    { id: 'skinport', enabled: true },
  ])
})

test('an API key is stored, never shown again and can be deleted after a check', async () => {
  const panel = await openPanel('DMarket')
  const input = panel.getByPlaceholderText('Schlüssel einfügen')
  expect(input).toHaveAttribute('type', 'password')
  await userEvent.type(input, ' geheim-123 {Enter}')
  expect(await panel.findByText('Schlüssel gespeichert')).toBeVisible()
  expect(screen.queryByDisplayValue(/geheim/)).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: 'Löschen' }))
  expect(calls('set_market_key')).toEqual([{ id: 'dmarket', key: 'geheim-123' }])
  await userEvent.click(panel.getByRole('button', { name: 'Ja, löschen' }))
  expect(await panel.findByPlaceholderText('Schlüssel einfügen')).toHaveValue('')
  expect(calls('set_market_key')).toContainEqual({ id: 'dmarket', key: null })
})

test('pages without key access show no key field', async () => {
  const panel = await openPanel('Skinport')
  expect(panel.queryByText('API-Schlüssel')).not.toBeInTheDocument()
})

test('only the operator can enter a key', async () => {
  const state = await createMockBackend().call('get_state')
  vi.mocked(backend.call).mockResolvedValueOnce({ ...state, isOwner: false })
  const panel = await openPanel('DMarket')
  expect(panel.getByRole('button', { name: 'Gebühren speichern' })).toBeInTheDocument()
  expect(panel.queryByText('API-Schlüssel')).not.toBeInTheDocument()
})

test('only the operator can load a failed page again', async () => {
  const buttons = () => screen.queryAllByRole('button', { name: /neu laden/i, hidden: true }).map(({ textContent }) => textContent)
  await openPanel('ShadowPay')
  expect(buttons()).toEqual(['Preise neu laden', 'Neu laden'])
  cleanup()
  const state = await createMockBackend().call('get_state')
  vi.mocked(backend.call).mockResolvedValueOnce({ ...state, isOwner: false })
  await openPanel('ShadowPay')
  expect(buttons()).toEqual([])
})

test('editing a fee updates the example live, saves basis points and resets to the default', async () => {
  const panel = await openPanel('CSFloat')
  const payout = panel.getByLabelText('Auszahlungsgebühr')
  await userEvent.clear(payout)
  await userEvent.type(payout, '2,5')
  expect(panel.getByText('95,55 €')).toBeVisible()
  expect(panel.getByText('102,80 €')).toBeVisible()
  await userEvent.click(panel.getByRole('button', { name: 'Gebühren speichern' }))
  expect(await panel.findByText('Gespeichert')).toBeVisible()
  expect(calls('set_market_fees')).toEqual([
    { id: 'csfloat', fees: expect.objectContaining({ sellBps: 200, payoutBps: 250, confidence: 'user' }) },
  ])
  await userEvent.click(panel.getByRole('button', { name: 'Auf Standard zurück' }))
  expect(await panel.findByDisplayValue('3,3')).toBe(payout)
  expect(calls('set_market_fees').at(-1)).toEqual({ id: 'csfloat', fees: null })
})

test('a minimum order is explained in the example and saved', async () => {
  const panel = await openPanel('CSFloat')
  const minimum = panel.getByLabelText('Mindestkauf')
  await userEvent.clear(minimum)
  await userEvent.type(minimum, '150')
  expect(panel.getByText(/^Kauf erst ab 150\s€\.$/)).toBeVisible()
  await userEvent.click(panel.getByRole('button', { name: 'Gebühren speichern' }))
  expect(await panel.findByText('Gespeichert')).toBeVisible()
  expect(calls('set_market_fees')).toEqual([{ id: 'csfloat', fees: expect.objectContaining({ purchaseMinCents: 15_000 }) }])
})

test('a fee above 50 % cannot be saved', async () => {
  const panel = await openPanel('CSFloat')
  const sell = panel.getByLabelText('Verkaufsgebühr')
  await userEvent.clear(sell)
  await userEvent.type(sell, '51')
  expect(sell).toBeInvalid()
  expect(panel.getByRole('alert')).toHaveTextContent('0 bis 50 %')
  expect(panel.getByRole('button', { name: 'Gebühren speichern' })).toBeDisabled()
})

test('a load error offers a retry', async () => {
  vi.mocked(backend.call).mockRejectedValueOnce({ code: 'x', message: 'Datenbank gesperrt' })
  show()
  expect(await screen.findByText('Datenbank gesperrt')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
  expect(await screen.findByText('7 von 10 Seiten live')).toBeVisible()
})
