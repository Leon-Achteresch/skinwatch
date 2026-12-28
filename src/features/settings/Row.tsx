import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export function Row({ icon: Icon, label, hint, children }: { icon: LucideIcon; label: string; hint: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-16 items-center justify-between gap-4 px-4 py-3 text-left max-md:flex-wrap max-md:gap-y-2.5">
      <div className="flex min-w-0 items-center gap-3">
        <span className="bg-raised flex size-9 shrink-0 items-center justify-center rounded-xl">
          <Icon className="size-4.5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="font-medium">{label}</p>
          <p className="text-dim text-xs">{hint}</p>
        </div>
      </div>
      {children}
    </div>
  )
}
