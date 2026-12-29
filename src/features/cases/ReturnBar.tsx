import { motion } from 'motion/react'
import type { CaseReturn } from '@/bindings/CaseReturn'
import { SPRING } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { costOf, sharesOf } from './model'

export function ReturnBar({ value, className }: { value: CaseReturn; className?: string }) {
  const { shares, cost } = sharesOf(value)
  return (
    <div
      role="img"
      aria-label={`Von ${formatMoney(costOf(value))} kommen im Schnitt ${formatMoney(value.contentsCents)} zurück`}
      className={cx('bg-active relative overflow-hidden rounded-full', className)}
    >
      <motion.div
        initial={{ scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ ...SPRING, visualDuration: 0.6 }}
        className="flex size-full origin-left gap-px"
      >
        {shares.map(({ color, width }) => (
          <span key={color} className="h-full" style={{ backgroundColor: color, width: `${width * 100}%` }} />
        ))}
      </motion.div>
      {cost < 1 && <span className="bg-ink absolute inset-y-0 w-0.5" style={{ left: `${cost * 100}%` }} />}
    </div>
  )
}
