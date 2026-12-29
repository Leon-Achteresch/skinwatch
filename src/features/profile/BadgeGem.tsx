import { motion } from 'motion/react'
import { useId } from 'react'
import { useTilt } from '@/components/ui/Effects'
import { cx } from '@/lib/cx'
import type { Badge } from './badges'

const dayFormat = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', year: 'numeric' })

export function BadgeGem({ badge, earnedAt, reached }: { badge: Badge; earnedAt: number | undefined; reached: number }) {
  const { name, text, icon: Icon, shape, colors, target, left, isMoney } = badge
  const earned = earnedAt !== undefined
  const id = useId()
  const tilt = useTilt(16)
  const share = Math.min(1, reached / target)
  return (
    <motion.li layout="position" initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} className="min-w-0">
      <motion.div
        {...tilt}
        initial="rest"
        whileHover="hover"
        className={cx('border-line flex h-full flex-col items-center rounded-2xl border px-2 pt-4 pb-3 text-center', earned ? 'bg-surface' : 'bg-surface/50')}
      >
        <motion.span variants={{ rest: { y: 0 }, hover: { y: -3 } }} className="relative flex size-16 items-center justify-center">
          <svg viewBox="0 0 64 64" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor={colors[0]} />
                <stop offset="1" stopColor={colors[1]} />
              </linearGradient>
              <clipPath id={`${id}c`}>
                <polygon points={shape} />
              </clipPath>
            </defs>
            <polygon
              points={shape}
              strokeWidth="7"
              strokeLinejoin="round"
              className={earned ? 'drop-shadow-lg' : 'fill-raised stroke-raised'}
              {...(earned && { fill: `url(#${id})`, stroke: `url(#${id})` })}
            />
            {earned && (
              <g clipPath={`url(#${id}c)`}>
                <polygon points={shape} transform="translate(32 32) scale(.72) translate(-32 -32)" fill="white" opacity="0.16" />
                <motion.rect
                  x="-26"
                  y="-10"
                  width="14"
                  height="90"
                  fill="white"
                  opacity="0.4"
                  transform="rotate(24 32 32)"
                  variants={{ rest: { x: -20 }, hover: { x: 110, transition: { duration: 0.7 } } }}
                />
              </g>
            )}
          </svg>
          <Icon className={cx('relative size-6', earned ? 'text-white drop-shadow-sm' : 'text-dim')} strokeWidth={2.2} aria-hidden />
        </motion.span>
        <span className={cx('mt-3 block w-full truncate font-semibold', !earned && 'text-soft')}>{name}</span>
        <span className="text-dim mt-0.5 block text-[11px] leading-4">{text}</span>
        {earned ? (
          <span className="text-dim money mt-1.5 text-[11px] leading-4">{dayFormat.format(earnedAt)}</span>
        ) : (
          <span className={cx('mt-2.5 block w-full px-2', isMoney && 'own-money')}>
            <span aria-hidden className="bg-active block h-1 overflow-hidden rounded-full">
              <span className="bg-accent block h-full rounded-full" style={{ width: `${share * 100}%` }} />
            </span>
            <span className="text-dim money mt-1 block text-[11px] leading-4">{left ? left(reached) : 'Noch offen'}</span>
          </span>
        )}
      </motion.div>
    </motion.li>
  )
}
