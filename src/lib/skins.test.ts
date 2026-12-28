import { expect, it } from 'vitest'
import type { SkinVariant } from '@/bindings/SkinVariant'
import type { Comparison } from '@/bindings/Comparison'
import type { Offer } from '@/bindings/Offer'
import { imageSources } from './images'
import { acceptAnyPhase, isTrustworthy } from './labels'
import { patternOf } from '@/features/skin/pattern'
import { pickVariant, possibleFloats, wearNamed, withoutPhase } from './skins'

const variant = (wear: string, edition: SkinVariant['edition'] = 'normal', phase: string | null = null): SkinVariant => ({
  item: { name: [edition, phase, wear].join(' '), imageUrl: null, category: null, rarityColor: null },
  wear,
  edition,
  phase,
  buy: null,
})

it('keeps edition and phase and takes the nearest wear that exists', () => {
  const variants = [
    variant('Field-Tested'),
    variant('Battle-Scarred'),
    variant('Minimal Wear', 'statTrak'),
    variant('Factory New', 'statTrak'),
  ]
  const from = { edition: 'normal', phase: null, wear: 'Field-Tested' } as const
  expect(pickVariant(variants, from, { edition: 'statTrak' })?.wear).toBe('Minimal Wear')
  expect(pickVariant(variants, from, { wear: 'Battle-Scarred' })?.edition).toBe('normal')
  expect(pickVariant(variants, from, { edition: 'souvenir' })).toBeUndefined()
})

it('cuts each wear to the floats the skin can have', () => {
  const asiimov = { minFloat: 0.18, maxFloat: 1 }
  const floats = (name: string) => possibleFloats(wearNamed(name)!, asiimov)
  expect(floats('Factory New')).toBeNull()
  expect(floats('Minimal Wear')).toBeNull()
  expect(floats('Field-Tested')).toEqual({ from: 0.18, to: 0.38 })
  expect(floats('Battle-Scarred')).toEqual({ from: 0.45, to: 1 })
})

it('removes the phase only from finishes that have phases', () => {
  expect(withoutPhase('★ Karambit | Doppler Phase 2 (Factory New)')).toBe('★ Karambit | Doppler (Factory New)')
  expect(withoutPhase('★ Bayonet | Gamma Doppler Emerald (Factory New)')).toBe('★ Bayonet | Gamma Doppler (Factory New)')
  expect(withoutPhase('MP9 | Ruby Poison Dart (Factory New)')).toBe('MP9 | Ruby Poison Dart (Factory New)')
  expect(withoutPhase('USP-S | Ruby (Factory New)')).toBe('USP-S | Ruby (Factory New)')
})

it('asks Steam for a small picture first and falls back to the original', () => {
  const steam = 'https://community.steamstatic.com/economy/image/abc'
  expect(imageSources(`${steam}/360fx360f`, 'small')).toEqual([`${steam}/128fx128f`, steam])
  expect(imageSources(`${steam}/360fx360f`, 'full')).toEqual([steam])
  expect(imageSources('https://example.com/a.png', 'large')).toEqual(['https://example.com/a.png'])
})

it('accepts a price for any phase only when no phase was asked for', () => {
  const offer = { totalCents: 100_000, instant: false, warnings: ['lowSupply', 'anyPhase'] } as unknown as Offer
  const compared = (name: string) =>
    acceptAnyPhase({ item: { name }, sell: [offer], sellNow: [], buy: [offer], links: [], bestSell: null, bestBuy: offer } as unknown as Comparison)
  expect(isTrustworthy('buy', compared('★ Karambit | Doppler (Factory New)').buy[0]!)).toBe(true)
  expect(compared('★ Karambit | Doppler (Factory New)').bestBuy?.warnings).toEqual(['lowSupply'])
  expect(isTrustworthy('buy', compared('★ Karambit | Doppler Ruby (Factory New)').buy[0]!)).toBe(false)
  expect(isTrustworthy('sell', { ...offer, instant: true })).toBe(true)
})

it('says only for the real finishes that the pattern decides the price', () => {
  const matters = (title: string) => patternOf(title).matters
  expect(['Fade', 'Marble Fade', 'Gamma Doppler Phase 1', 'Doppler Ruby', 'Case Hardened', 'Heat Treated', 'Crimson Web'].filter(matters)).toHaveLength(7)
  expect(['Faded Zebra', 'Amber Fade', 'Acid Fade', 'Crossfade', 'Slaughter', 'Redline'].filter(matters)).toEqual([])
})
