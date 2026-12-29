import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { CaseReturn } from '@/bindings/CaseReturn'
import { renderWithBackend } from '@/features/settings/testing'
import { mockCases } from '@/lib/mockCases'
import { CasesView } from './CasesView'
import { ordered, roiOf, sharesOf } from './model'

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
  expect(names().slice(0, 2)).toEqual(['Chroma 3 Case', 'Spectrum 2 Case'])
  expect(plain(screen.getAllByRole('article')[0]!)).toMatch(/-26,\d % ?Rendite.*zurück.*von 5,60 €/)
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

test('says so when there are no prices yet', async () => {
  show({ list_cases: async () => [] })
  expect(await screen.findByText('Noch keine Preise')).toBeInTheDocument()
})
