import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { ToastProvider } from '@/components/ui/Overlay'
import { type Backend, setBackend } from '@/lib/api'
import { createMockBackend } from '@/lib/mock'
import { createQueryClient } from '@/lib/queries'
import { Popover } from './Popover'

function renderPopover(overrides: Record<string, () => unknown> = {}) {
  const base = createMockBackend()
  const call = vi.fn(async (name: string, args?: unknown) =>
    overrides[name] ? overrides[name]() : (base.call as (name: string, args?: unknown) => Promise<unknown>)(name, args),
  )
  setBackend({ on: base.on, call: call as unknown as Backend['call'] })
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <Popover />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { call, user: userEvent.setup() }
}

it('shows the net amount and the offer for every entry', async () => {
  renderPopover()
  expect(await screen.findByText('Du zahlst noch')).toBeVisible()
  expect(within(screen.getByRole('region', { name: 'Verkaufen' })).getAllByRole('listitem')).toHaveLength(3)
  expect(within(screen.getByRole('region', { name: 'Kaufen' })).getAllByText('BUFF163')).toHaveLength(2)
  expect(screen.getByText('Preise vor 3 Minuten')).toBeVisible()
})

it('works without entries and opens the main window', async () => {
  const { call, user } = renderPopover({ list_entries: () => [] })
  expect(await screen.findByText('Dein Tauschplan ist leer')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Skinwatch öffnen' }))
  await waitFor(() => expect(call.mock.calls.map(([name]) => name)).toContain('show_main_window'))
})

it('lists unseen alerts until they are marked as read', async () => {
  const { user } = renderPopover()
  const alerts = await screen.findByRole('region', { name: 'Neue Alarme' })
  expect(within(alerts).getByText('Asiimov')).toBeVisible()
  await user.click(within(alerts).getByRole('button', { name: 'Gelesen' }))
  await waitFor(() => expect(alerts).not.toBeInTheDocument())
})

it('receives live updates on its own', async () => {
  const { user } = renderPopover()
  const refresh = await screen.findByRole('button', { name: 'Preise aktualisieren' })
  await user.click(refresh)
  await waitFor(() => expect(refresh).toBeDisabled())
  await waitFor(() => expect(refresh).toBeEnabled(), { timeout: 3000 })
  expect(await screen.findByText('Preise gerade eben')).toBeVisible()
})

it('shows an error with a retry', async () => {
  let fail = true
  const base = createMockBackend()
  const { user } = renderPopover({
    get_state: () => (fail ? Promise.reject({ code: 'x', message: 'Datenbank gesperrt' }) : base.call('get_state')),
  })
  expect(await screen.findByText('Datenbank gesperrt')).toBeVisible()
  fail = false
  await user.click(screen.getByRole('button', { name: 'Nochmal versuchen' }))
  expect(await screen.findByText('Du zahlst noch')).toBeVisible()
})
