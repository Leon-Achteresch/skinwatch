import { motion } from 'motion/react'
import { useCallback, useId, useState } from 'react'
import type { useDayPicker } from '@/features/compare/useDayPicker'
import { formatMoney } from '@/lib/format'
import type { DepotPoint } from './depot'

const HEIGHT = 156
const TOP = 58
const BOTTOM = 124
const SIDE = 14
const DRAW = { duration: 0.8, ease: [0.2, 0.8, 0.2, 1] } as const
const FOLLOW = { type: 'spring', visualDuration: 0.12, bounce: 0 } as const

export function DepotChart({ points, picker, labelOf }: {
  points: DepotPoint[]
  picker: ReturnType<typeof useDayPicker>
  labelOf: (point: DepotPoint) => string
}) {
  const [width, setWidth] = useState(0)
  const shade = useId()
  const measure = useCallback((node: HTMLElement | null) => {
    if (!node) return
    const update = () => setWidth(node.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const first = points[0]!
  const last = points.at(-1)!
  const point = points[picker.index]!
  const values = points.map(({ cents }) => cents)
  const middle = (Math.min(...values) + Math.max(...values)) / 2
  const room = Math.max(Math.max(...values) - Math.min(...values), middle * 0.02, 1)
  const x = ({ at }: DepotPoint) => SIDE + ((at - first.at) / (last.at - first.at)) * (width - 2 * SIDE)
  const y = ({ cents }: DepotPoint) => (TOP + BOTTOM) / 2 - ((cents - middle) / room) * (BOTTOM - TOP)
  const line = (part: DepotPoint[]) => part.map((at, index) => `${index ? 'L' : 'M'}${x(at).toFixed(1)} ${y(at).toFixed(1)}`).join('')
  const start = Math.max(0, points.findIndex(({ estimated }) => !estimated))
  const known = points.slice(start)
  const guessed = points.slice(0, start + 1)
  return (
    <div
      ref={measure}
      {...picker.slider}
      aria-label="Tag im Depotverlauf"
      aria-valuetext={`${labelOf(point)}: ${formatMoney(point.cents)}`}
      className="touch-pan-y"
    >
      {width > 0 && (
        <svg viewBox={`0 0 ${width} ${HEIGHT}`} height={HEIGHT} className="block w-full" fill="none" aria-hidden>
          <linearGradient id={shade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="[stop-color:var(--color-accent)]" stopOpacity="0.22" />
            <stop offset="1" className="[stop-color:var(--color-accent)]" stopOpacity="0" />
          </linearGradient>
          <motion.path
            key={`area-${first.at}`}
            d={`${line(points)}L${x(last).toFixed(1)} ${HEIGHT}L${x(first).toFixed(1)} ${HEIGHT}Z`}
            fill={`url(#${shade})`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ ...DRAW, delay: 0.25 }}
          />
          {guessed.length > 1 && (
            <motion.path
              key={`guess-${first.at}`}
              d={line(guessed)}
              strokeWidth={2}
              strokeDasharray="2 6"
              strokeLinecap="round"
              className="stroke-accent/60"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={DRAW}
            />
          )}
          {known.length > 1 && (
            <motion.path
              key={`line-${first.at}`}
              d={line(known)}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="stroke-accent"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={DRAW}
            />
          )}
          {picker.isPicking && (
            <motion.line x1={0} x2={0} y1={TOP - 22} y2={HEIGHT} initial={false} animate={{ x: x(point) }} transition={FOLLOW} className="stroke-idle" />
          )}
          <motion.circle
            key={`ping-${first.at}`}
            cx={x(last)}
            cy={y(last)}
            r={5}
            className="fill-accent"
            initial={{ opacity: 0, scale: 1 }}
            animate={{ opacity: [0.6, 0], scale: [1, 3.4] }}
            transition={{ duration: 1.1, delay: 0.7, repeat: 1, ease: 'easeOut' }}
          />
          <motion.circle
            r={5}
            strokeWidth={2.5}
            className="fill-accent stroke-surface"
            initial={false}
            animate={{ x: x(point), y: y(point) }}
            transition={FOLLOW}
          />
          <text x={SIDE} y={HEIGHT - 9} className="fill-dim text-[10px]">
            {labelOf(first)}
          </text>
          <text x={width - SIDE} y={HEIGHT - 9} textAnchor="end" className="fill-dim text-[10px]">
            {labelOf(last)}
          </text>
        </svg>
      )}
    </div>
  )
}
