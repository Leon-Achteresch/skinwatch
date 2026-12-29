import { LoaderCircle } from 'lucide-react'
import { AnimatePresence, type HTMLMotionProps, motion, MotionConfig, PresenceContext } from 'motion/react'
import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'

export const SPRING = { type: 'spring', visualDuration: 0.28, bounce: 0.12 } as const
const STAGGER = 0.035
const STAGGERED_ROWS = 10

export const MotionRoot = ({ children }: { children: ReactNode }) => (
  <MotionConfig reducedMotion="user" transition={SPRING}>
    {children}
  </MotionConfig>
)

const delayOf = (index: number) => Math.min(index, STAGGERED_ROWS) * STAGGER

const PAGE_EXIT = { duration: 0.1 }

export const PAGE = {
  from: ({ x = 0, y = 0 }: { x?: number; y?: number }) => ({ opacity: 0, x: x * 36, y: y * 28 }),
  here: { opacity: 1, x: 0, y: 0, transition: { ...SPRING, visualDuration: 0.34, bounce: 0.1 } },
  gone: ({ x = 0, y = 0 }: { x?: number; y?: number }) => ({ opacity: 0, x: x * -14, y: y * -10, transition: PAGE_EXIT }),
}

export function Rise({ index = 0, ...props }: HTMLMotionProps<'div'> & { index?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0, transition: { ...SPRING, visualDuration: 0.38, delay: delayOf(index) } }}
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
      layoutDependency={index}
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

const ROLL = { type: 'spring', visualDuration: 0.55, bounce: 0.14 } as const
const ROLL_STAGGER = 0.018
const DIGIT = /\d/

function Digit({ value, place, rolls }: { value: number; place: number; rolls: boolean }) {
  return (
    <span className="relative inline-block overflow-clip before:invisible before:content-['0']">
      <motion.span
        className="absolute inset-x-0 top-0 text-center whitespace-pre before:content-['0\a_1\a_2\a_3\a_4\a_5\a_6\a_7\a_8\a_9']"
        initial={rolls ? { y: '0%' } : false}
        animate={{ y: `${value * -10}%` }}
        transition={{ ...ROLL, delay: place * ROLL_STAGGER }}
      />
    </span>
  )
}

export function AnimatedMoney({ cents, format = formatMoney, rolls = false }: { cents: number; format?: (cents: number) => string; rolls?: boolean }) {
  const text = format(cents)
  const characters = [...text]
  return (
    <span className="money relative inline-flex">
      <span className="sr-only">{text}</span>
      <span aria-hidden className="inline-flex">
        {characters.map((character, index) => {
          const place = characters.length - index
          return DIGIT.test(character) ? (
            <Digit key={place} value={Number(character)} place={index} rolls={rolls} />
          ) : (
            <span key={place} data-character={character} className="whitespace-pre before:content-[attr(data-character)]" />
          )
        })}
      </span>
    </span>
  )
}

export const Tick = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={cx('size-4 shrink-0', className)}>
    <motion.path d="M3.5 8.5 6.7 11.6 12.5 4.8" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.32, ease: 'easeOut', delay: 0.08 }} />
  </svg>
)
