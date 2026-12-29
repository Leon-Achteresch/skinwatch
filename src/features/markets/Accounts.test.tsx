import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { Offer } from '@/bindings/Offer'
import { OfferList } from '@/features/compare/OfferList'
import { renderWithBackend } from '@/features/settings/testing'
import { MarketsView } from './MarketsView'

test('ticking an account marks the site everywhere', async () => {
  const user = userEvent.setup()
  const { call } = renderWithBackend(<MarketsView />)
  await user.click(await screen.findByRole('button', { name: /Meine Konten/ }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Meine Konten' }))
  expect(dialog.getByRole('button', { name: /CSFloat/ })).toHaveAttribute('aria-pressed', 'true')
  await user.click(dialog.getByRole('button', { name: /Skinport/ }))
  await waitFor(() => expect(call).toHaveBeenCalledWith('set_market_registered', { id: 'skinport', registered: true }))
  await user.click(dialog.getByRole('button', { name: 'Fertig' }))
  expect(within(await screen.findByRole('group', { name: 'Skinport' })).getByText('Dein Konto')).toBeInTheDocument()
})

test('the best offer with an account is shown next to a cheaper stranger', async () => {
  const offer = (marketId: string, totalCents: number): Offer => ({
    marketId, marketName: marketId, priceCents: totalCents, askCents: totalCents, totalCents, feeCents: 0, count: 5, instant: false,
    url: `https://${marketId}.example`, fetchedAt: Date.now(), warnings: [],
  })
  const onOpen = vi.fn()
  const offers = [offer('skinport', 1_000), offer('waxpeer', 1_020), offer('csfloat', 1_050)]
  renderWithBackend(<OfferList offers={offers} mode="buy" onOpen={onOpen} />)
  const own = await screen.findByRole('button', { name: /Ohne neues Konto, 0,50.€ teurer/ })
  await userEvent.click(own)
  expect(onOpen).toHaveBeenCalledWith('https://csfloat.example')
})
