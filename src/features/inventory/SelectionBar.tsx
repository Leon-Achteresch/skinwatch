import { X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/Button'
import { formatCount, formatMoney } from '@/lib/format'
import type { summarize } from './model'

export function SelectionBar({ summary, busy, error, onSell, onClear }: {
  summary: ReturnType<typeof summarize>
  busy: boolean
  error: string | null
  onSell: () => void
  onClear: () => void
}) {
  const { pieces, valueCents, unpriced } = summary
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex flex-col items-center gap-2 max-md:bottom-1 max-md:items-stretch max-md:px-3">
      {error && (
        <p role="alert" className="border-bad/40 bg-raised pointer-events-auto max-w-lg rounded-xl border px-3 py-1.5 text-red-300">
          {error}
        </p>
      )}
      <div
        role="region"
        aria-label="Auswahl"
        className="border-line bg-raised animate-rise pointer-events-auto flex h-12 items-center gap-3 rounded-full border pr-2 pl-5 whitespace-nowrap shadow-2xl shadow-black/40 max-md:h-auto max-md:flex-wrap max-md:gap-y-1 max-md:rounded-3xl max-md:p-2 max-md:pl-4"
      >
        <span aria-live="polite" className="money max-md:min-w-0 max-md:flex-1 max-md:truncate">
          {formatCount(pieces)} ausgewählt
          <span className="text-dim"> · </span>
          {unpriced < pieces && <strong className="font-semibold">{formatMoney(valueCents)}</strong>}
          {unpriced > 0 && (
            <span className="text-soft">
              {unpriced < pieces ? ` + ${formatCount(unpriced)} ohne Preis` : 'Preis unbekannt'}
            </span>
          )}
        </span>
        <Button variant="primary" busy={busy} className="max-md:order-1 max-md:-ml-2 max-md:basis-full" onClick={onSell}>
          In den Verkauf übernehmen
        </Button>
        <IconButton label="Auswahl aufheben" onClick={onClear}>
          <X />
        </IconButton>
      </div>
    </div>
  )
}
