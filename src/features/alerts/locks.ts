import type { InventoryItem } from '@/bindings/InventoryItem'
import { startOfDay } from '@/features/compare/series'
import { groupBy } from '@/lib/group'

const DAY = 86_400_000
const LONGEST_LOCK_DAYS = 8

export interface LockDay {
  day: number
  opensAt: number
  daysLeft: number
  progress: number
  items: InventoryItem[]
  pieces: number
  valueCents: number
  unpriced: number
}

export function lockDays(items: InventoryItem[], now = Date.now()): LockDay[] {
  const locked = items.filter(({ tradableAfter }) => tradableAfter !== null && tradableAfter > now)
  const groups = groupBy(locked, ({ tradableAfter }) => startOfDay(tradableAfter!))
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([day, group]) => {
      const opensAt = Math.max(...group.map(({ tradableAfter }) => tradableAfter!))
      const daysLeft = Math.ceil((opensAt - now) / DAY)
      return {
        day,
        opensAt,
        daysLeft,
        progress: Math.max(0.04, 1 - Math.min(1, (opensAt - now) / (LONGEST_LOCK_DAYS * DAY))),
        items: group.toSorted((a, b) => (b.bestSellCents ?? -1) - (a.bestSellCents ?? -1)),
        pieces: group.reduce((sum, { quantity }) => sum + quantity, 0),
        valueCents: group.reduce((sum, { bestSellCents, quantity }) => sum + (bestSellCents ?? 0) * quantity, 0),
        unpriced: group.reduce((sum, { bestSellCents, quantity }) => sum + (bestSellCents === null ? quantity : 0), 0),
      }
    })
}

const weekday = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

export function openingText({ day, opensAt }: Pick<LockDay, 'day' | 'opensAt'>, now = Date.now()): string {
  const today = startOfDay(now)
  const tomorrow = startOfDay(today + 1.5 * DAY)
  const name = day === today ? 'Heute' : day === tomorrow ? 'Morgen' : weekday.format(day)
  return `${name}, ${clock.format(opensAt)} Uhr`
}
