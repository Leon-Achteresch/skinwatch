import type { AlertEvent } from '@/bindings/AlertEvent'
import type { Side } from '@/bindings/Side'
import type { WatchEntry } from '@/bindings/WatchEntry'

export const ROW_BUTTON =
  'focus-visible:after:outline-accent flex max-w-full min-w-0 text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2'

export const hasGoal = (entry: WatchEntry) => entry.targetCents !== null || entry.alertEnabled

export function goalProgress(side: Side, bestCents: number, targetCents: number) {
  const ratio = side === 'sell' ? bestCents / targetCents : targetCents / bestCents
  return { reached: ratio >= 1, share: Math.min(1, ratio), missingCents: Math.abs(targetCents - bestCents) }
}

const dayFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const dayWithYearFormat = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })

export function dayLabel(at: number, now = Date.now()): string {
  const day = new Date(at)
  const today = new Date(now)
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (day.toDateString() === today.toDateString()) return 'Heute'
  if (day.toDateString() === yesterday.toDateString()) return 'Gestern'
  return (day.getFullYear() === today.getFullYear() ? dayFormat : dayWithYearFormat).format(day)
}

export function groupByDay(alerts: AlertEvent[]): { day: string; alerts: AlertEvent[] }[] {
  const days = new Map<string, AlertEvent[]>()
  for (const alert of alerts) {
    const day = new Date(alert.at).toDateString()
    days.set(day, [...(days.get(day) ?? []), alert])
  }
  return [...days].map(([day, list]) => ({ day, alerts: list }))
}
