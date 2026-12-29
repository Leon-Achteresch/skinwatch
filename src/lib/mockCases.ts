import type { CaseReturn } from '@/bindings/CaseReturn'
import type { PriceSource } from '@/bindings/PriceSource'
import { mockImage } from './mockImages'

const KEY_CENTS = 233
const TIERS = [
  ['#4b69ff', 0.7992],
  ['#8847ff', 0.1598],
  ['#d32ce6', 0.032],
  ['#eb4b4b', 0.0064],
  ['#e4ae39', 0.0026],
] as const
const CASES: [string, number, number, number, number, number[]][] = [
  ['Chroma 3 Case', 327, -1439, 0.052, 107, [40, 171, 1072, 11810, 93149]],
  ['Spectrum 2 Case', 288, -586, 0.047, 113, [35, 117, 1065, 9498, 76047]],
  ['Prisma Case', 126, 243, 0.068, 96, [49, 211, 529, 6542, 38475]],
  ['Glove Case', 1084, 363, 0.051, 21, [136, 495, 3083, 24470, 80265]],
  ['Dreams & Nightmares Case', 98, -200, 0.043, 93, [9, 74, 581, 6208, 35781]],
  ['Snakebite Case', 41, 1388, 0.081, 6, [35, 166, 456, 3755, 13476]],
  ['Fever Case', 71, 142, 0.045, 80, [14, 72, 533, 5015, 29330]],
  ['Gallery Case', 75, 1029, 0.072, 4, [39, 188, 715, 5646, 6591]],
  ['Kilowatt Case', 31, 909, 0.044, 3, [9, 63, 485, 3680, 6591]],
  ['Operation Hydra Case', 2939, 492, 0.083, 23, [750, 1956, 10766, 31410, 80265]],
  ['Fracture Case', 45, 0, 0.044, 30, [10, 58, 455, 3725, 11402]],
  ['Revolution Case', 17, -555, 0.043, 2, [9, 59, 378, 3427, 11934]],
]

export const mockCases = (prices: PriceSource): CaseReturn[] =>
  CASES.map(([name, steamCents, trendBps, winChance, otherPrices, averages]) => {
    const scale = prices === 'steam' ? 1 : 0.8
    const caseCents = Math.round(steamCents * scale)
    const tiers = TIERS.map(([color, chance], place) => ({ color, chance, averageCents: Math.round(averages[place]! * scale) }))
    return {
      item: { name, rarityColor: '#b0c3d9', category: 'Behälter', imageUrl: mockImage(name) },
      quantity: name === 'Kilowatt Case' ? 14 : 0,
      caseCents,
      keyCents: KEY_CENTS,
      sellCents: Math.round(caseCents * 0.87),
      contentsCents: Math.round(tiers.reduce((sum, { chance, averageCents }) => sum + chance * averageCents, 0)),
      winChance,
      trendBps,
      tiers,
      otherPrices: prices === 'steam' ? otherPrices : 0,
    }
  })
