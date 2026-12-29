import { expect, it } from 'vitest'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Specimen } from '@/bindings/Specimen'
import { isAtLeast, receiptOf } from './specimen'

const owned: InventoryItem = {
  assetId: '1',
  item: { name: 'AK-47 | Redline (Field-Tested)', imageUrl: null, category: null, rarityColor: null },
  quantity: 1,
  marketable: true,
  tradable: true,
  tradableAfter: null,
  floatValue: 0.16,
  paintSeed: 1,
  stickers: [
    { name: 'a', scraped: false, imageUrl: null, spot: null },
    { name: 'b', scraped: true, imageUrl: null, spot: null },
  ],
  charm: null,
  charmImageUrl: null,
  nameTag: null,
  inspectUrl: null,
  patientSellCents: null,
  patientSellMarket: null,
  bestSellCents: null,
  bestSellMarket: null,
  instantSellCents: null,
  purchase: null,
}

const value: Specimen = {
  baseCents: 2_000,
  salesKnown: true,
  sales: 40,
  floatFactor: 1.5,
  floatPremiumCents: 1_000,
  betterFloatThan: 0.94,
  fadePercent: null,
  fadeRarity: null,
  stickersCents: 10_000,
  stickersUnpriced: 0,
  stickerShare: null,
  stickerPremiumLowCents: 500,
  stickerPremiumHighCents: 1_500,
  valueCents: 3_500,
  worthMore: true,
}

const plain = (specimen: Specimen, item = owned, asked = true) =>
  receiptOf(specimen, item, asked).map(({ label, note, amount }) => [label, note, amount.replaceAll('\u00a0', ' ')])

it('explains every part of the estimated value', () => {
  expect(plain(value)).toEqual([
    ['Normalpreis', null, '20,00 €'],
    ['Float', 'Besser als 94\u00a0% der letzten 40 Verkäufe', '+10,00 €'],
    ['2 Sticker', '1 davon verkratzt, zählt nicht · Faustregel, nicht gemessen', '+5,00 € bis 15,00 €'],
  ])
})

it('gives no float number without enough sales', () => {
  const unknown = { ...value, salesKnown: false, floatPremiumCents: null, betterFloatThan: null }
  expect(plain(unknown)[1]).toEqual(['Float', 'Zu wenige Verkäufe zum Vergleichen', 'unbekannt'])
  expect(plain({ ...unknown, salesKnown: true, sales: 5, betterFloatThan: 1 })[1]).toEqual(['Float', 'Zu wenige Verkäufe zum Vergleichen', 'unbekannt'])
  expect(plain({ ...value, floatPremiumCents: 0 })[1]![2]).toBe('kein Aufpreis')
  expect(plain(unknown, owned, false).map(([label]) => label)).toEqual(['Normalpreis', '2 Sticker'])
})

it('names the fade and ignores scraped stickers', () => {
  const fade = { ...value, fadePercent: 98.66, fadeRarity: 0.071, stickerPremiumLowCents: 0, stickerPremiumHighCents: 0 }
  const scraped = { ...owned, stickers: [{ name: 'b', scraped: true, imageUrl: null, spot: null }] }
  expect(plain(fade, scraped).slice(2)).toEqual([
    ['Fade 98,7 %', 'Nur 7,1\u00a0% aller Muster sind so gut', 'unbekannt'],
    ['1 Sticker', 'alle verkratzt, zählt nicht', 'kein Aufpreis'],
  ])
  expect([isAtLeast(fade), isAtLeast(value)]).toEqual([true, false])
})

it('says when the price of a sticker is unknown', () => {
  const none = { ...value, stickersCents: 0, stickersUnpriced: 1, stickerPremiumLowCents: 0, stickerPremiumHighCents: 0 }
  expect(plain(none)[2]).toEqual(['2 Sticker', '1 davon verkratzt, zählt nicht · 1 davon ohne bekannten Preis', 'unbekannt'])
  expect(isAtLeast(none)).toBe(true)
})
