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
import type { Profile } from '@/bindings/Profile'
import type { SkinVariant } from '@/bindings/SkinVariant'
import type { WatchEntry } from '@/bindings/WatchEntry'
import type { Account, Backend, Commands, CopiedLists, Events, Legal, ServiceStatus, UpdateStatus } from './api'
import { mockDepot } from './mockDepot'
import { MOCK_CHARM, mockFloats, mockStickers } from './mockFloats'
import { mockImage } from './mockImages'
import { mockInsights } from './mockInsights'
import { LOADOUT_ITEMS, mockLoadouts } from './mockLoadouts'
import { mockLooks } from './mockLooks'
import { mockMatches } from './mockMatches'
import { mockTradeUps } from './mockTradeUps'
import type { ConnectionStatus } from './platform'
import { hasPhases, WEARS } from './skins'

const NOW = Date.now()
const MINUTE = 60_000

const SERVER = 'skinwatch.example.de'

function mockConnection(): ConnectionStatus {
  const query = new URLSearchParams(location.search)
  return {
    device: query.has('ios') ? 'ios' : query.has('windows') ? 'windows' : query.has('web') ? 'browser' : 'mac',
    mode: query.has('login') ? 'none' : 'remote',
    online: !query.has('offline'),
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
  const byName = (name: string) => known.find((item) => item.name === name) ?? { name, imageUrl: mockImage(name), category: null, rarityColor: null }
  const handlers = new Map<string, Set<(payload: never) => void>>()
  const emit = <K extends keyof Events>(name: K, payload: Events[K]) => {
    for (const handler of handlers.get(name) ?? []) handler(inServerKeyOrder(payload) as never)
  }

  const isOwner = !location.search.includes('gast')
  const empty = location.search.includes('empty')
  const state: AppState = {
    isOwner,
    account: { steamId: '76561190000000000', name: 'Beispielspieler', avatarUrl: null, verified: true },
    settings: {
      refreshMinutes: 10,
      notifications: true,
      autostart: false,
      planOptions: { maxMarkets: 3, instantOnly: false, confirmedFeesOnly: false, onlyRegistered: false },
      onboardingDone: !location.search.includes('onboarding'),
      muted: [],
    },
    markets: MARKET_SEEDS.filter(([, , , { health }]) => isOwner || health !== 'missingKey').map(([id, name, fees, status]) => ({
      info: {
        id,
        name,
        homepage: `https://${id}.example`,
        kind: id === 'steam' ? 'steam' : id === 'lisskins' ? 'shop' : 'peerToPeer',
        access: status.health === 'linkOnly' ? 'linkOnly' : id === 'dmarket' ? 'requiresKey' : id === 'csfloat' ? 'optionalKey' : id === 'buff163' ? 'aggregated' : 'public',
        canSell: id !== 'lisskins',
        canBuy: true,
        usableInGermany: id === 'buff163' ? null : true,
        tradeValue: id === 'csmoney',
        keyUrl: id === 'dmarket' ? 'https://dmarket.com' : id === 'csfloat' ? 'https://csfloat.com/profile' : null,
        note: null,
      },
      fees: { ...FEES, ...fees },
      feesCustomized: false,
      enabled: true,
      registered: !empty && id === 'csfloat',
      hasKey: id === 'csfloat' && !location.search.includes('nokey'),
      health: 'ok',
      error: null,
      itemCount: 27_000 + id.length * 113,
      updatedAt: NOW - 3 * MINUTE,
      ...status,
    })),
    refreshing: false,
    lastRefreshAt: NOW - 3 * MINUTE,
    unseenAlerts: empty ? 0 : 1,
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
  let entries: WatchEntry[] = empty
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
    stickers: index === 0 ? mockStickers(4) : index === 1 ? mockStickers(1) : [],
    charm: index === 0 ? MOCK_CHARM : null,
    charmImageUrl: index === 0 ? mockImage(MOCK_CHARM) : null,
    nameTag: index === 0 ? 'Bis der Arzt kommt' : index === 2 ? 'Müller' : null,
    bestSellCents: null,
    patientSellCents: null,
    patientSellMarket: null,
    bestSellMarket: null,
    instantSellCents: null,
    purchase: null,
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
  let copied: CopiedLists | null = location.search.includes('copied')
    ? { entries: 12, loadouts: 2, inventory: true, missed: 0 }
    : null
  const limited = location.search.includes('limited')
  let hidden = 2
  let update: UpdateStatus = { checking: false, failed: false, ready: null }
  let service: ServiceStatus = { available: true, active: true, deliveredAt: NOW - 4 * MINUTE, markets: 38 }
  const signedIn = (id: string, name: string, minutesAgo: number, current: boolean) => ({
    id,
    name,
    createdAt: NOW - 5 * 86_400_000,
    lastSeenAt: NOW - minutesAgo * MINUTE,
    current,
    push: false,
  })
  const account: Account = {
    email: 'ich@example.org',
    url: `https://${SERVER}`,
    devices: [signedIn('b1', 'Mac', 0, connection.device !== 'ios'), signedIn('b2', 'iPhone', 12, connection.device === 'ios')],
    selfService: true,
    recoveryAt: null,
  }
  const here = () => account.devices.find(({ current }) => current)!
  const checkPassword = (password: string) => {
    if (password === 'falsch') throw { code: 'invalid_login', message: 'Das Passwort stimmt nicht.' }
  }
  let profile: Profile = {
    name: empty ? '' : 'Alex',
    picture: empty ? 'steam' : 'skin',
    photo: null,
    favorite: empty ? null : byName('★ Karambit | Doppler Phase 2 (Factory New)'),
    badges: empty ? {} : { steam: NOW - 40 * 86_400_000, goal: NOW - 39 * 86_400_000 },
    since: NOW - (empty ? 0 : 40) * 86_400_000,
  }
  let legal: Legal = {
    operator: 'Alex Beispiel\nMusterstraße 1\n12345 Musterstadt\n\nE-Mail: hallo@example.org',
    hosting: 'Beispiel Hosting GmbH, Musterstadt, Deutschland',
  }
  for (const [event, online] of [['online', true], ['offline', false]] as const) {
    window.addEventListener(event, () => {
      connection = { ...connection, online }
      emit('connection', online)
    })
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

  const planOf = (wanted: Pick<WatchEntry, 'id' | 'side' | 'item' | 'quantity'>[], marketId?: string): Plan => {
    const steps = wanted
      .flatMap((candidate) => {
        const comparison = compare(candidate.item.name)
        const offer = (candidate.side === 'sell' ? comparison.sell : comparison.buy).find(
          (option) => (candidate.side === 'buy' || !option.warnings.includes('noPayoutToGermany')) && (marketId ?? option.marketId) === option.marketId,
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
      unplaced: wanted
        .filter(({ id }) => !steps.some(({ entryId }) => entryId === id))
        .map(({ id, side, item }) => ({ entryId: id, side, item, reason: 'noOffer' })),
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

  const valued = () =>
    inventory.map((owned): InventoryItem => {
      const priced = owned.marketable ? compare(owned.item.name) : null
      const best = priced?.sell.find((offer) => !offer.warnings.includes('noPayoutToGermany'))
      return {
        ...owned,
        bestSellCents: best?.totalCents ?? null,
        patientSellCents: best ? Math.round(best.totalCents * 1.14) : null,
        patientSellMarket: best ? 'CSFloat' : null,
        bestSellMarket: best?.marketName ?? null,
        instantSellCents: priced?.sellNow[0]?.totalCents ?? null,
        purchase: depot.purchaseOf(owned.assetId),
      }
    })
  const totals = () => {
    const items = valued()
    const sum = (cents: (owned: InventoryItem) => number | null) =>
      items.reduce((total, owned) => total + (cents(owned) ?? 0) * owned.quantity, 0)
    return { waitCents: sum((owned) => owned.bestSellCents), instantCents: sum((owned) => owned.instantSellCents), pieces: sum(() => 1) }
  }
  const depot = mockDepot({ now: NOW, inventory, byName, totals, changed: () => emit('inventory-updated', null), empty })

  const insights = mockInsights({ compare, variantsOf, byName, entries: () => entries, empty })
  const implementation: { [K in keyof Commands]: (args: Commands[K]['args']) => Commands[K]['result'] } = {
    get_state: () => structuredClone(state),
    ...mockMatches({ now: NOW, empty, changed: () => emit('matches-updated', null) }),
    ...mockFloats({ priceOf: (name) => compare(name).buy[0]?.totalCents ?? 5_000, imageOf: (name) => byName(name).imageUrl }),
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
    worn_skins: ({ skins }) =>
      skins.map(({ weapon }) => {
        const item = known.find(({ name }) => name.replace('★ ', '').startsWith(`${weapon} |`))
        return item ? { item, colors: ['#8f2f2a', '#26282b', '#c9c4bb'] } : null
      }),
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
    compute_plan: () => planOf(entries.filter(({ inPlan }) => inPlan)),
    ...insights,
    ...mockTradeUps(insights.check_contract, () => emit('trade-ups-updated', null), empty),
    ...depot.commands,
    ...mockLooks({
      byName,
      rangeOf: (name) => variantsOf(name).find(({ item }) => item.name === name)?.buy ?? null,
      isOwned: (name) => inventory.some(({ item }) => item.name === name),
      changed: () => emit('looks-updated', null),
      empty,
    }),
    match_skins: ({ wish }) => {
      const options = implementation.loadout_options({ group: wish.group, weapon: wish.weapon })
      return options
        .toSorted((a, b) => b.item.name.length - a.item.name.length)
        .slice(0, wish.limit)
        .map((option, index) => ({ ...option, score: Math.max(0, 94 - index * 6) }))
    },
    one_site_deals: ({ buy, sell }) => {
      const wanted = [...buy.map((wish) => ({ ...wish, side: 'buy' as const })), ...sell.map((wish) => ({ ...wish, side: 'sell' as const }))].map(
        ({ name, quantity, side }, index) => ({ id: index + 1, side, item: byName(name), quantity }),
      )
      return live()
        .map(({ info, registered, fees }) => ({
          marketId: info.id,
          marketName: info.name,
          registered,
          payoutPossible: fees.payoutPossible,
          balanceReusable: fees.balanceReusable,
          trades: info.tradeValue,
          plan: planOf(wanted, info.id),
        }))
        .filter(({ plan }) => plan.steps.length > 0)
        .sort((a, b) => a.plan.unplaced.length - b.plan.unplaced.length || Number(b.registered) - Number(a.registered) || b.plan.netCents - a.plan.netCents)
    },
    ...mockLoadouts(known, variantsOf, () => emit('loadouts-updated', null), empty),
    get_inventory: () => {
      if (limited || !state.account) return { items: [], totalBestCents: 0, hiddenCount: 0, fetchedAt: null }
      return { items: valued(), totalBestCents: totals().waitCents, hiddenCount: hidden, fetchedAt: NOW - 20 * MINUTE }
    },
    refresh_inventory: () => {
      if (limited) throw { code: 'rate_limited', message: 'Steam nimmt gerade keine Anfragen an.' }
      return implementation.get_inventory(undefined)
    },
    import_inventory: ({ json }) => {
      if (!json.trim().startsWith('{')) {
        throw { code: 'invalid_inventory', message: 'Das ist kein Steam-Inventar. Kopiere den ganzen Text der Seite.' }
      }
      if (/"contextid":"16"/.test(json)) hidden = 0
      return implementation.get_inventory(undefined)
    },
    load_own_inventory: () => {
      hidden = 0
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
    set_market_registered: ({ id, registered }) => {
      state.markets.find((candidate) => candidate.info.id === id)!.registered = registered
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
    list_alerts: () => (empty ? [] : structuredClone(alerts)),
    mark_alerts_seen: () => {
      alerts = alerts.map((alert) => ({ ...alert, seen: true }))
      depot.markSeen()
      state.unseenAlerts = 0
      return null
    },
    open_url: () => null,
    show_main_window: () => null,
    viewer_link: () => {
      const url: string | undefined = import.meta.env.VITE_VIEWER_URL
      if (!url) throw { code: 'viewer_unavailable', message: 'Die 3D-Ansicht ist hier nicht eingerichtet.' }
      return { url }
    },
    get_account: () => account,
    remove_device: ({ id }) => {
      account.devices = account.devices.filter((known) => known.id !== id)
      return account
    },
    create_ai_key: ({ name }) => {
      const id = `ai${nextId++}`
      account.devices = [...account.devices, { ...signedIn(id, name, 0, false), createdAt: Date.now(), lastSeenAt: Date.now(), ai: true }]
      return { token: `skinwatch_${'4f8a1c7e'.repeat(8)}`, account }
    },
    sign_out_others: () => {
      account.devices = [here()]
      return account
    },
    change_password: ({ current, signOutOthers }) => {
      checkPassword(current)
      if (signOutOthers) {
        account.devices = [here()]
        account.recoveryAt = null
      }
      return account
    },
    change_email: ({ password, email }) => {
      checkPassword(password)
      if (email === 'vergeben@example.org') throw { code: 'account_exists', message: 'Mit dieser E-Mail gibt es schon ein Konto.' }
      account.email = email
      return account
    },
    create_recovery_code: ({ password }) => {
      checkPassword(password)
      account.recoveryAt = Date.now()
      return { code: 'K7QF-2M9X-R4TB-8WHC' }
    },
    delete_account: ({ password }) => {
      checkPassword(password)
      return (connection = { ...connection, mode: 'none' })
    },
    export_account: () => null,
    get_profile: () => profile,
    save_profile: ({ profile: { favorite, ...draft } }) => {
      profile = { ...profile, ...draft, favorite: favorite === null ? null : byName(favorite) }
      emit('profile-updated', null)
      return profile
    },
    earn_badges: ({ ids }) => {
      profile = { ...profile, badges: { ...Object.fromEntries(ids.map((id) => [id, Date.now()])), ...profile.badges } }
      emit('profile-updated', null)
      return profile
    },
    get_legal: () => legal,
    save_legal: ({ legal: next }) => (legal = next),
    set_theme: () => null,
    open_page: ({ page }) => {
      window.open(`/${page}`, '_blank', 'noopener')
      return null
    },
    push_key: () => ({ key: 'BElFMxs2IZz0OGvPDqlgwK5cZ5XHTwCVXv0QBqrXzXmQPu5r4aF9Bzzl7n2kKfHqC6m3cM5v3m0H2JzS0l4F3gE' }),
    push_subscribe: () => {
      here().push = true
      return account
    },
    push_unsubscribe: () => {
      here().push = false
      return account
    },
    push_test: () => null,
    update_status: () => update,
    update_check: () => (update = { ...update, ready: '9.9.9' }),
    update_restart: () => null,
    service_status: () => service,
    service_set_active: ({ active }) => (service = { ...service, active }),
    connection_status: () => connection,
    connection_login: ({ password }) => {
      if (password === 'falsch') throw { code: 'invalid_login', message: 'E-Mail oder Passwort stimmt nicht.' }
      return (connection = { ...connection, mode: 'remote', online: true })
    },
    connection_register: ({ email }) => {
      if (email === 'vergeben@example.org') throw { code: 'account_exists', message: 'Diese E-Mail hat schon ein Konto.' }
      return (connection = { ...connection, mode: 'remote', online: true })
    },
    connection_recover: ({ code }) => {
      if (code.replace(/[^A-Z0-9]/gi, '').length !== 16) {
        throw { code: 'invalid_code', message: 'E-Mail oder Code stimmt nicht.' }
      }
      return (connection = { ...connection, mode: 'remote', online: true })
    },
    connection_copied: () => {
      const told = copied
      copied = null
      return told
    },
    connection_close: () => (connection = { ...connection, mode: 'none' }),
  }

  return {
    call: async (name, ...args) => {
      await new Promise((resolve) => setTimeout(resolve, import.meta.env.MODE === 'test' ? 0 : 120))
      if (!/^((connection|service)_|get_legal$|open_page$)/.test(name)) {
        if (connection.mode === 'none') throw { code: 'unpaired', message: 'Du bist nicht angemeldet.' }
        if (!connection.online) throw { code: 'offline', message: 'Der Server ist nicht erreichbar.' }
      }
      return structuredClone(inServerKeyOrder(implementation[name](args[0] as never)))
    },
    on: async (name, handler) => {
      const set = handlers.get(name) ?? new Set()
      set.add(handler as never)
      handlers.set(name, set)
      return () => void set.delete(handler as never)
    },
  }
}
