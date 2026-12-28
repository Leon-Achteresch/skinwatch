import { describe, expect, it } from 'vitest'
import type { Offer } from '@/bindings/Offer'
import { marketsByRelevance, rangeOf, rankOffers } from './ranking'
import { rarityName } from './rarity'
import { dailySeries, priceTicks, startOfDay } from './series'

const REDLINE = 'AK-47 | Redline (Field-Tested)'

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

  it('counts an offer below the minimum of the page only when there is nothing else', () => {
    const small = offer('small', 100, { warnings: ['belowMinimum'] })
    expect(rankOffers([small, offer('a', 300)], 'buy')).toMatchObject({ best: { marketId: 'a' }, risky: [{ marketId: 'small' }] })
    expect(rankOffers([small], 'buy').best?.marketId).toBe('small')
  })

  it('names no best offer when every offer is risky', () => {
    const { best, others, risky } = rankOffers([offer('a', 1, { warnings: ['stale'] }), offer('b', 2, { warnings: ['stale'] })], 'sell')
    expect([best, others.length, risky.map(({ marketId }) => marketId)]).toEqual([undefined, 0, ['b', 'a']])
  })

  it('spans the range from the lowest to the highest trusted amount', () => {
    const offers = [offer('trap', 9_000, { warnings: ['noPayoutToGermany'] }), offer('a', 300), offer('b', 200)]
    const all = { sell: offers, sellNow: [], buy: offers }
    expect(rangeOf(all, 'sell')).toMatchObject({ lowCents: 200, highCents: 300, sites: 2, best: { marketId: 'a' } })
    expect(rangeOf(all, 'buy')).toMatchObject({ lowCents: 200, highCents: 9_000, sites: 3, best: { marketId: 'b' } })
    expect(rangeOf({ ...all, sell: [offer('a', 1, { warnings: ['stale'] })] }, 'sell')).toBeNull()
  })

  it('names a buy order that pays more than waiting, like the plan does', () => {
    const instant = (marketId: string, cents: number, count: number | null) => offer(marketId, cents, { instant: true, count })
    const offers = { sell: [offer('a', 300), offer('b', 200)], sellNow: [instant('c', 400, 1), instant('d', 50, 9)], buy: [] }
    expect(rangeOf(offers, 'sell')).toMatchObject({ lowCents: 200, highCents: 400, sites: 3, best: { marketId: 'c' } })
    expect(rangeOf(offers, 'sell', 2)).toMatchObject({ lowCents: 200, highCents: 300, sites: 2, best: { marketId: 'a' } })
    expect(rangeOf({ ...offers, sell: [] }, 'sell')).toMatchObject({ lowCents: 50, highCents: 400, best: { marketId: 'c' } })
    expect(rangeOf({ ...offers, sellNow: [instant('c', 400, null)] }, 'sell', 2)?.best.marketId).toBe('a')
    expect(rangeOf({ ...offers, sell: [offer('c', 300)] }, 'sell')).toMatchObject({ lowCents: 300, highCents: 400, sites: 1 })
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
