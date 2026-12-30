import { motion } from 'motion/react'
import type { MatchKill } from '@/bindings/MatchKill'
import { cx } from '@/lib/cx'
import { onRadar, useMapPicture, useMapPlace } from './maps'

const CLOSEST = 0.3
const EDGE = 0.05
const WIDE = 1.9
const LOOKS = { big: { room: 0.42, across: 0.33, middle: 0.4 }, card: { room: 0.3, across: 0.5, middle: 0.37 }, thumb: { room: 1, across: 0.5, middle: 0.5 } }

export function ClipMap({ map, kills, look, className }: { map: string; kills: readonly MatchKill[]; look: keyof typeof LOOKS; className?: string }) {
  const place = useMapPlace(map)
  const isLower = place?.below != null && kills.length > 0 && kills.every(({ at }) => at[2] < place.below!)
  const { data } = useMapPicture(isLower ? `${map}_lower` : map)
  if (!data) return <span aria-hidden className={cx('bg-raised block', className)} />
  const spots = place ? kills.map(({ from, at, victim }) => ({ from: from && onRadar(place, from), at: onRadar(place, at), victim })) : []
  const points = spots.flatMap(({ from, at }) => (from ? [from, at] : [at]))
  const [left, right] = points.length ? [Math.min(...points.map((point) => point.left)), Math.max(...points.map((point) => point.left))] : [0, 1]
  const [top, bottom] = points.length ? [Math.min(...points.map((point) => point.top)), Math.max(...points.map((point) => point.top))] : [0, 1]
  const { room, across, middle } = LOOKS[look]
  const width = Math.max(right - left + EDGE * 2, ((bottom - top + EDGE) / room) * WIDE, CLOSEST)
  const height = width / WIDE
  const start = (left + right) / 2 - width * across
  const view = [look === 'big' ? Math.max(0, Math.min(start, 1 - width)) : start, (top + bottom) / 2 - height * middle, width, height].map((part) => part * 1_000).join(' ')
  const size = width * 1_000
  return (
    <svg aria-hidden viewBox={view} preserveAspectRatio="xMidYMid slice" className={cx('bg-canvas block', className)}>
      <image href={data} width={1_000} height={1_000} />
      {spots.map(({ from, at, victim }, index) => (
        <g key={victim} className={look === 'thumb' ? 'text-warn' : 'text-accent'}>
          {from && (
            <motion.line
              x1={from.left * 1_000}
              y1={from.top * 1_000}
              x2={at.left * 1_000}
              y2={at.top * 1_000}
              stroke="currentColor"
              strokeWidth={size * 0.005}
              strokeLinecap="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.5, delay: 0.25 + index * 0.18 }}
            />
          )}
          {from && <circle cx={from.left * 1_000} cy={from.top * 1_000} r={size * 0.016} fill="currentColor" stroke="var(--color-canvas)" strokeWidth={size * 0.005} />}
          <path
            d="M-1-1 1 1M1-1-1 1"
            transform={`translate(${at.left * 1_000} ${at.top * 1_000}) scale(${size * 0.013})`}
            stroke="var(--color-ink)"
            strokeWidth={0.45}
            strokeLinecap="round"
          />
        </g>
      ))}
    </svg>
  )
}
