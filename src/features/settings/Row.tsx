import { ChevronRight, ExternalLink, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'

export function Row({ icon, label, hint, children }: { icon: LucideIcon; label: ReactNode; hint: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-16 items-center gap-4 px-4 py-3 text-left max-md:flex-wrap max-md:gap-y-2.5">
      <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
        <RowIcon icon={icon} />
        <div className="min-w-0">
          <p className="font-medium">{label}</p>
          <p className="text-dim text-xs">{hint}</p>
        </div>
      </div>
      {children}
    </div>
  )
}

export function LinkRow({ icon, label, hint, extra, leaves, onClick }: {
  icon: LucideIcon
  label: string
  hint?: string
  extra?: ReactNode
  leaves?: boolean
  onClick: () => void
}) {
  const Arrow = leaves ? ExternalLink : ChevronRight
  return (
    <button
      type="button"
      onClick={onClick}
      className="hover:bg-raised/60 active:bg-raised flex min-h-13 w-full items-center gap-3 px-4 py-2 text-left -outline-offset-2 first:rounded-t-2xl last:rounded-b-2xl"
    >
      <RowIcon icon={icon} />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        {hint && <span className="text-dim block text-xs">{hint}</span>}
      </span>
      {extra}
      <Arrow className={cx('text-dim shrink-0', leaves ? 'size-3.5' : 'size-4')} aria-hidden />
    </button>
  )
}

export const Dot = ({ label, className }: { label: string; className: string }) => (
  <span className={cx('size-2 shrink-0 rounded-full', className)}>
    <span className="sr-only">{label}</span>
  </span>
)

export const RowIcon = ({ icon: Icon, className }: { icon: LucideIcon; className?: string }) => (
  <span className={cx('bg-raised flex size-9 shrink-0 items-center justify-center rounded-xl', className)}>
    <Icon className="size-4.5" aria-hidden />
  </span>
)

export function Group({ title, note, index, children }: { title?: string; note?: ReactNode; index?: number; children: ReactNode }) {
  return (
    <Rise index={index}>
      {title && <h3 className="label-mono mb-2 px-1">{title}</h3>}
      <Card className="divide-line divide-y">{children}</Card>
      {note && <p className="text-dim mt-2 px-1 text-xs">{note}</p>}
    </Rise>
  )
}
