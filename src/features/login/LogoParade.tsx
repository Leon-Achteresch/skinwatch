import { motion, useReducedMotion } from 'motion/react'
import { cx } from '@/lib/cx'
import { MARKET_LOGOS } from '@/lib/logos'

const half = Math.ceil(MARKET_LOGOS.length / 2)
const ROWS = [
  { logos: MARKET_LOGOS.slice(0, half), path: ['translateX(0%)', 'translateX(-50%)'] },
  { logos: MARKET_LOGOS.slice(half), path: ['translateX(-50%)', 'translateX(0%)'] },
]

export function LogoParade({ className }: { className?: string }) {
  const reduced = useReducedMotion()
  return (
    <div aria-hidden className={cx('space-y-2.5 overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_18%,#000_82%,transparent)]', className)}>
      {ROWS.map(({ logos, path }, row) => (
        <motion.div
          key={row}
          animate={reduced ? undefined : { transform: path }}
          transition={{ duration: 70, ease: 'linear', repeat: Infinity }}
          className="flex w-max"
        >
          {[...logos, ...logos].map((logo, index) => (
            <span key={index} className="border-line bg-surface mr-2.5 flex size-11 rounded-xl border p-2">
              <img src={logo} alt="" draggable={false} className="size-full rounded-md object-contain" />
            </span>
          ))}
        </motion.div>
      ))}
    </div>
  )
}
