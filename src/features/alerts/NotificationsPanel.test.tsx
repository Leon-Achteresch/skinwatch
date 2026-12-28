import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { NotificationsPanel } from './NotificationsPanel'

const props = () => ({ open: true, onClose: vi.fn(), openItem: vi.fn(), openSearch: vi.fn(), goTo: vi.fn() })

test('lists what happened, marks it as seen and leads to the skin', async () => {
  const given = props()
  const { call } = renderWithBackend(<NotificationsPanel {...given} />)
  const [row] = await screen.findAllByRole('button', { name: /AK-47|AWP|Karambit|Redline|Asiimov/ })
  await waitFor(() => expect(call).toHaveBeenCalledWith('mark_alerts_seen', undefined))
  await userEvent.click(row!)
  expect(given.onClose).toHaveBeenCalled()
  expect(given.openItem.mock.calls.length + given.goTo.mock.calls.length).toBe(1)
})

test('explains the empty list and leads to the first goal', async () => {
  const given = props()
  renderWithBackend(<NotificationsPanel {...given} />, { list_alerts: async () => [], list_notices: async () => [] })
  await userEvent.click(await screen.findByRole('button', { name: 'Wunschpreis setzen' }))
  expect(given.openSearch).toHaveBeenCalled()
  expect(given.onClose).toHaveBeenCalled()
})

test('offers another try when nothing could be loaded', async () => {
  let failing = true
  renderWithBackend(<NotificationsPanel {...props()} />, {
    list_alerts: () => (failing ? Promise.reject({ code: 'x', message: 'Gerade klappt es nicht.' }) : Promise.resolve([])),
    list_notices: async () => [],
  })
  expect(await screen.findByText('Gerade klappt es nicht.', {}, { timeout: 4_000 })).toBeInTheDocument()
  failing = false
  await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
  expect(await screen.findByText('Noch nichts passiert')).toBeInTheDocument()
})
