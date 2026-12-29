import { motion } from 'motion/react'
import type { Contract } from '@/bindings/Contract'
import { cx } from '@/lib/cx'
import { isWin } from './model'

export const ChanceBar = ({ contract: { outcomes, costCents }, className }: { contract: Contract; className?: string }) => (
  <div aria-hidden className={cx('flex gap-0.5 overflow-hidden rounded-full', className)}>
    {outcomes.map((outcome) => (
      <motion.span
        key={outcome.item.name}
        layout
        className={isWin(outcome, costCents) ? 'bg-accent' : 'bg-idle'}
        style={{ flexGrow: outcome.chance, flexBasis: 0 }}
      />
    ))}
  </div>
)
