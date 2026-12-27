import type { ReactNode } from 'react'

export function Row({ label, hint, children }: { label: string; hint: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center justify-between gap-4 px-4 py-2.5 text-left max-md:flex-wrap max-md:gap-y-2">
      <div className="min-w-0">
        <p className="font-medium">{label}</p>
        <p className="text-dim text-xs">{hint}</p>
      </div>
      {children}
    </div>
  )
}
