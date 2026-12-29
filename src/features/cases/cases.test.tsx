import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { CaseReturn } from '@/bindings/CaseReturn'
import { renderWithBackend } from '@/features/settings/testing'
import { mockCases } from '@/lib/mockCases'
import { CasesView } from './CasesView'
import { isCase, ordered, roiOf, sharesOf } from './model'

const show = (overrides?: Parameters<typeof renderWithBackend>[1]) => {
  const openItem = vi.fn()
  return { openItem, ...renderWithBackend(<CasesView goTo={vi.fn()} openItem={openItem} openSearch={vi.fn()} />, overrides) }
}
const plain = (element: HTMLElement) => element.textContent?.replaceAll('\u00a0', ' ')
const names = () => screen.getAllByRole('article').map((tile) => within(tile).getByRole('heading').textContent)
const kilowatt = mockCases('steam').find(({ item }) => item.name === 'Kilowatt Case')!
const worth = (change: Partial<CaseReturn>): CaseReturn => ({ ...kilowatt, ...change })

test('the return compares the contents with case and key', () => {
  const value = worth({ caseCents: 100, keyCents: 200, contentsCents: 150 })
  expect(roiOf(value)).toBe(-0.5)
  const { shares, cost } = sharesOf(worth({ caseCents: 100, keyCents: 200, contentsCents: 150, tiers: [{ color: '#4b69ff', chance: 0.5, averageCents: 300 }] }))
  expect([shares[0]!.width, cost]).toEqual([0.5, 1])
  const winning = sharesOf(worth({ caseCents: 100, keyCents: 100, contentsCents: 400, tiers: [{ color: '#4b69ff', chance: 1, averageCents: 400 }] }))
  expect([winning.shares[0]!.width, winning.cost]).toEqual([1, 0.5])
})

test('a case without a trend comes last', () => {
  const [falling, unknown, rising] = [worth({ trendBps: -500 }), worth({ trendBps: null }), worth({ trendBps: 900 })]
  expect(ordered([unknown, falling, rising], 'trend')).toEqual([rising, falling, unknown])
})

test('shows the best return first and sorts by trend, price and own cases', async () => {
  const { openItem } = show()
  await screen.findAllByRole('article')
  expect(screen.getByRole('heading', { name: 'Chroma 3 Case' })).toBeInTheDocument()
  expect(names().slice(0, 2)).toEqual(['Spectrum 2 Case', 'Prisma Case'])
  expect(plain(screen.getAllByRole('article')[0]!)).toMatch(/-34,\d % ?Rendite.*zurück von 5,21 €/)
  await userEvent.click(screen.getByRole('radio', { name: 'Steigt' }))
  expect(names()[0]).toBe('Snakebite Case')
  await userEvent.click(screen.getByRole('radio', { name: 'Billigste' }))
  expect(names()[0]).toBe('Revolution Case')
  await userEvent.click(screen.getByRole('radio', { name: 'Deine 1' }))
  expect(names()).toEqual(['Kilowatt Case'])
  await userEvent.click(within(screen.getByRole('article')).getByRole('button', { name: 'Kilowatt Case' }))
  expect(openItem).toHaveBeenCalledWith('Kilowatt Case')
})

test('asks for Steam prices first and remembers the other choice', async () => {
  const { call } = show()
  await screen.findAllByRole('article')
  expect(call).toHaveBeenCalledWith('list_cases', { prices: 'steam' })
  await userEvent.click(screen.getByRole('radio', { name: 'Alle Märkte' }))
  await waitFor(() => expect(call).toHaveBeenCalledWith('list_cases', { prices: 'markets' }))
  expect(localStorage.getItem('skinwatch.prices')).toBe('markets')
  await userEvent.click(screen.getByRole('radio', { name: 'Steam' }))
  expect(localStorage.getItem('skinwatch.prices')).toBeNull()
})

test('leads back to Steam when the other markets know too little', async () => {
  show({ list_cases: async ({ prices }) => (prices === 'steam' ? mockCases(prices) : []) })
  await screen.findAllByRole('article')
  await userEvent.click(screen.getByRole('radio', { name: 'Alle Märkte' }))
  expect(await screen.findByText('Noch keine Preise')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: 'Steam' }))
  expect(await screen.findAllByRole('article')).not.toHaveLength(0)
})

test('keeps the list when loading it again fails', async () => {
  let fails = false
  const { client } = show({ list_cases: async ({ prices }) => (fails ? Promise.reject({ code: 'offline', message: 'Weg' }) : mockCases(prices)) })
  await screen.findAllByRole('article')
  fails = true
  await client.refetchQueries({ queryKey: ['cases'] }).catch(() => undefined)
  expect(screen.getAllByRole('article')).not.toHaveLength(0)
})

test('only cases ask for case returns', () => {
  expect(['Kilowatt Case', 'CS:GO Weapon Case 2', 'AK-47 | Case Hardened (Field-Tested)', 'Kilowatt Case Key'].map(isCase)).toEqual([true, true, false, false])
})
