import { motion } from 'motion/react'
import { useState } from 'react'
import type { SaleSignal } from '@/bindings/SaleSignal'
import type { Side } from '@/bindings/Side'
import { Swap } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatTrend } from '@/lib/format'
import { describeSignal, type Mood, salesPace, swingOf } from './signal'

const CENTER = { x: 32, y: 32 }
const RADIUS = 25
const FARTHEST = 78
const ZONES = [[-90, -34], [-28, 28], [34, 90]] as const
const NEEDLE = { type: 'spring', visualDuration: 0.7, bounce: 0.5 } as const

const TITLE: Record<Mood, string> = { good: 'text-accent', bad: 'text-warn', calm: 'text-ink', unknown: 'text-soft' }

function arc([from, to]: readonly [number, number]) {
  const point = (degrees: number) => {
    const angle = (degrees * Math.PI) / 180
    return `${(CENTER.x + RADIUS * Math.sin(angle)).toFixed(2)} ${(CENTER.y - RADIUS * Math.cos(angle)).toFixed(2)}`
  }
  return `M${point(from)}A${RADIUS} ${RADIUS} 0 0 1 ${point(to)}`
}

export function Dial({ trendBps, side }: { trendBps: number | null; side: Side }) {
  const [nudges, setNudges] = useState(0)
  const colors = side === 'sell' ? ['stroke-warn', 'stroke-idle', 'stroke-accent'] : ['stroke-accent', 'stroke-idle', 'stroke-warn']
  const angle = trendBps === null ? 0 : swingOf(trendBps) * FARTHEST
  const zone = trendBps === null ? -1 : angle < -31 ? 0 : angle > 31 ? 2 : 1
  return (
    <svg viewBox="0 0 64 38" fill="none" aria-hidden className="h-10 w-17 shrink-0" onPointerEnter={() => setNudges((count) => count + 1)}>
      {ZONES.map((range, index) => (
        <motion.path
          key={index}
          d={arc(range)}
          strokeWidth="6"
          strokeLinecap="round"
          className={colors[index]}
          initial={{ pathLength: 0, opacity: 0.25 }}
          animate={{ pathLength: 1, opacity: index === zone ? 1 : 0.28 }}
          transition={{ pathLength: { duration: 0.45, delay: index * 0.12 } }}
        />
      ))}
      <motion.path
        key={nudges}
        d={`M${CENTER.x} ${CENTER.y}V13`}
        strokeWidth="3"
        strokeLinecap="round"
        className={trendBps === null ? 'stroke-idle' : 'stroke-ink'}
        style={{ originX: 0.5, originY: 1 }}
        initial={{ rotate: nudges ? angle * 0.3 : -90 }}
        animate={{ rotate: angle }}
        transition={NEEDLE}
      />
      <circle cx={CENTER.x} cy={CENTER.y} r="4" className="fill-ink" />
    </svg>
  )
}

export function SignalCard({ signal, side, isSpecial }: { signal: SaleSignal; side: Side; isSpecial: boolean }) {
  const { mood, title, text } = describeSignal(signal, side, isSpecial)
  const trend = signal.trendBps !== null && `${formatTrend(signal.trendBps)} gegenüber 30 Tagen`
  const market = signal.marketTrendBps !== null && `Alle Skins zusammen: ${formatTrend(signal.marketTrendBps)}`
  return (
    <section aria-label="Preislage" className="border-line bg-surface flex items-center gap-3.5 rounded-2xl border py-3 pr-4 pl-3">
      <Dial trendBps={mood === 'unknown' ? null : signal.trendBps} side={side} />
      <div className="min-w-0 flex-1">
        <p>
          <Swap value={title}>
            <span className={cx('font-semibold', TITLE[mood])}>{title}.</span> <span className="text-soft">{text}</span>
          </Swap>
        </p>
        <p title={market || undefined} className="text-dim money mt-0.5 text-[11px] leading-4">
          {[trend, salesPace(signal.monthSales)].filter(Boolean).join(' · ')}
        </p>
      </div>
    </section>
  )
}
