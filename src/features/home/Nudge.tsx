import { motion } from 'motion/react'
import type { ReactNode } from 'react'

const HOP = { type: 'spring', visualDuration: 0.25, bounce: 0.55 } as const

export const Nudge = ({ icon, onClick, children }: { icon: ReactNode; onClick: () => void; children: ReactNode }) => (
  <motion.button
    type="button"
    data-nudge
    onClick={onClick}
    initial={{ opacity: 0, scale: 0.9 }}
    animate={{ opacity: 1, scale: 1 }}
    whileHover="hover"
    whileTap={{ scale: 0.95 }}
    className="border-line bg-surface hover:border-idle flex h-9 shrink-0 items-center gap-2 rounded-full border pr-3.5 pl-2.5 text-xs font-medium whitespace-nowrap touch:h-11"
  >
    <motion.span variants={{ hover: { rotate: -12, scale: 1.15 } }} transition={HOP} className="text-accent flex [&_svg]:size-4">
      {icon}
    </motion.span>
    {children}
  </motion.button>
)
