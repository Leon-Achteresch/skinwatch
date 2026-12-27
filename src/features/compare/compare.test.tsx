import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Offer } from '@/bindings/Offer'
import { ToastProvider } from '@/components/ui/Overlay'
import { type Backend, type Commands, setBackend } from '@/lib/api'
import { createMockBackend } from '@/lib/mock'
import { createQueryClient } from '@/lib/queries'
import { ItemDrawer } from './ItemDrawer'
import { marketsByRelevance, rankOffers } from './ranking'
import { rarityName } from './rarity'
import { dailySeries, priceTicks, startOfDay } from './series'

const REDLINE = 'AK-47 | Redline (Field-Tested)'
const CASE = 'Kilowatt Case'
const plainItem = { name: CASE, imageUrl: null, category: null, rarityColor: null }

const offer = (marketId: string, totalCents: number, more: Partial<Offer> = {}): Offer => ({
  marketId,
  marketName: marketId,
  priceCents: totalCents,
  askCents: null,
  totalCents,
  feeCents: 0,
  count: 5,
  instant: false,
  url: `https://${marketId}.example`,
  fetchedAt: Date.now(),
  warnings: [],
  ...more,
})

type Overrides = { [K in keyof Commands]?: (args: Commands[K]['args']) => Commands[K]['result'] }

function show(name: string, overrides: Overrides = {}) {
  const mock = createMockBackend()
  const calls = vi.fn()
  const backend: Backend = {
    on: mock.on,
    call: async (command, ...args) => {
      calls(command, args[0])
      const override = overrides[command]
      return override ? override(args[0] as never) : mock.call(command, ...args)
    },
  }
  setBackend(backend)
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <ItemDrawer name={name} onClose={() => undefined} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return calls
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true
  }
})

describe('rankOffers', () => {
  it('ranks by the amount after fees for each side', () => {
    const offers = [offer('a', 100), offer('b', 300), offer('c', 200)]
    expect(rankOffers(offers, 'sell').best?.marketId).toBe('b')
    expect(rankOffers(offers, 'buy').best?.marketId).toBe('a')
    expect(rankOffers(offers, 'buy').spreadCents).toBe(200)
  })

  it('keeps risky offers out of the best place and out of the spread', () => {
    const offers = [offer('trap', 9_000, { warnings: ['noPayoutToGermany'] }), offer('a', 300), offer('b', 200)]
    const sell = rankOffers(offers, 'sell')
    expect(sell.best?.marketId).toBe('a')
    expect(sell.spreadCents).toBe(100)
    expect(sell.risky.map(({ marketId }) => marketId)).toEqual(['trap'])
    expect(rankOffers(offers, 'buy').risky).toEqual([])
  })

  it('does not compare a price that belongs to another phase', () => {
    const offers = [offer('phase', 100, { warnings: ['anyPhase'] }), offer('a', 300, { warnings: ['askingPriceOnly', 'rarelySold'] })]
    expect(rankOffers(offers, 'buy').best?.marketId).toBe('a')
    expect(rankOffers(offers, 'sell').spreadCents).toBe(0)
  })

  it('names no best offer when every offer is risky', () => {
    const { best, others, risky } = rankOffers([offer('a', 1, { warnings: ['stale'] }), offer('b', 2, { warnings: ['stale'] })], 'sell')
    expect([best, others.length, risky.map(({ marketId }) => marketId)]).toEqual([undefined, 0, ['b', 'a']])
  })

  it('mixes both sides into one market order without duplicates', () => {
    expect(marketsByRelevance({ sell: [offer('a', 3), offer('b', 2)], buy: [offer('c', 1), offer('a', 2)] })).toEqual(['a', 'c', 'b'])
  })
})

describe('dailySeries', () => {
  const today = startOfDay(Date.now())
  const point = (marketId: string, at: number, askCents: number | null) => ({ marketId, at, askCents, bidCents: null })

  it('keeps the last price of a day, skips unknown prices and old points', () => {
    const { days, series } = dailySeries(
      [point('a', today + 2, 20), point('a', today + 1, 10), point('a', today + 3, null), point('a', today - 5, 99)],
      ['a'],
      today,
    )
    expect(days).toEqual([today])
    expect([...series[0]!.byDay]).toEqual([[today, 20]])
  })

  it('shows at most four markets in order of relevance', () => {
    const points = ['a', 'b', 'c', 'd', 'e'].map((id) => point(id, today, 1))
    expect(dailySeries(points, ['e', 'x', 'b'], today).series.map(({ marketId }) => marketId)).toEqual(['e', 'b', 'a', 'c'])
  })

  it('finds round ticks that enclose the data, also for flat and tiny prices', () => {
    expect(priceTicks(2425, 2790)).toEqual([2400, 2500, 2600, 2700, 2800])
    for (const [min, max] of [[3, 3], [2380, 2380], [31, 34], [140_000, 160_500]] as const) {
      const ticks = priceTicks(min, max)
      expect(ticks.length).toBeGreaterThan(1)
      expect(ticks.length).toBeLessThan(7)
      expect(ticks[0]).toBeLessThanOrEqual(min)
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max)
    }
  })
})

it('names a rarity only when it is certain', () => {
  expect(rarityName({ name: REDLINE, rarityColor: '#D32CE6' })).toBe('Classified')
  expect(rarityName({ name: '★ Sport Gloves | Vice (Field-Tested)', rarityColor: '#eb4b4b' })).toBe('Extraordinary')
  expect(rarityName({ name: 'Sticker | Crown (Foil)', rarityColor: '#d32ce6' })).toBe('Exotic')
  expect(rarityName({ name: 'Sir Bloody Darryl | The Professionals', rarityColor: '#eb4b4b' })).toBeNull()
})

describe('ItemDrawer', () => {
  it('recommends nothing when no offer can be trusted', async () => {
    const risky = [offer('Steam', 169_016, { warnings: ['noPayoutToGermany', 'anyPhase'] }), offer('DMarket', 154_156, { warnings: ['anyPhase'] })]
    show(REDLINE, { compare_item: () => ({ item: { ...plainItem, name: REDLINE }, sell: risky, sellNow: risky, buy: risky, links: [], bestSell: null, bestBuy: null }) })
    expect(await screen.findByText('Gerade kein verlässliches Angebot')).toBeInTheDocument()
    expect(screen.queryByText('Hier bekommst du am meisten')).not.toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Angebote mit Vorsicht' })).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByText(/zum besten Angebot/)).not.toBeInTheDocument()
  })

  it('does not offer to sell what no market takes', async () => {
    show('5 Year Veteran Coin')
    expect(await screen.findByText('Nicht verkaufbar')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ich verkaufe das' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument()
  })

  it('opens the page of the best offer and switches the side', async () => {
    const calls = show(REDLINE)
    await userEvent.click(await screen.findByRole('button', { name: /Hier bekommst du am meisten.*Market\.CSGO/ }))
    expect(calls).toHaveBeenCalledWith('open_item', { name: REDLINE })
    expect(calls).toHaveBeenCalledWith('open_url', { url: 'https://marketcsgo.example/item' })
    await userEvent.click(screen.getByRole('radio', { name: 'Kaufen' }))
    expect(screen.getByRole('button', { name: /Hier zahlst du am wenigsten.*BUFF163/ })).toBeVisible()
  })

  it('shows warnings in plain words', async () => {
    show(REDLINE)
    const risky = await screen.findByRole('list', { name: 'Angebote mit Vorsicht' })
    expect(within(risky).getAllByText('Keine Auszahlung nach Deutschland')).toHaveLength(2)
    expect(within(risky).getByText('Preis veraltet')).toBeVisible()
  })

  it('switches to buy orders that pay at once', async () => {
    show(REDLINE)
    await userEvent.click(await screen.findByRole('radio', { name: 'Sofort verkaufen' }))
    expect(await screen.findByRole('button', { name: /Hier bekommst du sofort am meisten.*Market\.CSGO.*Kaufangebote/ })).toBeVisible()
    await userEvent.click(screen.getByRole('radio', { name: 'Kaufen' }))
    expect(screen.queryByRole('radio', { name: 'Sofort verkaufen' })).toBeNull()
  })

  it('says when no buy orders are known and leads back', async () => {
    show(CASE, { compare_item: () => ({ item: plainItem, sell: [offer('a', 10)], sellNow: [], buy: [], links: [], bestSell: null, bestBuy: null }) })
    await userEvent.click(await screen.findByRole('radio', { name: 'Sofort verkaufen' }))
    expect(await screen.findByText('Keine Kaufangebote bekannt')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Preise mit Warten zeigen' }))
    expect(screen.getByRole('button', { name: /Hier bekommst du am meisten/ })).toBeVisible()
  })

  it('shows the lowest ask next to the realistic price only when they really differ', async () => {
    const sell = [offer('far', 2100, { priceCents: 2310, askCents: 2547 }), offer('near', 2000, { priceCents: 2310, askCents: 2311 })]
    show(CASE, { compare_item: () => ({ item: plainItem, sell, sellNow: [], buy: [], links: [], bestSell: null, bestBuy: null }) })
    expect(await screen.findByRole('button', { name: /far.*Günstigstes Angebot 25,47\s€, realistisch 23,10\s€/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /near.*Verkaufspreis 23,10\s€/ })).not.toHaveTextContent('realistisch')
  })

  it('adds an item, then offers removal and undo with the old target', async () => {
    const calls = show(REDLINE)
    await userEvent.click(await screen.findByRole('button', { name: 'Ich will das kaufen' }))
    expect(calls).toHaveBeenCalledWith('add_entry', { entry: { side: 'buy', name: REDLINE, quantity: 1, targetCents: null } })
    await userEvent.click(await screen.findByRole('button', { name: 'Nicht mehr kaufen' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }))
    expect(await screen.findByText('Du willst das kaufen')).toBeVisible()
  })

  it('says that an unknown supply and median are unknown', async () => {
    show(CASE, {
      compare_item: () => ({ item: plainItem, sell: [offer('a', 10, { count: null })], sellNow: [], buy: [], links: [], bestSell: null, bestBuy: null }),
      item_history: () => ({ points: [], sales: [{ days: 7, medianCents: null, minCents: null, maxCents: null, volume: 0 }] }),
    })
    expect(await screen.findByText(/Anzahl unbekannt/)).toBeVisible()
    expect(screen.getByText('Nur eine Seite hat gerade einen verlässlichen Preis')).toBeVisible()
    expect(await screen.findByText('Verlauf wird ab heute aufgezeichnet')).toBeVisible()
    expect(screen.getByText('Keine Verkäufe')).toBeVisible()
    await userEvent.click(screen.getByRole('radio', { name: 'Kaufen' }))
    expect(screen.getByText('Kein Kaufpreis bekannt')).toBeVisible()
  })

  it('reads the history day by day with the keyboard', async () => {
    show(REDLINE)
    const slider = await screen.findByRole('slider', { name: 'Tag im Preisverlauf' })
    const latest = slider.getAttribute('aria-valuetext')
    slider.focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(slider.getAttribute('aria-valuetext')).not.toBe(latest)
    expect(slider.getAttribute('aria-valuetext')).toMatch(/CSFloat .*€, Skinport .*€/)
    await userEvent.keyboard('{End}')
    expect(slider).toHaveAttribute('aria-valuetext', latest)
  })

  it('offers a retry when the comparison fails', async () => {
    let failing = true
    const mock = createMockBackend()
    const good = await mock.call('compare_item', { name: REDLINE, quantity: 1 })
    show(REDLINE, {
      compare_item: () => {
        if (failing) throw { code: 'x', message: 'Zeitüberschreitung' }
        return good
      },
    })
    expect(await screen.findByText('Zeitüberschreitung')).toBeVisible()
    failing = false
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByRole('button', { name: /Hier bekommst du am meisten/ })).toBeVisible()
  })

  it('shows a failed page opening inside the drawer', async () => {
    show(REDLINE, {
      open_url: () => {
        throw { code: 'x', message: 'Browser nicht gefunden' }
      },
    })
    await userEvent.click(await screen.findByRole('button', { name: /Hier bekommst du am meisten/ }))
    expect(await screen.findByText('Browser nicht gefunden')).toBeVisible()
  })
})
