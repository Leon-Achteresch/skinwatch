import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import type { AlertEvent } from '@/bindings/AlertEvent'
import type { Bargain } from '@/bindings/Bargain'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Plan } from '@/bindings/Plan'
import type { SkinInsight } from '@/bindings/SkinInsight'
import { renderWithBackend } from '@/features/settings/testing'
import { createMockBackend } from '@/lib/mock'
import { greeting } from './greeting'
import { tipsOf } from './ForYou'
import { HomeView } from './HomeView'
import { ordered, positionsOf } from './model'

const DAY = 86_400_000
const NOW = new Date(2026, 11, 28, 12).getTime()
const item = (name: string) => ({ name, imageUrl: null, category: null, rarityColor: null })
const hit = (name: string, at: number) => ({ item: item(name), marketName: 'Skinport', totalCents: 1_000, at }) as AlertEvent
const bargain = (name: string, totalCents: number, wanted = false, checkFirst = false) =>
  ({ item: item(name), offer: { totalCents }, referenceCents: 10_000, wanted, checkFirst, resaleCents: null }) as Bargain
const owned = (name: string, tradableAfter: number | null = null) =>
  ({ assetId: name, item: item(name), quantity: 1, marketable: true, tradableAfter, bestSellCents: 2_500, instantSellCents: null, purchase: null }) as InventoryItem
const insight = (name: string, week: number, month: number) =>
  ({ item: item(name), signal: { advice: 'normal', trendBps: Math.round((week / month - 1) * 10_000), weekMedianCents: week, monthMedianCents: month } }) as SkinInsight
const plan = (netCents: number, sides: ('buy' | 'sell')[]) => ({ netCents, steps: sides.map((side) => ({ side, item: item(side) })) }) as Plan
const nothing = { alerts: [], bargains: [], items: [], insights: [], plan: undefined }

afterEach(() => localStorage.clear())

test('puts the hit first and never names the same skin twice', () => {
  const tips = tipsOf(
    {
      ...nothing,
      alerts: [hit('AWP | Asiimov (Field-Tested)', NOW - 2 * DAY), hit('★ Butterfly Knife', NOW - DAY)],
      bargains: [bargain('★ Butterfly Knife', 5_000, true), bargain('AK-47 | Redline (Field-Tested)', 8_000, true), bargain('P250 | Sand Dune', 2_000)],
      plan: plan(-4_000, ['sell', 'buy']),
    },
    NOW,
  )
  expect(tips.map(({ key }) => key)).toEqual(['hit', 'plan', 'deal'])
  expect(tips[0]!.text).toBe('Butterfly Knife auf Skinport')
  expect(tips[1]).toMatchObject({ item: { name: 'buy' }, leadsTo: 'plan' })
  expect(tips[2]).toMatchObject({ label: 'Von deiner Kaufliste', title: '20 % günstiger', leadsTo: 'item' })
})

test('leaves out old hits, doubtful prices and plans without steps', () => {
  expect(tipsOf({ ...nothing, alerts: [hit('A', NOW - 4 * DAY)], bargains: [bargain('B', 100, false, true)], plan: plan(0, []) }, NOW)).toEqual([])
})

test('tells which skin opens next and which way the own skins move, four tips at most', () => {
  const known = {
    ...nothing,
    items: [owned('locked', NOW + DAY), owned('riser'), owned('loser')],
    insights: [insight('riser', 1_200, 1_000), insight('loser', 700, 1_000)],
  }
  const tips = tipsOf(known, NOW)
  expect(tips.map(({ key, leadsTo }) => [key, leadsTo])).toEqual([['lock', 'locks'], ['up', 'item'], ['down', 'item']])
  expect(tips[0]!.title).not.toContain(',')
  expect(tipsOf({ ...known, alerts: [hit('A', NOW)], bargains: [bargain('B', 100)] }, NOW).map(({ key }) => key)).toEqual(['hit', 'deal', 'lock', 'up'])
})

test('greets by the time of day', () => {
  const at = (hour: number) => greeting(new Date(2026, 11, 28, hour))
  expect([4, 5, 11, 18].map(at)).toEqual(['Noch wach', 'Guten Morgen', 'Hallo', 'Guten Abend'])
})

test('sums the pieces of a skin and sorts by worth or by what moved it', () => {
  const bought = { ...owned('riser'), assetId: 'second', bestSellCents: 2_000, purchase: { priceCents: 1_500, quantity: 1, boughtAt: null } }
  const items = [owned('loser'), owned('riser'), bought, owned('silent'), { ...owned('coin'), marketable: false }]
  const positions = positionsOf(items, [insight('riser', 1_200, 1_000), insight('loser', 700, 1_000)])
  expect(ordered(positions, 'value').map(({ item: { name } }) => name)).toEqual(['riser', 'loser', 'silent'])
  expect(ordered(positions, 'up')).toEqual([{ item: item('riser'), decor: {}, pieces: 2, valueCents: 4_500, gainCents: 500, trendBps: 2_000, changeCents: 400 }])
  expect(ordered(positions, 'down').map(({ item: { name }, changeCents }) => [name, changeCents])).toEqual([['loser', -300]])
})

test('shows depot, tips, positions, goals and trade-ups and leads on', async () => {
  const props = { openItem: vi.fn(), openSearch: vi.fn(), goTo: vi.fn() }
  renderWithBackend(<HomeView {...props} />)
  expect(await screen.findByRole('heading', { name: 'Für dich' })).toBeInTheDocument()
  const positions = within(await screen.findByRole('region', { name: 'Deine Positionen' }))
  expect(positions.getAllByRole('listitem')[0]).toHaveTextContent('Doppler Phase 2')
  await userEvent.click(positions.getByRole('radio', { name: 'Fällt' }))
  await userEvent.click(positions.getByRole('button', { name: /Asiimov/ }))
  expect(props.openItem).toHaveBeenCalledWith('AWP | Asiimov (Field-Tested)')
  expect(await screen.findAllByText('Ziel erreicht')).not.toHaveLength(0)
  const tradeUps = within(await screen.findByRole('region', { name: 'Trade-Ups mit Gewinn' }))
  await userEvent.click(await tradeUps.findByRole('button', { name: 'Cortex zu Neo-Noir' }))
  expect(props.goTo).toHaveBeenLastCalledWith('tradeups')
  await userEvent.click(await screen.findByRole('button', { name: /^Verbinde deine KI/ }))
  expect(props.goTo).toHaveBeenLastCalledWith('settings', 'ai')
  await userEvent.click(screen.getByRole('button', { name: 'Schnäppchen' }))
  expect(props.goTo).toHaveBeenLastCalledWith('alerts', 'bargains')
})

test('hides the own amounts until they are asked for again', async () => {
  renderWithBackend(<HomeView openItem={vi.fn()} openSearch={vi.fn()} goTo={vi.fn()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Depotwert verbergen' }))
  expect(document.documentElement).toHaveAttribute('data-private')
  expect(localStorage.getItem('skinwatch.private')).toBe('yes')
  await userEvent.click(screen.getByRole('button', { name: 'Depotwert anzeigen' }))
  expect(document.documentElement).not.toHaveAttribute('data-private')
  expect(localStorage.getItem('skinwatch.private')).toBeNull()
})

test('leads a new account through the first steps instead of empty boxes', async () => {
  const props = { openItem: vi.fn(), openSearch: vi.fn(), goTo: vi.fn() }
  const mock = createMockBackend()
  renderWithBackend(<HomeView {...props} />, {
    get_state: async () => ({ ...(await mock.call('get_state')), account: null, unseenAlerts: 0 }),
    get_inventory: async () => null as never,
    list_entries: async () => [],
    list_alerts: async () => [],
    list_notices: async () => [],
    list_bargains: async () => [],
    list_trade_ups: async () => [],
    find_trade_ups: async () => [],
    get_profile: async () => ({ ...(await mock.call('get_profile')), badges: {} }),
  })
  expect(await screen.findByRole('heading', { name: 'Erste Schritte' })).toBeInTheDocument()
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Für dich' })).not.toBeInTheDocument())
  for (const name of ['Zuletzt passiert', 'Deine Positionen', 'Beobachtet']) expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument()
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Trade-Ups mit Gewinn' })).not.toBeInTheDocument())
})
