import { LoaderCircle } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cx } from '@/lib/cx'

const VARIANTS = {
  primary: 'bg-white text-black hover:bg-neutral-200',
  accent: 'bg-accent text-black hover:bg-accent/85',
  secondary: 'bg-raised text-neutral-200 hover:bg-active',
  ghost: 'text-soft hover:bg-raised hover:text-ink',
  danger: 'bg-bad/15 text-red-300 hover:bg-bad/25',
}

export const buttonClass = (variant: keyof typeof VARIANTS, className?: string) =>
  cx(
    'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-[13px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 touch:h-11',
    VARIANTS[variant],
    className,
  )

interface ButtonProps extends ComponentProps<'button'> {
  variant?: keyof typeof VARIANTS
  busy?: boolean
}

export function Button({ variant = 'secondary', busy, className, children, disabled, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={buttonClass(variant, className)}
      {...props}
    >
      {busy && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

interface IconButtonProps extends ComponentProps<'button'> {
  label: string
}

export function IconButton({ label, className, ...props }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'text-dim hover:bg-raised hover:text-ink inline-flex size-7 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 [&_svg]:size-4 touch:size-11 touch:[&_svg]:size-5',
        className,
      )}
      {...props}
    />
  )
}
