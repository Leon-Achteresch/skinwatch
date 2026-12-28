import { useMemo } from 'react'
import { startOfDay } from '@/features/compare/series'
import { useDayPicker } from '@/features/compare/useDayPicker'
import { useDepot } from '@/lib/queries'
import { DAY, type DepotPoint, depotPoints } from './depot'

const shortDate = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' })
export const dayName = ({ at }: DepotPoint) => (at === startOfDay(Date.now()) ? 'Heute' : shortDate.format(at))

export function useDepotCurve(liveCents: number, days: number | null) {
  const depot = useDepot().data
  const points = useMemo(() => (depot ? depotPoints(depot, liveCents, Date.now()) : []), [depot, liveCents])
  const since = days === null ? 0 : startOfDay(Date.now()) - days * DAY
  const shown = points.filter(({ at }) => at >= since)
  const [first, last] = [shown[0]?.at ?? 0, shown.at(-1)?.at ?? 1]
  const picker = useDayPicker(shown.map(({ at }) => at), (day) => (day - first) / (last - first), 1)
  const picked = picker.isPicking ? shown[picker.index] : undefined
  return { shown, picker, picked, point: picked ?? points.at(-1) }
}
