import type { CatalogItem } from '@/bindings/CatalogItem'
import type { DepotDay } from '@/bindings/DepotDay'
import type { GonePurchase } from '@/bindings/GonePurchase'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Notice } from '@/bindings/Notice'
import type { Purchase } from '@/bindings/Purchase'
import type { Commands } from './api'

type DepotCommands = 'get_depot' | 'set_purchase' | 'settle_purchase' | 'list_notices'

const DAY = 86_400_000
const RECORDED = 41
const NEW_SKIN_DAYS_AGO = 12
const PAID: [string, number, number | null][] = [
  ['1000', 1_900, 410],
  ['1002', 131_000, 96],
  ['1004', 60_200, null],
  ['1009', 35, null],
]

const dayText = (at: number) => new Intl.DateTimeFormat('sv-SE').format(at)
const height = (daysAgo: number) => 1 - daysAgo * 0.0016 + Math.sin(daysAgo / 2.7) * 0.011

export function mockDepot({ now, inventory, byName, totals, changed, empty }: {
  now: number
  inventory: InventoryItem[]
  byName: (name: string) => CatalogItem
  totals: () => { waitCents: number; instantCents: number; pieces: number }
  changed: () => void
  empty: boolean
}): {
  commands: { [K in DepotCommands]: (args: Commands[K]['args']) => Commands[K]['result'] }
  purchaseOf: (assetId: string) => Purchase | null
  markSeen: () => void
} {
  const quantityOf = (assetId: string) => inventory.find((owned) => owned.assetId === assetId)?.quantity ?? 1
  const purchases = new Map<string, Purchase>(
    (empty ? [] : PAID).map(([assetId, priceCents, daysAgo]) => [
      assetId,
      { priceCents, quantity: quantityOf(assetId), boughtAt: daysAgo === null ? null : now - daysAgo * DAY },
    ]),
  )
  let gone: GonePurchase[] = [
    {
      id: 1,
      item: byName('M4A1-S | Printstream (Minimal Wear)'),
      floatValue: 0.1123,
      purchase: { priceCents: 17_400, quantity: 1, boughtAt: now - 70 * DAY },
    },
  ]
  let settledCents: number | null = 2_310
  let notices: Notice[] = [
    {
      key: 'locks:1',
      kind: 'locksOpen',
      title: '3 Skins sind frei',
      text: 'Bester Erlös etwa 121,40 €',
      item: null,
      at: now - 3 * 3_600_000,
      seen: true,
    },
    {
      key: 'bargain:1',
      kind: 'bargain',
      title: '14 % unter dem üblichen Preis',
      text: 'USP-S | Kill Confirmed (Field-Tested): 40,50 € bei CSFloat',
      item: byName('USP-S | Kill Confirmed (Field-Tested)'),
      at: now - 27 * 3_600_000,
      seen: true,
    },
  ]
  const recorded = (): DepotDay[] => {
    const { waitCents, instantCents, pieces } = totals()
    return Array.from({ length: RECORDED }, (_, index) => {
      const daysAgo = RECORDED - 1 - index
      const share = daysAgo >= NEW_SKIN_DAYS_AGO ? 0.83 : 1
      const at = height(daysAgo)
      const before = height(daysAgo + 1)
      const kept = daysAgo + 1 >= NEW_SKIN_DAYS_AGO ? 0.83 : 1
      return {
        day: dayText(now - daysAgo * DAY),
        waitCents: Math.round(waitCents * share * at),
        instantCents: Math.round(instantCents * share * at),
        movedCents: index === 0 ? null : Math.round(waitCents * kept * (at - before)),
        pieces: daysAgo >= NEW_SKIN_DAYS_AGO ? pieces - 1 : pieces,
        unpriced: 0,
      }
    })
  }
  return {
    commands: {
      get_depot: () => {
        if (empty) return { days: [], earlier: [], gone: [], settledCents: null }
        const { waitCents } = totals()
        const earlier = [{ daysAgo: 45, cents: Math.round(waitCents * 0.76) }, { daysAgo: 15, cents: Math.round(waitCents * 0.8) }]
        return { days: recorded(), earlier, gone, settledCents }
      },
      set_purchase: ({ assetId, purchase }) => {
        if (purchase) purchases.set(assetId, { ...purchase, quantity: quantityOf(assetId) })
        else purchases.delete(assetId)
        changed()
        return null
      },
      settle_purchase: ({ id, soldCents }) => {
        const settled = gone.find((candidate) => candidate.id === id)
        if (!settled) throw { code: 'not_found', message: 'Dieser Einkauf ist schon erledigt.' }
        gone = gone.filter((candidate) => candidate.id !== id)
        if (soldCents !== null) {
          settledCents = (settledCents ?? 0) + (soldCents - settled.purchase.priceCents) * settled.purchase.quantity
        }
        changed()
        return null
      },
      list_notices: () => (empty ? [] : structuredClone(notices)),
    },
    purchaseOf: (assetId) => purchases.get(assetId) ?? null,
    markSeen: () => {
      notices = notices.map((notice) => ({ ...notice, seen: true }))
    },
  }
}
