import { motion } from 'motion/react'
import { type MouseEvent, type ReactNode, useId } from 'react'
import { cx } from '@/lib/cx'

export const GITHUB = 'https://github.com/Leon-Achteresch/skinwatch'
export const WIDTH = 'mx-auto w-full max-w-6xl px-5 md:px-8'

export function jump(event: MouseEvent<HTMLAnchorElement>) {
  const place = document.querySelector<HTMLElement>(event.currentTarget.hash)
  if (!place) return
  event.preventDefault()
  place.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  place.focus({ preventScroll: true })
}

export function Section({ id, eyebrow, title, text, center, children }: {
  id: string
  eyebrow: string
  title: ReactNode
  text?: ReactNode
  center?: boolean
  children: ReactNode
}) {
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className={cx(WIDTH, 'scroll-mt-10 pt-24 outline-none md:pt-32')}>
      <header className={cx('mb-10 max-w-2xl md:mb-14', center && 'mx-auto text-center')}>
        <p className="label-mono text-[11px]">{eyebrow}</p>
        <h2 id={`${id}-title`} className="mt-3 text-[clamp(1.875rem,4.6vw,3.25rem)] leading-[1.04] font-semibold tracking-[-0.035em] text-balance">
          {title}
        </h2>
        {text && <p className="text-soft mt-4 text-base leading-7 text-pretty md:text-lg">{text}</p>}
      </header>
      {children}
    </section>
  )
}

export const Settle = ({ delay = 0, className, children }: { delay?: number; className?: string; children: ReactNode }) => (
  <motion.div
    initial={{ y: 28 }}
    whileInView={{ y: 0 }}
    viewport={{ once: true, margin: '0px 0px -40px' }}
    transition={{ type: 'spring', visualDuration: 0.6, bounce: 0.15, delay }}
    className={className}
  >
    {children}
  </motion.div>
)

export function Halves({ className }: { className?: string }) {
  const lime = useId()
  const white = useId()
  return (
    <svg viewBox="0 0 1200 700" preserveAspectRatio="xMidYMid slice" className={cx('pointer-events-none absolute inset-0 size-full', className)} aria-hidden>
      <radialGradient id={lime} cx="540" cy="620" r="600" gradientUnits="userSpaceOnUse">
        <stop offset="0.35" className="[stop-color:var(--color-accent)]" stopOpacity="0.02" />
        <stop offset="0.86" className="[stop-color:var(--color-accent)]" stopOpacity="0.34" />
        <stop offset="1" className="[stop-color:var(--color-accent)]" stopOpacity="0.76" />
      </radialGradient>
      <radialGradient id={white} cx="660" cy="120" r="600" gradientUnits="userSpaceOnUse">
        <stop offset="0.3" className="[stop-color:var(--color-accent)]" stopOpacity="0" />
        <stop offset="0.9" className="[stop-color:var(--color-accent)]" stopOpacity="0.14" />
        <stop offset="1" stopColor="#fff" stopOpacity="0.4" />
      </radialGradient>
      <path d="M540 20a600 600 0 0 0 0 1200z" fill={`url(#${lime})`} />
      <path d="M660 -480a600 600 0 0 1 0 1200z" fill={`url(#${white})`} />
    </svg>
  )
}
