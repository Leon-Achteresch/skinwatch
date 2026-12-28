import { Boxes, Crosshair, Gem, Link2, type LucideIcon, ShieldCheck, Slice, Target, TrendingUp } from 'lucide-react'
import type { AlertEvent } from '@/bindings/AlertEvent'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Loadout } from '@/bindings/Loadout'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { balanceOf } from '@/features/inventory/depot'
import { countPieces, stackValue } from '@/features/inventory/model'
import { countFilled } from '@/features/loadout/model'
import { TEAMS } from '@/features/loadout/slots'
import { formatCount, formatRoundMoney } from '@/lib/format'

export interface Known {
  connected: boolean
  entries: WatchEntry[]
  alerts: AlertEvent[]
  items: InventoryItem[]
  loadouts: Loadout[]
}

export interface Badge {
  id: string
  name: string
  text: string
  icon: LucideIcon
  shape: string
  colors: [string, string]
  target: number
  reach: (known: Known) => number
  left?: (reached: number) => string
  isMoney?: boolean
}

const SHAPES = {
  hexagon: '32,6 55,19 55,45 32,58 9,45 9,19',
  triangle: '32,9 58,53 6,53',
  diamond: '32,5 58,32 32,59 6,32',
  star: '32,5 39,16 52,12 48,25 59,32 48,39 52,52 39,48 32,59 25,48 12,52 16,39 5,32 16,25 12,12 25,16',
  octagon: '21,6 43,6 58,21 58,43 43,58 21,58 6,43 6,21',
  pentagon: '32,6 58,26 48,56 16,56 6,26',
  shield: '32,5 56,14 53,38 32,59 11,38 8,14',
  arrow: '32,5 57,34 45,34 45,58 19,58 19,34 7,34',
}

export const mostFilled = (loadouts: Loadout[]) =>
  Math.max(0, ...loadouts.flatMap(({ slots }) => TEAMS.map(({ value }) => countFilled(slots.filter(({ team }) => team === value)))))

const SLOTS_PER_TEAM = 20
const COLLECTION = 50
const FOUR_DIGITS = 100_000

export const BADGES: Badge[] = [
  { id: 'steam', name: 'Verbunden', text: 'Steam verbunden', icon: Link2, shape: SHAPES.hexagon, colors: ['#7dd3fc', '#2563eb'], target: 1, reach: ({ connected }) => Number(connected) },
  { id: 'goal', name: 'Zielstrebig', text: 'Einen Wunschpreis gesetzt', icon: Target, shape: SHAPES.diamond, colors: ['#fde68a', '#d97706'], target: 1, reach: ({ entries }) => entries.filter(({ targetCents }) => targetCents !== null).length },
  { id: 'hit', name: 'Volltreffer', text: 'Ein Ziel erreicht', icon: Crosshair, shape: SHAPES.star, colors: ['#f9a8d4', '#db2777'], target: 1, reach: ({ alerts }) => alerts.length },
  { id: 'knife', name: 'Messerscharf', text: 'Ein Messer im Inventar', icon: Slice, shape: SHAPES.triangle, colors: ['#fca5a5', '#dc2626'], target: 1, reach: ({ items }) => items.filter(({ item }) => item.category === 'Messer').length },
  {
    id: 'collector', name: 'Sammler', text: '50 Skins im Inventar', icon: Boxes, shape: SHAPES.octagon, colors: ['#c4b5fd', '#6d28d9'],
    target: COLLECTION, reach: ({ items }) => countPieces(items), left: (reached) => `${formatCount(reached)} von ${COLLECTION}`,
  },
  {
    id: 'thousand', name: 'Vierstellig', text: 'Depot über 1.000 €', icon: Gem, shape: SHAPES.pentagon, colors: ['#6ee7b7', '#059669'],
    target: FOUR_DIGITS, reach: ({ items }) => items.reduce((sum, owned) => sum + (stackValue(owned) ?? 0), 0), left: (reached) => `${formatRoundMoney(reached)} von 1.000 €`, isMoney: true,
  },
  {
    id: 'loadout', name: 'Voll ausgerüstet', text: 'Eine Seite im Loadout komplett', icon: ShieldCheck, shape: SHAPES.shield, colors: ['#fdba74', '#ea580c'],
    target: SLOTS_PER_TEAM, reach: ({ loadouts }) => mostFilled(loadouts), left: (reached) => `${reached} von ${SLOTS_PER_TEAM} Plätzen`,
  },
  { id: 'profit', name: 'Im Plus', text: 'Skins mehr wert als bezahlt', icon: TrendingUp, shape: SHAPES.arrow, colors: ['#d9f99d', '#65a30d'], target: 1, reach: ({ items }) => Number((balanceOf(items).gainCents ?? 0) > 0) },
]

export const earnedNow = (known: Known) => BADGES.filter(({ target, reach }) => reach(known) >= target).map(({ id }) => id)
