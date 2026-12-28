import { motion } from 'motion/react'
import { cx } from '@/lib/cx'
import { AnimatedMoney } from './Motion'

export const CompareBar = ({ label, cents, most, best }: { label: string; cents: number; most: number; best: boolean }) => (
  <div className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3">
    <dt className={best ? 'font-medium' : 'text-soft'}>{label}</dt>
    <dd aria-hidden className="bg-raised h-2 overflow-hidden rounded-full">
      <motion.span
        className={cx('block h-full origin-left rounded-full', best ? 'bg-accent' : 'bg-neutral-600')}
        initial={{ scaleX: 0 }}
        animate={{ scaleX: Math.max(0.04, Math.min(1, cents / most)) }}
        transition={{ type: 'spring', visualDuration: 0.6, bounce: 0.2 }}
      />
    </dd>
    <dd className={cx('money text-right', best && 'text-accent font-semibold')}>
      <AnimatedMoney cents={cents} />
    </dd>
  </div>
)
