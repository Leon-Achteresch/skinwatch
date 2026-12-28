import { cx } from '@/lib/cx'

export const Logo = ({ className }: { className?: string }) => (
  <svg viewBox="110 76 292 358" className={cx('shrink-0', className)} aria-hidden>
    <path d="M241 180a124 124 0 0 0 0 248z" className="fill-accent" />
    <path d="M271 83a124 124 0 0 1 0 248z" className="fill-current" />
  </svg>
)
