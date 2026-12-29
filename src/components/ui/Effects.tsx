import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react'
import { type PointerEvent, type ReactNode, useState } from 'react'
import { cx } from '@/lib/cx'

const FOLLOW = { stiffness: 260, damping: 22 }

export function useTilt(degrees: number) {
  const reduced = useReducedMotion()
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const rotateX = useSpring(useTransform(y, [-0.5, 0.5], [degrees, -degrees]), FOLLOW)
  const rotateY = useSpring(useTransform(x, [-0.5, 0.5], [-degrees, degrees]), FOLLOW)
  return {
    style: { rotateX, rotateY, transformPerspective: 700 },
    onPointerMove: ({ currentTarget, clientX, clientY, pointerType }: PointerEvent<HTMLElement>) => {
      if (reduced || pointerType !== 'mouse') return
      const { left, top, width, height } = currentTarget.getBoundingClientRect()
      const across = (clientX - left) / width
      const down = (clientY - top) / height
      x.set(across - 0.5)
      y.set(down - 0.5)
      currentTarget.style.setProperty('--shine-x', `${across * 100}%`)
      currentTarget.style.setProperty('--shine-y', `${down * 100}%`)
    },
    onPointerLeave: () => {
      x.set(0)
      y.set(0)
    },
  }
}

export const Shine = ({ className }: { className?: string }) => (
  <span
    aria-hidden
    className={cx(
      'pointer-events-none absolute inset-0 opacity-0 mix-blend-plus-lighter transition-opacity duration-300 group-hover/shine:opacity-100 motion-reduce:hidden [background:radial-gradient(55%_70%_at_var(--shine-x,50%)_var(--shine-y,0%),rgb(255_255_255/0.16),transparent)]',
      className,
    )}
  />
)

export const Dots = ({ className }: { className: string }) => (
  <span aria-hidden className={cx('pointer-events-none absolute inset-0 [background-image:radial-gradient(currentColor_1px,transparent_1.5px)] [background-size:10px_10px]', className)} />
)

const SPARKS = 18
export const CONFETTI = ['#b8f03c', '#ffffff', '#f5a524']

export function Burst({ colors = CONFETTI, reach = 90 }: { colors?: string[]; reach?: number }) {
  const reduced = useReducedMotion()
  const [sparks] = useState(() =>
    Array.from({ length: SPARKS }, (_, index) => {
      const angle = ((index + Math.random() * 0.7) / SPARKS) * Math.PI * 2
      const distance = reach * (0.55 + Math.random() * 0.45)
      return {
        x: Math.cos(angle) * distance,
        y: Math.sin(angle) * distance,
        size: 3 + Math.random() * 4,
        color: colors[index % colors.length],
      }
    }),
  )
  if (reduced) return null
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
      {sparks.map(({ x, y, size, color }, index) => (
        <motion.span
          key={index}
          className="absolute rounded-full"
          style={{ width: size, height: size, backgroundColor: color }}
          initial={{ x: 0, y: 0, scale: 1, opacity: 1 }}
          animate={{ x, y: [0, y * 0.9, y + reach * 0.18], scale: [1, 1, 0], opacity: [1, 1, 0] }}
          transition={{ duration: 0.75, ease: [0.12, 0.7, 0.3, 1] }}
        />
      ))}
    </span>
  )
}

export function Ring({ value, className, children }: { value: number; className?: string; children: ReactNode }) {
  return (
    <span className={cx('relative flex shrink-0 items-center justify-center', className)}>
      <svg viewBox="0 0 64 64" fill="none" strokeWidth="6" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="32" cy="32" r="28" className="stroke-active" />
        <motion.circle
          cx="32"
          cy="32"
          r="28"
          strokeLinecap="round"
          className="stroke-accent"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: value, opacity: value > 0 ? 1 : 0 }}
          transition={{ type: 'spring', visualDuration: 0.9, bounce: 0.15 }}
        />
      </svg>
      {children}
    </span>
  )
}
