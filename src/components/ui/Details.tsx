import { ChevronDown, ChevronRight } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useId, useState } from 'react'
import { cx } from '@/lib/cx'
import { Reveal } from './Motion'
import { Dialog, DialogHeader } from './Overlay'

export function Fold({ label, open: opened = false, className, children }: { label: ReactNode; open?: boolean; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(opened)
  const id = useId()
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className="text-soft hover:bg-raised hover:text-ink flex h-9 w-full items-center gap-2 rounded-xl px-2 text-left font-medium touch:h-11"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">{label}</span>
        <motion.span aria-hidden initial={false} animate={{ rotate: open ? 180 : 0 }} className="text-dim">
          <ChevronDown className="size-4" />
        </motion.span>
      </button>
      <Reveal show={open}>
        <div id={id}>{children}</div>
      </Reveal>
    </div>
  )
}

export function DetailRow({ icon, label, value, className, children }: {
  icon: ReactNode
  label: string
  value?: ReactNode
  className?: string
  children: ReactNode | ((close: () => void) => ReactNode)
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <>
      <motion.button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        initial="rest"
        whileHover="hover"
        whileFocus="hover"
        whileTap={{ scale: 0.985 }}
        className="hover:bg-raised flex min-h-13 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left"
      >
        <motion.span
          aria-hidden
          variants={{ rest: { rotate: 0, scale: 1 }, hover: { rotate: -8, scale: 1.1 } }}
          transition={{ type: 'spring', visualDuration: 0.25, bounce: 0.5 }}
          className="bg-raised text-soft flex size-9 shrink-0 items-center justify-center rounded-full [&_svg]:size-4"
        >
          {icon}
        </motion.span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{label}</span>
          {value && <span className="text-dim money block truncate text-[11px] leading-4">{value}</span>}
        </span>
        <motion.span aria-hidden variants={{ rest: { x: 0 }, hover: { x: 3 } }} className="text-dim">
          <ChevronRight className="size-4" />
        </motion.span>
      </motion.button>
      <Dialog open={open} onClose={close} label={label} className={cx('w-[min(520px,94vw)]', className)}>
        <DialogHeader title={label} onClose={close} />
        <div className="p-4">{typeof children === 'function' ? children(close) : children}</div>
      </Dialog>
    </>
  )
}
