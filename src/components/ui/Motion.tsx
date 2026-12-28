import { LoaderCircle } from 'lucide-react'
import { animate, AnimatePresence, type HTMLMotionProps, motion, MotionConfig, PresenceContext, useMotionValue, useReducedMotion, useTransform } from 'motion/react'
import { type ReactNode, useEffect } from 'react'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'

export const SPRING = { type: 'spring', visualDuration: 0.28, bounce: 0.12 } as const
const STAGGER = 0.025
const STAGGERED_ROWS = 10

export const MotionRoot = ({ children }: { children: ReactNode }) => (
  <MotionConfig reducedMotion="user" transition={SPRING}>
    {children}
  </MotionConfig>
)

const delayOf = (index: number) => Math.min(index, STAGGERED_ROWS) * STAGGER

export function Rise({ index = 0, ...props }: HTMLMotionProps<'div'> & { index?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0, transition: { ...SPRING, delay: delayOf(index) } }}
      {...props}
    />
  )
}

const COLLAPSED = { height: 0, opacity: 0 }
export const COLLAPSE = { initial: COLLAPSED, animate: { height: 'auto', opacity: 1 }, exit: COLLAPSED }

export function Reveal({ show, className, children }: { show: boolean; className?: string; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div {...COLLAPSE} className={cx('overflow-clip [overflow-clip-margin:4px]', className)}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export const ListRow = ({ className, ...props }: HTMLMotionProps<'li'>) => (
  <motion.li {...COLLAPSE} className={cx('overflow-clip', className)} {...props} />
)

export function OrderedRow({ index, ...props }: HTMLMotionProps<'li'> & { index: number }) {
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0, transition: { ...SPRING, delay: delayOf(index) } }}
      {...props}
    />
  )
}

export const ErrorText = (props: HTMLMotionProps<'p'>) => (
  <motion.p role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} {...props} />
)

export const Swap = ({ value, children }: { value: string; children: ReactNode }) => (
  <motion.span key={value} className="inline-block" initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}>
    {children}
  </motion.span>
)

export const Independent = ({ children }: { children: ReactNode }) => <PresenceContext value={null}>{children}</PresenceContext>

export function Spin({ active, children }: { active: boolean | undefined; children: ReactNode }) {
  return (
    <Independent>
      <motion.span
        aria-hidden
        className="inline-flex"
        animate={{ rotate: active ? 360 : 0 }}
        transition={active ? { duration: 0.9, ease: 'linear', repeat: Infinity } : { duration: 0 }}
      >
        {children}
      </motion.span>
    </Independent>
  )
}

export const Spinner = ({ className }: { className?: string }) => (
  <Spin active>
    <LoaderCircle className={className} />
  </Spin>
)

export const ActivePill = ({ id, value, radius = 999, className }: {
  id: string
  value: string
  radius?: number
  className?: string
}) => (
  <motion.span
    aria-hidden
    layoutId={id}
    layoutDependency={value}
    className={cx('bg-active absolute inset-0', className)}
    style={{ borderRadius: radius }}
  />
)

export function AnimatedMoney({ cents, format = formatMoney }: { cents: number; format?: (cents: number) => string }) {
  const reduced = useReducedMotion()
  const value = useMotionValue(cents)
  const text = useTransform(value, (current) => format(Math.round(current)))
  useEffect(() => {
    const count = animate(value, cents, { duration: reduced ? 0 : 0.6, ease: [0.2, 0.8, 0.2, 1] })
    return () => count.stop()
  }, [value, cents, reduced])
  return <motion.span>{text}</motion.span>
}
