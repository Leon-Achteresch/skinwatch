import type { SaleSignal } from '@/bindings/SaleSignal'
import type { Side } from '@/bindings/Side'

export type Mood = 'good' | 'bad' | 'calm' | 'unknown'

const STRONG_BPS = 500
const FULL_SWING_BPS = 1_500
const MONTH = 30

const perDay = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 })

export function describeSignal({ advice, trendBps }: SaleSignal, side: Side, isSpecial = false): { mood: Mood; title: string; text: string } {
  if (advice === 'tooFewSales' || trendBps === null) {
    return { mood: 'unknown', title: 'Selten verkauft', text: 'Es gibt zu wenige Verkäufe für eine Aussage.' }
  }
  if (side === 'sell' && advice === 'sellNow' && isSpecial) {
    return { mood: 'calm', title: 'Nicht sofort verkaufen', text: 'Dein Exemplar ist wohl mehr wert als üblich.' }
  }
  if (side === 'sell' && advice === 'sellNow') {
    return { mood: 'good', title: 'Sofort verkaufen', text: 'Warten bringt höchstens 3 % mehr.' }
  }
  if (trendBps >= STRONG_BPS) {
    return side === 'sell'
      ? { mood: 'good', title: 'Preis ist gerade hoch', text: 'Guter Zeitpunkt zum Einstellen.' }
      : { mood: 'bad', title: 'Gerade teuer', text: 'Ohne Eile lieber warten.' }
  }
  if (trendBps <= -STRONG_BPS) {
    return side === 'sell'
      ? { mood: 'bad', title: 'Preis ist gerade niedrig', text: 'Ohne Eile lieber warten.' }
      : { mood: 'good', title: 'Gerade günstig', text: 'Guter Zeitpunkt zum Kaufen.' }
  }
  return { mood: 'calm', title: 'Normaler Preis', text: 'Weder teuer noch günstig.' }
}

export const swingOf = (trendBps: number) => Math.max(-1, Math.min(1, trendBps / FULL_SWING_BPS))

export function salesPace(monthSales: number): string {
  if (monthSales <= 0) return 'Kein Verkauf in 30 Tagen auf Skinport'
  if (monthSales >= MONTH * 1.5) return `Etwa ${perDay.format(monthSales / MONTH)} Verkäufe am Tag auf Skinport`
  const days = Math.round(MONTH / monthSales)
  return days <= 1 ? 'Etwa ein Verkauf am Tag auf Skinport' : `Etwa alle ${days} Tage ein Verkauf auf Skinport`
}
