import { describe, expect, it } from 'vitest'
import type { Alternative } from '@/bindings/Alternative'
import type { BidTip } from '@/bindings/BidTip'
import type { PricePoint } from '@/bindings/PricePoint'
import type { SaleSignal } from '@/bindings/SaleSignal'
import { describeSignal, salesPace, swingOf } from './signal'
import { alternativeText, bidPrice, daysReached, isBuildable, reachText, typedPrice } from './tips'

const plain = (text: string) => text.replaceAll('\u00a0', ' ')

const signal = (advice: SaleSignal['advice'], trendBps: number | null): SaleSignal => ({
  advice,
  trendBps,
  marketTrendBps: null,
  weekMedianCents: null,
  monthMedianCents: null,
  monthSales: 60,
  listCents: null,
  instantCents: null,
})

const alternative = (kind: Alternative['kind'], differenceCents: number, offers = 5): Alternative => ({
  kind,
  differenceCents,
  variant: {
    item: { name: 'x', imageUrl: null, category: null, rarityColor: null },
    wear: 'Minimal Wear',
    edition: 'statTrak',
    phase: null,
    buy: { lowCents: 1, lowMarketId: 'a', lowMarketName: 'a', highCents: 1, highMarketId: 'a', highMarketName: 'a', offers },
  },
})

const tip: BidTip = {
  marketId: 'csfloat',
  marketName: 'CSFloat',
  url: '',
  bidCents: 8_434,
  bidUsdCents: 9_020,
  costCents: 8_670,
  buyNowCents: 9_323,
  stepKnown: true,
  fetchedAt: 0,
}

describe('price dial', () => {
  it('means the opposite for buyers and sellers', () => {
    expect(describeSignal(signal('priceHigh', 1_100), 'sell').mood).toBe('good')
    expect(describeSignal(signal('priceHigh', 1_100), 'buy').mood).toBe('bad')
    expect(describeSignal(signal('priceLow', -600), 'sell').mood).toBe('bad')
    expect(describeSignal(signal('priceLow', -600), 'buy').mood).toBe('good')
  })

  it('tells only sellers to sell at once', () => {
    expect(describeSignal(signal('sellNow', 700), 'sell').title).toBe('Sofort verkaufen')
    expect(describeSignal(signal('sellNow', 700), 'sell', true)).toMatchObject({ mood: 'calm', title: 'Nicht sofort verkaufen' })
    expect(describeSignal(signal('sellNow', 700), 'buy').title).toBe('Gerade teuer')
    expect(describeSignal(signal('sellNow', 100), 'buy').mood).toBe('calm')
  })

  it('says nothing without enough sales', () => {
    expect(describeSignal(signal('tooFewSales', 900), 'sell').mood).toBe('unknown')
    expect(describeSignal(signal('normal', null), 'buy').mood).toBe('unknown')
  })

  it('never swings further than the scale', () => {
    expect([swingOf(-9_000), swingOf(0), swingOf(750), swingOf(9_000)]).toEqual([-1, 0, 0.5, 1])
  })

  it('describes how often a skin is sold', () => {
    expect(salesPace(0)).toContain('Kein Verkauf')
    expect(salesPace(10)).toBe('Etwa alle 3 Tage ein Verkauf auf Skinport')
    expect(salesPace(31)).toBe('Etwa ein Verkauf am Tag auf Skinport')
    expect(salesPace(300)).toBe('Etwa 10 Verkäufe am Tag auf Skinport')
  })
})

describe('saving tips', () => {
  it('names the difference of an alternative', () => {
    expect(plain(alternativeText(alternative('betterWear', 300)).title)).toBe('Minimal Wear kostet nur 3,00 € mehr')
    expect(plain(alternativeText(alternative('worseWear', -2_000)).title)).toBe('Minimal Wear spart 20,00 €')
    expect(alternativeText(alternative('otherEdition', 0)).title).toBe('StatTrak™, Minimal Wear kostet gleich viel')
    expect(alternativeText(alternative('betterWear', 1, 2)).text).toContain('Nur 2 Seiten haben ihn')
  })

  it('shows the price in the currency of the site', () => {
    expect(plain(bidPrice(tip))).toBe('90,20 $')
    expect(typedPrice(tip)).toBe('90.20')
    expect(typedPrice({ ...tip, bidUsdCents: null })).toBe('84.34')
  })

  it('counts the days on which an offer was as cheap as the bid', () => {
    const now = new Date(2026, 11, 28, 12).getTime()
    const at = (days: number) => new Date(2026, 11, 28 - days, 10).getTime()
    const point = (days: number, askCents: number | null, marketId = 'a'): PricePoint => ({ at: at(days), marketId, askCents, bidCents: null })
    const points = [point(1, 100), point(1, 80, 'b'), point(2, 100), point(3, null), point(4, 90), point(40, 1)]
    expect(daysReached(points, 90, now)).toEqual({ reached: 2, known: 3 })
    expect(reachText({ reached: 2, known: 3 })).toBeNull()
    expect(reachText({ reached: 4, known: 30 })).toBe('An 4 der letzten 30 Tage lag das billigste Angebot so tief wie dein Gebot.')
    expect(reachText({ reached: 0, known: 30 })).toContain('war kein Angebot so günstig')
  })

  it('offers building only where a contract can lead to the skin', () => {
    const details = { minFloat: 0, maxFloat: 1, paintIndex: 1, collections: [{ name: 'c', imageUrl: null }], crates: [] }
    expect(isBuildable('AK-47 | Redline (Field-Tested)', details)).toBe(true)
    expect(isBuildable('Souvenir AK-47 | Redline (Field-Tested)', details)).toBe(false)
    expect(isBuildable('★ Karambit | Fade (Factory New)', details)).toBe(false)
    expect(isBuildable('Kilowatt Case', null)).toBe(false)
  })
})
