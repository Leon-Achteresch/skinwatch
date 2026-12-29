import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Contract } from '@/bindings/Contract'
import { renderWithBackend } from '@/features/settings/testing'
import { createMockBackend } from '@/lib/mock'
import { TradeUpsView } from './TradeUpsView'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
})

const show = (overrides?: Parameters<typeof renderWithBackend>[1]) => {
  const goTo = vi.fn()
  return { goTo, ...renderWithBackend(<TradeUpsView goTo={goTo} openItem={vi.fn()} openSearch={vi.fn()} />, overrides) }
}
const saved = async () => {
  const region = within(await screen.findByRole('region', { name: 'Deine Trade-Ups' }))
  await region.findAllByRole('article')
  return region
}

test('shows what the AI built, with its reason, and what is worth it right now', async () => {
  const { goTo } = show()
  const [first, second] = (await saved()).getAllByRole('article')
  expect(first).toHaveTextContent('Cortex zu Neo-Noir')
  expect(first).toHaveTextContent('KI')
  expect(first).toHaveTextContent('Jedes zweite Mal kommt die AWP raus')
  expect(second).not.toHaveTextContent('KI')
  expect(screen.getByText('2 von 2 lohnen sich gerade')).toBeInTheDocument()
  expect(await screen.findByRole('button', { name: '10 × AK-47 Slate FT' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'KI bauen lassen' }))
  expect(goTo).toHaveBeenCalledWith('settings', 'ai')
})

test('looks only for trade-ups that fit the budget', async () => {
  const { call } = show()
  await screen.findByRole('button', { name: '10 × M4A1-S Decimator FT' })
  await userEvent.click(screen.getByRole('radio', { name: 'bis 50 €' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '10 × M4A1-S Decimator FT' })).not.toBeInTheDocument())
  expect(call).toHaveBeenCalledWith('find_trade_ups', { maxCostCents: 5_000, prices: 'steam' })
  await userEvent.click(screen.getByRole('radio', { name: 'bis 10 €' }))
  expect(await screen.findByText(/In diesem Rahmen lohnt sich gerade keiner/)).toBeInTheDocument()
})

test('calculates with Steam first and with every market on request', async () => {
  const { call } = show()
  const amount = async () => (await saved()).getAllByRole('article')[0]!.textContent
  const steam = await amount()
  expect(screen.getByRole('radio', { name: 'Steam' })).toBeChecked()
  await userEvent.click(screen.getByRole('radio', { name: 'Alle Märkte' }))
  await waitFor(async () => expect(await amount()).not.toBe(steam))
  expect(call).toHaveBeenCalledWith('list_trade_ups', { prices: 'markets' })
  expect(call).toHaveBeenCalledWith('find_trade_ups', { maxCostCents: null, prices: 'markets' })
  await userEvent.click(await screen.findByRole('button', { name: 'Cortex zu Neo-Noir' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByRole('radio', { name: 'Alle Märkte' })).toBeChecked()
  await userEvent.click(dialog.getByRole('radio', { name: 'Steam' }))
  await waitFor(() => expect(call).toHaveBeenCalledWith('check_contract', { picks: expect.any(Array), prices: 'steam' }))
  await waitFor(async () => expect(await amount()).toBe(steam))
})

test('keeps an idea under its suggested name', async () => {
  const { call } = show()
  await userEvent.click(await screen.findByRole('button', { name: '10 × AK-47 Slate FT' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Trade-Up-Rechner' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
  await waitFor(() => expect(screen.getByText('„10 × AK-47 Slate FT“ liegt jetzt unter Trade-Ups')).toBeInTheDocument())
  const draft = call.mock.calls.find(([name]) => name === 'save_trade_up')![1]
  expect(draft).toMatchObject({ tradeUp: { id: null, name: '10 × AK-47 Slate FT', note: null, byAi: false } })
  await waitFor(async () => expect((await saved()).getAllByRole('article')).toHaveLength(3))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

test('renames a saved one without losing the note of the AI', async () => {
  const { call } = show()
  await userEvent.click((await saved()).getByRole('button', { name: 'Cortex zu Neo-Noir' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByText('Von deiner KI')).toBeInTheDocument()
  const name = dialog.getByRole('textbox', { name: 'Name des Trade-Ups' })
  await userEvent.clear(name)
  await userEvent.type(name, 'Mein Plan{Enter}')
  expect(await (await saved()).findByRole('button', { name: 'Mein Plan' })).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('save_trade_up', { prices: 'steam', tradeUp: expect.objectContaining({ id: 1, name: 'Mein Plan', note: expect.stringContaining('AWP') }) })
  expect((await saved()).getAllByRole('article')[0]).toHaveTextContent('KI')
})

test('deletes with a way back', async () => {
  show()
  await userEvent.click((await saved()).getByRole('button', { name: 'Billig testen löschen' }))
  await waitFor(async () => expect((await saved()).getAllByRole('article')).toHaveLength(1))
  await userEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }))
  expect(await (await saved()).findByRole('button', { name: 'Billig testen' })).toBeInTheDocument()
})

test('says so when nothing is worth it, a price is missing or the skins are gone', async () => {
  const mock = createMockBackend()
  const [known] = await mock.call('list_trade_ups', { prices: 'steam' })
  const unpriced: Contract = { ...known!.contract!, expectedCents: null, winChance: null }
  show({
    find_trade_ups: async () => [],
    list_trade_ups: async () => [
      { ...known!, name: 'Ohne Preis', contract: unpriced },
      { ...known!, id: 9, name: 'Verschwunden', contract: null },
    ],
  })
  const [first, second] = (await saved()).getAllByRole('article')
  expect(first).toHaveTextContent('Preis fehlt')
  expect(second).toHaveTextContent('Lässt sich gerade nicht berechnen')
  expect(await screen.findByText(/Gerade macht kein Trade-Up im Schnitt Gewinn/)).toBeInTheDocument()
})
