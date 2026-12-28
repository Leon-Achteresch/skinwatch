import { ArrowRight } from 'lucide-react'

export function Heading({ id, title, action, onAction }: { id: string; title: string; action?: string; onAction?: () => void }) {
  return (
    <div className="mb-2.5 flex h-6 items-center gap-3 px-0.5">
      <h2 id={id} className="min-w-0 flex-1 truncate text-sm font-semibold">
        {title}
      </h2>
      {action && (
        <button type="button" onClick={onAction} className="text-soft hover:text-ink group relative flex items-center gap-1 text-xs font-medium touch:after:absolute touch:after:-inset-3">
          {action}
          <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </button>
      )}
    </div>
  )
}
