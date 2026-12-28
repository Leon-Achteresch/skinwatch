import { AnimatePresence, type HTMLMotionProps, motion } from 'motion/react'
import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'
import { Spinner } from './Motion'

const VARIANTS = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover',
  accent: 'bg-accent text-on-accent hover:bg-accent/85',
  secondary: 'bg-raised text-ink hover:bg-active',
  ghost: 'text-soft hover:bg-raised hover:text-ink',
  danger: 'bg-bad/15 text-alarm hover:bg-bad/25',
}

export const buttonClass = (variant: keyof typeof VARIANTS, className?: string) =>
  cx(
    'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-[13px] font-medium whitespace-nowrap disabled:opacity-50 touch:h-11',
    VARIANTS[variant],
    className,
  )

type ButtonElementProps = Omit<HTMLMotionProps<'button'>, 'children'> & { children?: ReactNode }

interface ButtonProps extends ButtonElementProps {
  variant?: keyof typeof VARIANTS
  busy?: boolean
}

export function Button({ variant = 'secondary', busy, className, children, disabled, ...props }: ButtonProps) {
  return (
    <motion.button
      type="button"
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={buttonClass(variant, className)}
      whileTap={{ scale: 0.96 }}
      {...props}
    >
      <AnimatePresence initial={false}>
        {busy && (
          <motion.span
            className="flex"
            initial={{ width: 0, marginRight: -6, opacity: 0 }}
            animate={{ width: 'auto', marginRight: 0, opacity: 1 }}
            exit={{ width: 0, marginRight: -6, opacity: 0 }}
          >
            <Spinner className="size-3.5" />
          </motion.span>
        )}
      </AnimatePresence>
      {children}
    </motion.button>
  )
}

interface IconButtonProps extends ButtonElementProps {
  label: string
}

export function IconButton({ label, className, ...props }: IconButtonProps) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'text-dim hover:bg-raised hover:text-ink inline-flex size-7 shrink-0 items-center justify-center rounded-full disabled:opacity-40 [&_svg]:size-4 touch:size-11 touch:[&_svg]:size-5',
        className,
      )}
      whileTap={{ scale: 0.86 }}
      {...props}
    />
  )
}
