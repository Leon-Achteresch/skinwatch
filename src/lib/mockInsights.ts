import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Comparison } from '@/bindings/Comparison'
import type { Contract } from '@/bindings/Contract'
import type { ContractPick } from '@/bindings/ContractPick'
import type { PriceSource } from '@/bindings/PriceSource'
import type { SaleSignal } from '@/bindings/SaleSignal'
import type { SkinVariant } from '@/bindings/SkinVariant'
import type { WatchEntry } from '@/bindings/WatchEntry'
import type { Commands } from './api'
import { mockCases } from './mockCases'
import { wearNamed } from './skins'

type InsightCommands = 'skin_insights' | 'specimen' | 'list_bargains' | 'swap_options' | 'check_contract' | 'build_plan' | 'list_cases'

const USD_PER_EUR = 1.08
const HOUR = 3_600_000
const SIGNALS: Record<string, Partial<SaleSignal>> = {
  'AK-47 | Redline (Field-Tested)': { advice: 'priceHigh', trendBps: 1_120 },
  'AWP | Asiimov (Field-Tested)': { advice: 'priceLow', trendBps: -780 },
  'M4A1-S | Printstream (Minimal Wear)': { advice: 'sellNow', trendBps: 140 },
  '★ Karambit | Doppler Phase 2 (Factory New)': { advice: 'tooFewSales', trendBps: null, monthSales: 6 },
}
const OUTCOMES: [string, number, number, number][] = [
  ['AWP | Asiimov (Field-Tested)', 0.25, 0.27, 9_100],
  ['USP-S | Kill Confirmed (Field-Tested)', 0.25, 0.24, 4_400],
  ['M4A1-S | Printstream (Minimal Wear)', 0.5, 0.149, 2_050],
]
const OUTCOMES_OF: Record<string, typeof OUTCOMES> = {
  'AK-47 | Slate (Field-Tested)': [
    ['M4A1-S | Decimator (Factory New)', 0.4, 0.061, 9_400],
    ['Glock-18 | Vogue (Minimal Wear)', 0.3, 0.121, 2_640],
    ['USP-S | Cortex (Minimal Wear)', 0.3, 0.114, 1_480],
  ],
  'USP-S | Cortex (Well-Worn)': [
    ['AWP | Neo-Noir (Factory New)', 0.5, 0.068, 8_730],
    ['Desert Eagle | Printstream (Minimal Wear)', 0.3, 0.092, 5_080],
    ['MAC-10 | Neon Rider (Factory New)', 0.2, 0.055, 1_330],
  ],
  'Glock-18 | Vogue (Battle-Scarred)': [
    ['M4A4 | Neo-Noir (Factory New)', 0.35, 0.064, 6_910],
    ['AK-47 | Neon Rider (Minimal Wear)', 0.35, 0.112, 5_180],
    ['MP9 | Starlight Protector (Field-Tested)', 0.3, 0.221, 1_050],
  ],
  'M4A1-S | Decimator (Field-Tested)': [
    ['AK-47 | Vulcan (Minimal Wear)', 0.35, 0.147, 36_900],
    ['AWP | Neo-Noir (Minimal Wear)', 0.65, 0.119, 4_410],
  ],
  'AK-47 | Safari Mesh (Field-Tested)': [
    ['AK-47 | Slate (Battle-Scarred)', 0.6, 0.512, 374],
    ['P250 | Sand Dune (Field-Tested)', 0.4, 0.224, 3],
  ],
}

interface Source {
  compare: (name: string) => Comparison
  variantsOf: (name: string) => SkinVariant[]
  byName: (name: string) => CatalogItem
  entries: () => WatchEntry[]
  empty: boolean
}

export function mockInsights({ compare, variantsOf, byName, entries, empty }: Source): {
  [K in InsightCommands]: (args: Commands[K]['args']) => Commands[K]['result']
} {
  const buyCents = (name: string) => compare(name).buy[0]?.totalCents ?? null
  const sellCents = (name: string) => compare(name).bestSell?.totalCents ?? null

  const contractOf = (picks: ContractPick[], prices: PriceSource): Contract => {
    const scale = prices === 'steam' ? 1 : 0.85
    const size = 10
    const scaled = (cents: number | null) => cents && Math.round(cents * scale)
    const inputs = picks.map(({ name, floatValue, owned }) => {
      const { from, to } = wearNamed(name.match(/\(([^()]+)\)$/)?.[1] ?? null) ?? { from: 0, to: 1 }
      const floatKnown = floatValue !== null && floatValue >= from && floatValue < to
      return {
        item: byName(name),
        floatValue: floatKnown ? floatValue : (from + to) / 2,
        floatKnown,
        costCents: scaled(owned ? sellCents(name) : buyCents(name)),
      }
    })
    const costs = inputs.map(({ costCents }) => costCents ?? 0)
    const costCents = costs.reduce((sum, cents) => sum + cents, 0)
    const outcomes = (OUTCOMES_OF[picks[0]?.name ?? ''] ?? OUTCOMES).map(([name, chance, floatValue, netCents]) => ({
      item: byName(name),
      chance,
      floatValue,
      netCents: Math.round(netCents * scale),
      nearBorder: floatValue === 0.149,
    }))
    const full = picks.length === size
    return {
      size,
      inputs,
      outcomes,
      costCents,
      expectedCents: full ? Math.round(outcomes.reduce((sum, { chance, netCents }) => sum + chance * netCents, 0) - costCents) : null,
      winChance: full ? outcomes.reduce((sum, { chance, netCents }) => sum + (netCents > costCents ? chance : 0), 0) : null,
      otherPrices: 0,
    }
  }

  return {
    skin_insights: ({ names }) =>
      names.map((name) => {
        const { item, buy, bestSell, sellNow } = compare(name)
        const now = buy[0]
        const middle = Math.round((now?.priceCents ?? 0) * 0.98)
        const signal: SaleSignal = {
          advice: 'normal',
          trendBps: 120,
          marketTrendBps: 310,
          weekMedianCents: middle,
          monthMedianCents: middle,
          monthSales: 214,
          listCents: bestSell?.totalCents ?? null,
          instantCents: sellNow[0]?.totalCents ?? null,
          ...SIGNALS[name],
        }
        signal.weekMedianCents = Math.round(middle * (1 + (signal.trendBps ?? 0) / 10_000))
        const bidCents = Math.round((now?.priceCents ?? 0) * 0.92)
        const bid = now && now.totalCents > 1_000
          ? {
              marketId: 'csfloat',
              marketName: 'CSFloat',
              url: 'https://csfloat.example/item',
              bidCents,
              bidUsdCents: Math.round(bidCents * USD_PER_EUR),
              costCents: Math.round(bidCents * 1.028),
              buyNowCents: now.totalCents,
              stepKnown: true,
              fetchedAt: Date.now() - 5 * HOUR,
            }
          : null
        const variants = variantsOf(name)
        const own = variants.find((variant) => variant.item.name === name)
        const ownCents = own?.buy?.lowCents ?? 0
        const alternatives = variants.flatMap((variant) => {
          const cents = variant.buy?.lowCents
          if (!cents || variant.item.name === name || cents > ownCents * 1.05 || (own?.phase && !variant.phase)) return []
          const kind = variant.edition === own?.edition && variant.phase === own.phase ? ('worseWear' as const) : ('otherEdition' as const)
          return [{ kind, variant, differenceCents: cents - ownCents }]
        })
        return {
          item,
          signal,
          bid,
          bidWithBalance: bid && { ...bid, costCents: bidCents, buyNowCents: now!.priceCents },
          alternatives: alternatives.slice(0, 3),
        }
      }),
    specimen: ({ query: { name, floatValue, stickers, askSales } }) => {
      const baseCents = sellCents(name)
      const special = floatValue !== null && floatValue < 0.2
      const isFade = name.includes('Fade')
      const factor = askSales && special ? 1.42 : askSales ? 1 : null
      const floatPremiumCents = baseCents !== null && factor !== null ? Math.round(baseCents * (factor - 1)) : null
      const stickersCents = stickers.filter(({ scraped }) => !scraped).length * 12_000
      const [low, high] = [Math.round(stickersCents * 0.05), Math.round(stickersCents * 0.15)]
      const premium = (floatPremiumCents ?? 0) + low
      return {
        baseCents,
        salesKnown: askSales,
        sales: askSales ? 40 : 0,
        floatFactor: factor,
        floatPremiumCents,
        betterFloatThan: askSales && floatValue !== null ? (special ? 0.94 : 0.41) : null,
        fadePercent: isFade ? 98.7 : null,
        fadeRarity: isFade ? 0.071 : null,
        stickersCents,
        stickersUnpriced: 0,
        stickerShare: null,
        stickerPremiumLowCents: low,
        stickerPremiumHighCents: high,
        valueCents: baseCents === null ? null : baseCents + premium,
        worthMore: baseCents !== null && premium >= Math.max(200, baseCents / 10),
      }
    },
    list_bargains: () =>
      [
        ['Desert Eagle | Blaze (Factory New)', 0.87, false],
        ['USP-S | Kill Confirmed (Field-Tested)', 0.9, false],
        ['M4A1-S | Printstream (Minimal Wear)', 0.94, false],
        ['AWP | Asiimov (Field-Tested)', 0.91, false],
        ['P250 | Sand Dune (Field-Tested)', 0.33, true],
      ].flatMap(([name, share, checkFirst]) => {
        const { item, buy } = compare(name as string)
        const [offer] = buy
        if (!offer) return []
        const referenceCents = Math.round(offer.totalCents / (share as number))
        return [
          {
            item,
            offer,
            referenceCents,
            weekSales: 38,
            resaleCents: Math.round(referenceCents * 0.98),
            checkFirst: checkFirst as boolean,
            wanted: entries().some((entry) => entry.side === 'buy' && entry.item.name === name),
          },
        ]
      }).sort((a, b) => Number(a.checkFirst) - Number(b.checkFirst) || Number(b.wanted) - Number(a.wanted)),
    swap_options: () => {
      const wished = entries().find((entry) => entry.side === 'buy' && entry.item.name.startsWith('AWP'))
      const given = entries().filter((entry) => entry.side === 'sell' && entry.item.name.startsWith('AK-47'))
      const buy = wished && buyCents(wished.item.name)
      if (!wished || !given.length || !buy) return []
      const loss = given.reduce((sum, { item }) => sum + (sellCents(item.name) ?? 0), 0)
      return [
        {
          marketId: 'lootfarm',
          marketName: 'LOOT.Farm',
          url: 'https://loot.farm/',
          wanted: wished.item,
          given: given.map(({ item, quantity }) => ({
            item,
            quantity,
            creditCents: Math.round(buy * 1.05),
            lossCents: sellCents(item.name) ?? 0,
          })),
          needCents: buy,
          creditCents: Math.round(buy * 1.05),
          lossCents: loss,
          buyCents: buy,
        },
      ]
    },
    check_contract: ({ picks, prices }) => {
      if (picks.some(({ name }) => name.startsWith('★') || !name.endsWith(')'))) {
        throw { code: 'invalid_input', message: 'Dieser Skin geht nicht in einen Vertrag.' }
      }
      return contractOf(picks, prices)
    },
    build_plan: ({ name }) => {
      const cost = buyCents(name)
      if (name.startsWith('★') || cost === null) return null
      const input = 'USP-S | Kill Confirmed (Field-Tested)'
      const contract = contractOf(Array.from({ length: 10 }, () => ({ name: input, floatValue: null, owned: false })), 'markets')
      return { contract, chance: 0.25, costPerHitCents: Math.round(cost * 1.34), buyCents: cost }
    },
    list_cases: ({ prices }) => (empty ? [] : mockCases(prices)),
  }
}
