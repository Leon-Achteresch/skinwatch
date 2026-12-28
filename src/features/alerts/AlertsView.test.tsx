import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { AlertEvent } from '@/bindings/AlertEvent'
import type { Notice } from '@/bindings/Notice'
import { ToastProvider } from '@/components/ui/Overlay'
import { type Backend, setBackend } from '@/lib/api'
import { createMockBackend } from '@/lib/mock'
import { createQueryClient } from '@/lib/queries'
import { AlertsView } from './AlertsView'
import { dayLabel, goalProgress, groupByDay, happeningsOf } from './logic'

const AWP = 'AWP | Asiimov (Field-Tested)'
const AK = 'AK-47 | Redline (Field-Tested)'

let backend: Backend
let overrides: Record<string, () => unknown>
const calls = (name: string) =>
  vi.mocked(backend.call).mock.calls.filter(([command]) => command === name).map((entry) => (entry as unknown[])[1])

beforeEach(() => {
  overrides = {}
  const mock = createMockBackend()
  const call = async (name: string, ...args: unknown[]) =>
    overrides[name] ? overrides[name]() : (mock.call as (...all: unknown[]) => Promise<unknown>)(name, ...args)
  backend = { ...mock, call: vi.fn(call) as unknown as Backend['call'] }
  setBackend(backend)
})

function show() {
  const props = { openItem: vi.fn(), openSearch: vi.fn(), goTo: vi.fn() }
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <AlertsView {...props} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return props
}

const goalRow = async (name: string) => {
  const input = await screen.findByRole('textbox', { name: `Ziel für ${name}` })
  return within(input.closest('li') as HTMLElement)
}

test('progress depends on the side and never exceeds the goal', () => {
  expect(goalProgress('sell', 9_000, 10_000)).toEqual({ reached: false, share: 0.9, missingCents: 1_000 })
  expect(goalProgress('buy', 10_000, 9_000)).toEqual({ reached: false, share: 0.9, missingCents: 1_000 })
  expect(goalProgress('sell', 10_000, 10_000)).toMatchObject({ reached: true, share: 1 })
  expect(goalProgress('buy', 8_000, 9_000)).toMatchObject({ reached: true, share: 1 })
})

test('alerts and notices are sorted and grouped by local day', () => {
  const now = new Date(2026, 6, 20, 12).getTime()
  const at = (day: number, hour: number) => new Date(2026, 6, day, hour).getTime()
  const alert = (id: number, day: number, hour: number) => ({ id, at: at(day, hour), seen: true }) as AlertEvent
  const notice = { key: 'locks:1', at: at(19, 12), seen: false } as Notice
  const days = groupByDay(happeningsOf([alert(1, 17, 8), alert(2, 19, 1), alert(3, 20, 9), alert(4, 19, 23)], [notice]))
  expect(days.map(({ happenings }) => happenings.map(({ key }) => key))).toEqual([['alert-3'], ['alert-4', 'locks:1', 'alert-2'], ['alert-1']])
  expect(days.map(({ happenings }) => dayLabel(happenings[0]?.at ?? 0, now))).toEqual(['Heute', 'Gestern', 'Freitag, 17. Juli'])
})

test('shows the distance to a goal and updates it after an inline edit', async () => {
  show()
  const row = await goalRow(AWP)
  expect(await row.findByText('Ziel erreicht')).toBeVisible()
  expect(calls('open_item')).toEqual([])
  const input = row.getByRole('textbox')
  await userEvent.clear(input)
  await userEvent.type(input, '80{Enter}')
  expect(await row.findByText('noch 5,32 € zu teuer')).toBeVisible()
  expect(calls('update_entry')).toEqual([{ entry: expect.objectContaining({ id: 5, targetCents: 8_000 }) }])
})

test('typing a goal and clicking the toggle right away keeps both changes', async () => {
  show()
  const row = await goalRow(AWP)
  await userEvent.clear(row.getByRole('textbox'))
  await userEvent.type(row.getByRole('textbox'), '80')
  await userEvent.click(row.getByRole('switch'))
  await waitFor(() => expect(calls('update_entry')).toHaveLength(2))
  expect(calls('update_entry')[1]).toEqual({ entry: expect.objectContaining({ targetCents: 8_000, alertEnabled: false }) })
})

test('an entry without goal and alarm leaves the list and can be restored', async () => {
  show()
  const row = await goalRow(AK)
  await userEvent.click(row.getByRole('switch'))
  await waitFor(() => expect(screen.queryByRole('textbox', { name: `Ziel für ${AK}` })).not.toBeInTheDocument())
  await userEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }))
  expect(await screen.findByRole('textbox', { name: `Ziel für ${AK}` })).toBeVisible()
})

test('an unknown price is named as unknown', async () => {
  overrides.compare_item = () => ({ item: { name: AWP }, sell: [], sellNow: [], buy: [], links: [], bestSell: null, bestBuy: null })
  show()
  const row = await goalRow(AWP)
  expect(await row.findByText('unbekannt')).toBeVisible()
  expect(row.queryByRole('progressbar')).not.toBeInTheDocument()
})

test('marks alerts as seen once after a second and keeps the new mark for this visit', async () => {
  show()
  expect(await screen.findByText('Neu')).toBeVisible()
  expect(calls('mark_alerts_seen')).toHaveLength(0)
  await waitFor(() => expect(calls('mark_alerts_seen')).toHaveLength(1), { timeout: 2_000 })
  await new Promise((resolve) => setTimeout(resolve, 1_300))
  expect(calls('mark_alerts_seen')).toHaveLength(1)
  expect(screen.getByText('Neu')).toBeVisible()
})

test('does not loop when marking as seen fails', async () => {
  overrides.mark_alerts_seen = () => Promise.reject({ code: 'x', message: 'Fehler' })
  show()
  await waitFor(() => expect(calls('mark_alerts_seen')).toHaveLength(1), { timeout: 2_000 })
  await new Promise((resolve) => setTimeout(resolve, 1_300))
  expect(calls('mark_alerts_seen')).toHaveLength(1)
})

test('a past alert opens the item or the offer', async () => {
  const { openItem } = show()
  await userEvent.click(await screen.findByRole('button', { name: `${AWP} auf CSFloat öffnen` }))
  expect(calls('open_url')).toEqual([{ url: 'https://csfloat.example' }])
  expect(openItem).not.toHaveBeenCalled()
  const history = within(screen.getByRole('region', { name: 'Verlauf' }))
  await userEvent.click(history.getByRole('button', { name: /^Asiimov/ }))
  expect(openItem).toHaveBeenCalledWith(AWP)
})

test('a notice opens its skin or the inventory', async () => {
  overrides.list_alerts = () => []
  const { openItem, goTo } = show()
  await userEvent.click(await screen.findByRole('button', { name: /^3 Skins sind frei/ }))
  expect(goTo).toHaveBeenCalledWith('inventory')
  await userEvent.click(screen.getByRole('button', { name: /^14 % unter dem üblichen Preis/ }))
  expect(openItem).toHaveBeenCalledWith('USP-S | Kill Confirmed (Field-Tested)')
  expect(calls('mark_alerts_seen')).toHaveLength(0)
})

test('goals still work when an older server knows no notices', async () => {
  overrides.list_notices = () => Promise.reject({ code: 'unknown_command', message: 'Unbekannt' })
  show()
  expect(await screen.findByRole('button', { name: `${AWP} auf CSFloat öffnen` })).toBeVisible()
})

test('without goals and alerts there is one action', async () => {
  overrides.list_entries = () => []
  overrides.list_alerts = () => []
  overrides.list_notices = () => []
  const { openSearch } = show()
  await userEvent.click(await screen.findByRole('button', { name: 'Skin suchen' }))
  expect(openSearch).toHaveBeenCalledOnce()
  expect(screen.getAllByRole('button')).toHaveLength(1)
})

test('a load error of the goals offers a retry', async () => {
  overrides.list_entries = () => Promise.reject({ code: 'x', message: 'Datenbank gesperrt' })
  show()
  expect(await screen.findByText('Datenbank gesperrt')).toBeVisible()
  delete overrides.list_entries
  await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
  expect(await goalRow(AWP)).toBeTruthy()
})

const BLAZE = 'Desert Eagle | Blaze (Factory New)'
const openTab = async (name: RegExp) => userEvent.click(await screen.findByRole('radio', { name }))

test('a bargain goes to the buy list and opens its offer', async () => {
  const { openItem } = show()
  await openTab(/Schnäppchen/)
  await userEvent.click(await screen.findByRole('button', { name: `${BLAZE} auf die Kaufliste` }))
  expect(calls('add_entry')).toEqual([{ entry: { side: 'buy', name: BLAZE, quantity: 1, targetCents: null } }])
  await waitFor(() => expect(screen.queryByRole('button', { name: `${BLAZE} auf die Kaufliste` })).toBeNull())
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${BLAZE.replace(/[|()]/g, '\\$&')} bei .* öffnen$`) }))
  expect(calls('open_url')).toHaveLength(1)
  await userEvent.click(within(screen.getByRole('region', { name: 'Bitte prüfen' })).getByRole('button', { name: /Sand Dune/ }))
  expect(openItem).toHaveBeenCalledWith('P250 | Sand Dune (Field-Tested)')
})

test('a bargain that could not be added says so and stays', async () => {
  overrides.add_entry = () => Promise.reject({ code: 'io', message: 'Kaputt' })
  show()
  await openTab(/Schnäppchen/)
  await userEvent.click(await screen.findByRole('button', { name: `${BLAZE} auf die Kaufliste` }))
  expect(await screen.findByText('Kaputt')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: `${BLAZE} auf die Kaufliste` })).toBeInTheDocument()
  expect(document.querySelector('.pointer-events-none.z-20')).toBeNull()
})

test('says when there is no bargain or they could not be loaded', async () => {
  overrides.list_bargains = () => []
  show()
  await openTab(/Schnäppchen/)
  expect(await screen.findByText('Gerade kein Schnäppchen')).toBeVisible()
  cleanup()
  overrides.list_bargains = () => Promise.reject({ code: 'io', message: 'Kaputt' })
  show()
  await openTab(/Schnäppchen/)
  expect(await screen.findByText('Schnäppchen nicht geladen', undefined, { timeout: 5_000 })).toBeVisible()
})

test('the lock calendar names the day and leads to the hidden skins', async () => {
  const { goTo, openItem } = show()
  await openTab(/Sperren/)
  const day = await screen.findByRole('region', { name: /frei|handelbar|Uhr/i })
  await userEvent.click(within(day).getAllByRole('button')[0]!)
  expect(openItem).toHaveBeenCalledOnce()
  await userEvent.click(screen.getByRole('button', { name: 'Zum Inventar' }))
  expect(goTo).toHaveBeenCalledWith('inventory')
})
