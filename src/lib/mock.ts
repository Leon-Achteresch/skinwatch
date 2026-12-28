import { rangeOf, rankOffers } from '@/features/compare/ranking'
import type { AlertEvent } from '@/bindings/AlertEvent'
import type { AppState } from '@/bindings/AppState'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Comparison } from '@/bindings/Comparison'
import type { FeeProfile } from '@/bindings/FeeProfile'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { MarketStatus } from '@/bindings/MarketStatus'
import type { Offer } from '@/bindings/Offer'
import type { Plan } from '@/bindings/Plan'
import type { PlanStep } from '@/bindings/PlanStep'
import type { SkinVariant } from '@/bindings/SkinVariant'
import type { WatchEntry } from '@/bindings/WatchEntry'
import type { Backend, Commands, CopiedLists, Events } from './api'
import { mockImage } from './mockImages'
import { LOADOUT_ITEMS, mockLoadouts } from './mockLoadouts'
import type { PhoneDevice, PhoneStatus } from './phone'
import type { ConnectionStatus } from './platform'
import { hasPhases, WEARS } from './skins'

const NOW = Date.now()
const MINUTE = 60_000

const SERVER = 'skinwatch.example.de'
const PAIRING_LINK = /^https?:\/\/([^/]+)\/#pair=.+$/

function mockConnection(): ConnectionStatus {
  const query = new URLSearchParams(location.search)
  const online = !query.has('offline')
  if (query.has('phone')) return { device: 'browser', mode: 'remote', server: null, online }
  if (query.has('web')) return { device: 'browser', mode: 'remote', server: SERVER, online }
  const remote = query.has('remote')
  const device = query.has('ios') ? 'ios' : query.has('windows') ? 'windows' : 'mac'
  return {
    device,
    mode: remote ? 'remote' : device === 'ios' ? 'none' : 'local',
    server: remote ? SERVER : null,
    online: remote ? online : device !== 'ios',
  }
}

type MarketSeed = [string, string, Partial<FeeProfile>, Partial<MarketStatus>, number]

const MARKET_SEEDS: MarketSeed[] = [
  ['csfloat', 'CSFloat', { sellBps: 200, payoutBps: 330, depositBps: 280 }, {}, 0.97],
  ['skinport', 'Skinport', { sellBps: 800, sellTiers: [{ fromCents: 100_000, bps: 600 }], balanceReusable: false }, {}, 1],
  ['skinbaron', 'SkinBaron', { sellBps: 1500, sellTiers: [{ fromCents: 99_900, bps: 200 }] }, {}, 1.03],
  ['waxpeer', 'Waxpeer', { sellBps: 600, payoutBps: 150, depositBps: 150, depositFixedCents: 33 }, {}, 1.01],
  ['marketcsgo', 'Market.CSGO', { sellBps: 500, payoutBps: 500, confidence: 'thirdParty' }, {}, 1.08],
  ['lisskins', 'LIS-Skins', { confidence: 'thirdParty' }, {}, 1.02],
  ['dmarket', 'DMarket', { sellBps: 200 }, { health: 'missingKey', hasKey: false, itemCount: 0, updatedAt: null }, 0.99],
  ['buff163', 'BUFF163', { sellBps: 250, confidence: 'unknown', payoutPossible: false }, {}, 0.9],
  ['shadowpay', 'ShadowPay', { sellBps: 500, payoutBps: 500 }, { health: 'failed', error: 'Zeitüberschreitung nach 30 Sekunden' }, 1.04],
  ['steam', 'Steam Market', { sellBps: 1305, payoutPossible: false }, { health: 'stale' }, 1.24],
  ['csmoney', 'CS.Money', { sellBps: 500 }, { health: 'linkOnly', itemCount: 0, updatedAt: null }, 1.05],
]

const FEES: FeeProfile = {
  sellBps: 0,
  sellTiers: [],
  payoutBps: 0,
  payoutFixedCents: 0,
  payoutMinCents: 0,
  instantSellBps: null,
  depositBps: 0,
  depositFixedCents: 0,
  purchaseMinCents: 0,
  balanceReusable: true,
  payoutPossible: true,
  confidence: 'official',
  sourceUrl: 'https://skinport.com/blog/lower-fees-for-everybody',
  note: null,
}

const ITEMS: [string, string, string, number][] = [
  ['AK-47 | Redline (Field-Tested)', '#d32ce6', 'Rifle', 2380],
  ['AWP | Asiimov (Field-Tested)', '#eb4b4b', 'Sniper', 9480],
  ['★ Karambit | Doppler Phase 2 (Factory New)', '#eb4b4b', 'Messer', 151_100],
  ['M4A1-S | Printstream (Minimal Wear)', '#eb4b4b', 'Rifle', 21_490],
  ['Desert Eagle | Blaze (Factory New)', '#d32ce6', 'Pistole', 61_200],
  ['USP-S | Kill Confirmed (Field-Tested)', '#eb4b4b', 'Pistole', 4_710],
  ['StatTrak™ AK-47 | Redline (Field-Tested)', '#d32ce6', 'Rifle', 5_640],
  ['Glock-18 | Fade (Factory New)', '#d32ce6', 'Pistole', 152_000],
  ['★ Sport Gloves | Vice (Field-Tested)', '#eb4b4b', 'Handschuhe', 89_000],
  ['Kilowatt Case', '#b0c3d9', 'Behälter', 31],
  ['Sticker | Crown (Foil)', '#d32ce6', 'Sticker', 64_000],
  ['P250 | Sand Dune (Field-Tested)', '#b0c3d9', 'Pistole', 3],
  ['★ Butterfly Knife', '#eb4b4b', 'Messer', 105_200],
]

const MORE_VARIANTS: typeof ITEMS = [
  ['AK-47 | Redline (Minimal Wear)', '#d32ce6', 'Rifle', 14_830],
  ['AK-47 | Redline (Well-Worn)', '#d32ce6', 'Rifle', 2_210],
  ['AK-47 | Redline (Battle-Scarred)', '#d32ce6', 'Rifle', 2_150],
  ['★ Karambit | Doppler (Factory New)', '#eb4b4b', 'Messer', 144_800],
  ['★ Karambit | Doppler Phase 4 (Factory New)', '#eb4b4b', 'Messer', 148_300],
  ['★ Karambit | Doppler Ruby (Factory New)', '#eb4b4b', 'Messer', 512_000],
]
const FLOAT_LIMITS: Record<string, [number, number]> = {
  'AK-47 | Redline': [0.1, 0.7],
  'AWP | Asiimov': [0.18, 1],
  'Glock-18 | Fade': [0, 0.08],
  '★ Karambit | Doppler': [0, 0.08],
}
const PHASE = / (Phase \d|Ruby|Sapphire|Black Pearl|Emerald)(?= \(|$)/

const familyOf = (name: string) => name.replace(/^(★ )?(StatTrak™ |Souvenir )/, '$1').replace(PHASE, '').replace(/ \([^()]+\)$/, '')

function mockQr() {
  const inFinder = (x: number, y: number) => (x < 8 && y < 8) || (x > 20 && y < 8) || (x < 8 && y > 20)
  const cells = Array.from({ length: 29 * 29 }, (_, index) => [index % 29, Math.floor(index / 29)] as const)
    .filter(([x, y]) => !inFinder(x, y) && (x * 7 + y * 13 + ((x * y) % 5)) % 3 === 0)
    .map(([x, y]) => `M${x} ${y}h1v1h-1z`)
  const finders = [[0, 0], [22, 0], [0, 22]].map(([x, y]) => `M${x} ${y}h7v7h-7zm1 1v5h5v-5zm1 1h3v3h-3z`)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><path fill-rule="evenodd" d="${[...finders, ...cells].join('')}"/></svg>`
}

const percentage = (cents: number, bps: number) => Math.ceil((cents * bps) / 10_000)

export function amountOf(side: PlanStep['side'], priceCents: number, quantity: number, fees: FeeProfile) {
  const sellBps = fees.sellTiers.findLast((tier) => priceCents >= tier.fromCents)?.bps ?? fees.sellBps
  return (side === 'sell' ? priceCents - percentage(priceCents, sellBps) : priceCents) * quantity
}

export function cashFlowOf(steps: PlanStep[], fees: FeeProfile) {
  const total = (side: PlanStep['side'], cents: (priceCents: number) => number) =>
    steps.filter((step) => step.side === side).reduce((sum, { offer, quantity }) => sum + cents(offer.priceCents) * quantity, 0)
  const proceedsCents = total('sell', (cents) => amountOf('sell', cents, 1, fees))
  const purchasesCents = total('buy', (cents) => cents)
  const surplus = fees.balanceReusable ? Math.max(0, proceedsCents - purchasesCents) : proceedsCents
  const shortfall = fees.balanceReusable ? Math.max(0, purchasesCents - proceedsCents) : purchasesCents
  const payable = fees.payoutPossible && surplus >= fees.payoutMinCents
  const payoutCents = payable ? Math.max(0, surplus - percentage(surplus, fees.payoutBps) - fees.payoutFixedCents) : 0
  const depositCents = shortfall ? shortfall + percentage(shortfall, fees.depositBps) + fees.depositFixedCents : 0
  const stuckCents = payoutCents ? 0 : surplus
  return {
    marketId: steps[0]!.offer.marketId,
    marketName: steps[0]!.offer.marketName,
    proceedsCents,
    purchasesCents,
    depositCents,
    payoutCents,
    feesCents:
      total('sell', (cents) => cents) - proceedsCents + (proceedsCents - purchasesCents - stuckCents + depositCents - payoutCents),
    stuckCents,
  }
}

function inServerKeyOrder<T>(value: T): T {
  if (Array.isArray(value)) return value.map(inServerKeyOrder) as T
  if (typeof value !== 'object' || value === null) return value
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
  return Object.fromEntries(entries.map(([key, inner]) => [key, inServerKeyOrder(inner)])) as T
}

export function createMockBackend(): Backend {
  const items: CatalogItem[] = ITEMS.map(([name, rarityColor, category]) => ({ name, rarityColor, category, imageUrl: mockImage(name) }))
  const known = [
    ...items,
    ...MORE_VARIANTS.map(([name, rarityColor, category]) => ({ name, rarityColor, category, imageUrl: mockImage(name) })),
    ...LOADOUT_ITEMS.map(({ item }) => item),
  ]
  const base = new Map([
    ...[...ITEMS, ...MORE_VARIANTS].map(([name, , , cents]) => [name, cents] as const),
    ...LOADOUT_ITEMS.map(({ item, cents }) => [item.name, cents] as const),
  ])
  const byName = (name: string) => known.find((item) => item.name === name) ?? { name, imageUrl: null, category: null, rarityColor: null }
  const handlers = new Map<string, Set<(payload: never) => void>>()
  const emit = <K extends keyof Events>(name: K, payload: Events[K]) => {
    for (const handler of handlers.get(name) ?? []) handler(inServerKeyOrder(payload) as never)
  }

  const state: AppState = {
    account: { steamId: '76561190000000000', name: 'Beispielspieler', avatarUrl: null, verified: true },
    settings: {
      refreshMinutes: 10,
      notifications: true,
      autostart: false,
      planOptions: { maxMarkets: 3, instantOnly: false, confirmedFeesOnly: false },
      onboardingDone: !location.search.includes('onboarding'),
    },
    markets: MARKET_SEEDS.map(([id, name, fees, status]) => ({
      info: {
        id,
        name,
        homepage: `https://${id}.example`,
        kind: id === 'steam' ? 'steam' : id === 'lisskins' ? 'shop' : 'peerToPeer',
        access: status.health === 'linkOnly' ? 'linkOnly' : id === 'dmarket' ? 'requiresKey' : id === 'buff163' ? 'aggregated' : 'public',
        canSell: id !== 'lisskins',
        canBuy: true,
        usableInGermany: id === 'buff163' ? null : true,
        tradeValue: id === 'csmoney',
        keyUrl: id === 'dmarket' ? 'https://dmarket.com' : null,
        note: null,
      },
      fees: { ...FEES, ...fees },
      feesCustomized: false,
      enabled: true,
      hasKey: false,
      health: 'ok',
      error: null,
      itemCount: 27_000 + id.length * 113,
      updatedAt: NOW - 3 * MINUTE,
      ...status,
    })),
    refreshing: false,
    lastRefreshAt: NOW - 3 * MINUTE,
    unseenAlerts: 1,
  }
  if (location.search.includes('onboarding')) state.account = null

  let nextId = 10
  const entry = (id: number, side: WatchEntry['side'], name: string, targetCents: number | null): WatchEntry => ({
    id,
    side,
    item: byName(name),
    quantity: 1,
    targetCents,
    alertEnabled: true,
    inPlan: true,
    createdAt: NOW - id * 3_600_000,
  })
  let entries: WatchEntry[] = location.search.includes('empty')
    ? []
    : [
        entry(1, 'sell', 'Desert Eagle | Blaze (Factory New)', 58_000),
        entry(2, 'sell', 'AK-47 | Redline (Field-Tested)', null),
        entry(3, 'sell', 'M4A1-S | Printstream (Minimal Wear)', 20_000),
        entry(4, 'buy', '★ Karambit | Doppler Phase 2 (Factory New)', 145_000),
        entry(5, 'buy', 'AWP | Asiimov (Field-Tested)', 9_500),
      ]
  const floatOf = (name: string, index: number) => {
    const wear = WEARS.find((candidate) => name.endsWith(`(${candidate.name})`))
    return wear ? wear.from + (wear.to - wear.from) * (0.3 + (index % 5) * 0.137) : null
  }
  const inventory: InventoryItem[] = items.map((item, index) => ({
    assetId: String(1000 + index),
    item,
    quantity: item.name.endsWith('Case') ? 14 : 1,
    marketable: index !== 7,
    tradable: index !== 3 && index !== 7,
    tradableAfter: index === 3 ? NOW + 4 * 86_400_000 : null,
    floatValue: floatOf(item.name, index),
    paintSeed: item.name.endsWith(')') ? (100 + index * 87) % 1000 : null,
    inspectUrl: item.name.endsWith(')') ? 'steam://run/730//+csgo_econ_action_preview%2000180720D30228' : null,
    bestSellCents: null,
    lowestSellCents: null,
    bestSellMarket: null,
  }))
  inventory.push({
    ...inventory[0]!,
    assetId: '2000',
    item: byName('5 Year Veteran Coin'),
    marketable: false,
    tradable: false,
    floatValue: null,
    paintSeed: null,
    inspectUrl: null,
  })
  let alerts: AlertEvent[] = [
    {
      id: 1,
      entryId: 5,
      side: 'buy',
      item: byName('AWP | Asiimov (Field-Tested)'),
      marketName: 'CSFloat',
      totalCents: 9_331,
      targetCents: 9_500,
      url: 'https://csfloat.example',
      at: NOW - 42 * MINUTE,
      seen: false,
    },
  ]

  let connection = mockConnection()
  let unpaired = location.search.includes('unpaired')
  let copied: CopiedLists | null = location.search.includes('copied') ? { entries: 12, loadouts: 2, missed: 0 } : null
  const limited = location.search.includes('limited')
  const device = (id: string, name: string, minutesAgo: number, current = false): PhoneDevice => ({
    id,
    name,
    createdAt: NOW - 5 * 86_400_000,
    lastSeenAt: NOW - minutesAgo * MINUTE,
    current,
  })
  const phone: PhoneStatus =
    connection.mode === 'local'
      ? { enabled: true, url: 'http://192.168.178.20:47800', devices: [device('a1', 'iPhone', 12)] }
      : {
          enabled: true,
          url: `https://${SERVER}`,
          devices: [
            device('b1', 'MacBook', 0, connection.device === 'mac'),
            device('b2', 'iPhone', connection.device === 'mac' ? 12 : 0, connection.device !== 'mac'),
            device('b3', 'Windows-PC im Arbeitszimmer', 3 * 1_440),
          ],
        }
  if (connection.mode !== 'local') {
    for (const [event, online] of [['online', true], ['offline', false]] as const) {
      window.addEventListener(event, () => {
        connection = { ...connection, online }
        emit('connection', online)
      })
    }
  }

  const live = () => state.markets.filter((market) => market.enabled && ['ok', 'stale'].includes(market.health))
  const compare = (name: string): Comparison => {
    const cents = base.get(name)
    const offers = (side: 'sell' | 'buy'): Offer[] =>
      cents === undefined
        ? []
        : live()
            .filter((market) => (side === 'sell' ? market.info.canSell : market.info.canBuy))
            .map((market) => {
              const factor = MARKET_SEEDS.find(([id]) => id === market.info.id)![4]
              const priceCents = Math.max(1, Math.round(cents * factor))
              const { fees } = market
              const tier = fees.sellTiers.findLast((candidate) => priceCents >= candidate.fromCents)
              const totalCents =
                side === 'sell'
                  ? Math.round(priceCents * (1 - (tier?.bps ?? fees.sellBps) / 10_000) * (1 - fees.payoutBps / 10_000))
                  : Math.round(priceCents * (1 + fees.depositBps / 10_000)) + fees.depositFixedCents
              return {
                marketId: market.info.id,
                marketName: market.info.name,
                priceCents,
                askCents: priceCents + (side === 'sell' ? 1 : 0),
                totalCents,
                feeCents: Math.abs(priceCents - totalCents),
                count: 3 + market.info.id.length * 7,
                instant: market.info.kind === 'shop',
                url: `https://${market.info.id}.example/item`,
                fetchedAt: market.updatedAt ?? NOW,
                warnings: [
                  ...(fees.confidence === 'official' ? [] : (['feesUnconfirmed'] as const)),
                  ...(market.health === 'stale' ? (['stale'] as const) : []),
                  ...(fees.payoutPossible || side === 'buy' ? [] : (['noPayoutToGermany'] as const)),
                ],
              }
            })
            .sort((a, b) => (side === 'sell' ? b.totalCents - a.totalCents : a.totalCents - b.totalCents))
    const [sell, buy] = [offers('sell'), offers('buy')]
    return {
      item: byName(name),
      sell,
      bestSell: rankOffers(sell, 'sell').best ?? null,
      bestBuy: rankOffers(buy, 'buy').best ?? null,
      sellNow: offers('sell')
        .filter((offer) => ['marketcsgo', 'buff163', 'csfloat'].includes(offer.marketId))
        .map((offer) => ({
          ...offer,
          instant: true,
          askCents: null,
          priceCents: Math.round(offer.priceCents * 0.88),
          feeCents: Math.round(offer.feeCents * 0.88),
          totalCents: Math.round(offer.totalCents * 0.88),
        })),
      buy,
      links: state.markets
        .filter((market) => market.health === 'linkOnly')
        .map((market) => ({ marketId: market.info.id, marketName: market.info.name, url: `https://${market.info.id}.example/item` })),
    }
  }

  const variantsOf = (name: string): SkinVariant[] =>
    known
      .filter((item) => familyOf(item.name) === familyOf(name))
      .map((item) => {
        const range = rangeOf(compare(item.name), 'buy')
        return {
          item,
          wear: WEARS.find((wear) => item.name.endsWith(`(${wear.name})`))?.name ?? null,
          edition: item.name.includes('StatTrak') ? ('statTrak' as const) : ('normal' as const),
          phase: PHASE.exec(item.name)?.[1] ?? null,
          buy: range && {
            lowCents: range.lowCents,
            lowMarketId: range.best.marketId,
            lowMarketName: range.best.marketName,
            highCents: range.highCents,
            highMarketId: range.best.marketId,
            highMarketName: range.best.marketName,
            offers: range.sites,
          },
        }
      })
      .sort((a, b) => a.edition.localeCompare(b.edition) || (a.phase ?? '').localeCompare(b.phase ?? '') || WEARS.findIndex(({ name: wear }) => wear === a.wear) - WEARS.findIndex(({ name: wear }) => wear === b.wear))

  const plan = (): Plan => {
    const steps = entries
      .filter((candidate) => candidate.inPlan)
      .flatMap((candidate) => {
        const comparison = compare(candidate.item.name)
        const offer = (candidate.side === 'sell' ? comparison.sell : comparison.buy).find(
          (option) => candidate.side === 'buy' || !option.warnings.includes('noPayoutToGermany'),
        )
        if (!offer) return []
        const { side, id: entryId, item, quantity } = candidate
        const { fees } = state.markets.find((market) => market.info.id === offer.marketId)!
        return [{ side, entryId, item, quantity, amountCents: amountOf(side, offer.priceCents, quantity, fees), offer }]
      })
    const cashFlows = [...new Set(steps.map((step) => step.offer.marketId))].map((marketId) =>
      cashFlowOf(
        steps.filter((step) => step.offer.marketId === marketId),
        state.markets.find((market) => market.info.id === marketId)!.fees,
      ),
    )
    const total = (key: 'proceedsCents' | 'purchasesCents' | 'feesCents' | 'payoutCents' | 'depositCents' | 'stuckCents') =>
      cashFlows.reduce((value, flow) => value + flow[key], 0)
    return {
      steps,
      cashFlows: cashFlows.map(({ stuckCents: _, ...flow }) => flow),
      unplaced: [],
      proceedsCents: total('proceedsCents'),
      purchasesCents: total('purchasesCents'),
      feesCents: total('feesCents'),
      netCents: total('payoutCents') - total('depositCents'),
      upfrontCents: total('depositCents'),
      savedVsSingleMarketCents: steps.length > 1 ? 6_420 : null,
      provenOptimal: true,
      gapCents: 0,
      stuckCents: total('stuckCents'),
      computedAt: Date.now(),
    }
  }

  const implementation: { [K in keyof Commands]: (args: Commands[K]['args']) => Commands[K]['result'] } = {
    get_state: () => structuredClone(state),
    refresh_prices: () => {
      state.refreshing = true
      emit('state-changed', structuredClone(state))
      setTimeout(() => {
        state.refreshing = false
        state.lastRefreshAt = Date.now()
        emit('state-changed', structuredClone(state))
        emit('prices-updated', null)
      }, 1200)
      return null
    },
    search_items: ({ query, limit }) => {
      if (location.search.includes('loading') && performance.now() < 8_000) return []
      const words = query.toLowerCase().split(/\s+/)
      return items.filter((item) => words.every((word) => item.name.toLowerCase().includes(word))).slice(0, limit)
    },
    search_skins: ({ query, limit }) => {
      const found = implementation.search_items({ query, limit })
      const families = new Map(found.map((item) => [familyOf(item.name) + item.name.includes('StatTrak'), item]))
      return [...families.values()].map((item) => {
        const family = variantsOf(item.name)
        const edition = family.find((variant) => variant.item.name === item.name)?.edition
        const variants = family.filter((variant) => variant.edition === edition)
        const lows = variants.flatMap(({ buy }) => buy?.lowCents ?? [])
        const single = variants.length === 1 ? variants[0]?.buy : null
        return {
          item,
          variants: variants.length,
          anyPhase: hasPhases(item.name),
          lowCents: lows.length ? Math.min(...lows) : null,
          highCents: single ? single.highCents : lows.length ? Math.max(...lows) : null,
        }
      })
    },
    get_skin: ({ name }) => {
      const variants = variantsOf(name)
      const current = variants.find(({ item }) => item.name === name)
      if (!current) throw { code: 'not_found', message: 'Diesen Skin kennt Skinwatch nicht.' }
      const limits = FLOAT_LIMITS[familyOf(name)]
      return {
        item: current.item,
        variants,
        details: limits
          ? {
              minFloat: limits[0],
              maxFloat: limits[1],
              paintIndex: 282,
              collections: [{ name: 'The Phoenix Collection', imageUrl: null }],
              crates: [{ name: 'Operation Phoenix Weapon Case', imageUrl: mockImage('Kilowatt Case') }],
            }
          : null,
      }
    },
    open_item: () => null,
    compare_item: ({ name }) => {
      if (!base.has(name)) throw { code: 'not_found', message: 'Diesen Skin kennt Skinwatch nicht.' }
      return compare(name)
    },
    item_history: ({ name, days }) => {
      const cents = base.get(name) ?? 1000
      return {
        points: ['csfloat', 'skinport'].flatMap((marketId, series) =>
          Array.from({ length: days }, (_, index) => ({
            at: NOW - (days - index) * 86_400_000,
            marketId,
            askCents: Math.round(cents * (1 + series * 0.04 + Math.sin(index / 4) * 0.05 + index * 0.001)),
            bidCents: null,
          })),
        ),
        sales: [7, 30, 90].map((window) => ({
          days: window,
          medianCents: Math.round(cents * 0.96),
          minCents: Math.round(cents * 0.8),
          maxCents: Math.round(cents * 1.6),
          volume: window * 9,
        })),
      }
    },
    list_entries: () => structuredClone(entries),
    add_entry: ({ entry: next }) => {
      const created = { ...entry(nextId++, next.side, next.name, next.targetCents), quantity: next.quantity, createdAt: Date.now() }
      entries = [...entries, created]
      return created
    },
    update_entry: ({ entry: next }) => {
      entries = entries.map((candidate) => (candidate.id === next.id ? next : candidate))
      return next
    },
    remove_entry: ({ id }) => {
      entries = entries.filter((candidate) => candidate.id !== id)
      return null
    },
    compute_plan: plan,
    ...mockLoadouts(known, variantsOf, () => emit('loadouts-updated', null), location.search.includes('empty')),
    get_inventory: () => {
      if (limited) return { items: [], totalBestCents: 0, hiddenCount: 0, fetchedAt: null }
      const valued = inventory.map((owned) => {
        const best = owned.marketable
          ? compare(owned.item.name).sell.find((offer) => !offer.warnings.includes('noPayoutToGermany'))
          : undefined
        const range = owned.marketable ? rangeOf(compare(owned.item.name), 'sell') : null
        return {
          ...owned,
          bestSellCents: best?.totalCents ?? null,
          lowestSellCents: range?.lowCents ?? null,
          bestSellMarket: best?.marketName ?? null,
        }
      })
      return {
        items: state.account ? valued : [],
        totalBestCents: valued.reduce((total, owned) => total + (owned.bestSellCents ?? 0) * owned.quantity, 0),
        hiddenCount: state.account ? 2 : 0,
        fetchedAt: NOW - 20 * MINUTE,
      }
    },
    refresh_inventory: () => {
      if (limited) throw { code: 'rate_limited', message: 'Steam nimmt gerade keine Anfragen an.' }
      return implementation.get_inventory(undefined)
    },
    import_inventory: ({ json }) => {
      if (!json.trim().startsWith('{')) {
        throw { code: 'invalid_inventory', message: 'Das ist kein Steam-Inventar. Kopiere den ganzen Text der Seite.' }
      }
      return implementation.get_inventory(undefined)
    },
    open_inventory_page: () => null,
    steam_login: () => {
      state.account = { steamId: '76561190000000000', name: 'Beispielspieler', avatarUrl: null, verified: true }
      return state.account
    },
    steam_cancel_login: () => null,
    steam_set_profile: ({ input }) => {
      if (!input.includes('steamcommunity.com') && !/^\d{17}$/.test(input)) {
        throw { code: 'invalid_profile', message: 'Dieses Steam-Profil wurde nicht gefunden.' }
      }
      state.account = { steamId: '76561190000000000', name: 'Beispielspieler', avatarUrl: null, verified: false }
      return state.account
    },
    steam_logout: () => {
      state.account = null
      return null
    },
    set_market_enabled: ({ id, enabled }) => {
      const market = state.markets.find((candidate) => candidate.info.id === id)!
      market.enabled = enabled
      const seed = MARKET_SEEDS.find(([seedId]) => seedId === id)!
      market.health = enabled ? (seed[3].health ?? 'ok') : 'disabled'
      return null
    },
    set_market_key: ({ id, key }) => {
      const market = state.markets.find((candidate) => candidate.info.id === id)!
      market.hasKey = key !== null
      market.health = key === null ? 'missingKey' : 'ok'
      return null
    },
    set_market_fees: ({ id, fees }) => {
      const market = state.markets.find((candidate) => candidate.info.id === id)!
      const seed = MARKET_SEEDS.find(([seedId]) => seedId === id)!
      market.fees = fees ? { ...fees, confidence: 'user' } : { ...FEES, ...seed[2] }
      market.feesCustomized = fees !== null
      return null
    },
    update_settings: ({ settings }) => {
      state.settings = settings
      emit('state-changed', structuredClone(state))
      return settings
    },
    list_alerts: () => structuredClone(alerts),
    mark_alerts_seen: () => {
      alerts = alerts.map((alert) => ({ ...alert, seen: true }))
      state.unseenAlerts = 0
      return null
    },
    open_url: () => null,
    show_main_window: () => null,
    phone_status: () => phone,
    phone_set_enabled: ({ enabled }) => {
      phone.enabled = enabled
      phone.url = enabled ? 'http://192.168.178.20:47800' : null
      return phone
    },
    phone_create_pairing: () => ({
      url: `${phone.url}/#pair=7KQ2-MX4T-B9WD`,
      qrSvg: mockQr(),
      expiresAt: Date.now() + 5 * MINUTE,
    }),
    phone_revoke: ({ id }) => {
      phone.devices = phone.devices.filter((known) => known.id !== id)
      return phone
    },
    connection_status: () => connection,
    connection_open: ({ link }) => {
      const server = PAIRING_LINK.exec(link)?.[1]
      if (!server) throw { code: 'invalid_link', message: 'Das ist kein Link von Skinwatch.' }
      unpaired = false
      connection = { ...connection, mode: 'remote', server, online: true }
      return connection
    },
    connection_login: ({ server, password }) => {
      if (password === 'falsch') throw { code: 'invalid_login', message: 'E-Mail oder Passwort stimmt nicht.' }
      unpaired = false
      connection = { ...connection, mode: 'remote', server: server.replace(/^https:\/\//, '') || SERVER, online: true }
      return connection
    },
    connection_has_login: () => !location.search.includes('nologin'),
    connection_copied: () => {
      const told = copied
      copied = null
      return told
    },
    connection_close: () => {
      if (connection.device === 'browser') unpaired = true
      else connection = { ...connection, mode: connection.device === 'ios' ? 'none' : 'local', server: null }
      return connection
    },
  }

  return {
    call: async (name, ...args) => {
      await new Promise((resolve) => setTimeout(resolve, import.meta.env.MODE === 'test' ? 0 : 120))
      if (!name.startsWith('connection_')) {
        if (unpaired) throw { code: 'unpaired', message: 'Dieses Gerät ist nicht gekoppelt.' }
        if (!connection.online) throw { code: 'offline', message: 'Der Server ist nicht erreichbar.' }
      }
      return structuredClone(inServerKeyOrder(implementation[name](args[0] as never)))
    },
    on: async (name, handler) => {
      const set = handlers.get(name) ?? new Set()
      set.add(handler as never)
      handlers.set(name, set)
      const link = new URLSearchParams(location.search).get('link')
      if (name === 'open-pairing' && link) handler(link as never)
      return () => void set.delete(handler as never)
    },
  }
}
