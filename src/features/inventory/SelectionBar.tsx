import { Hammer, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { Button, IconButton } from '@/components/ui/Button'
import { ItemImage } from '@/components/ui/Display'
import { ErrorText, Swap } from '@/components/ui/Motion'
import { formatCount, formatPayout } from '@/lib/format'
import type { summarize } from './model'

const SHOWN_IMAGES = 4

export function SelectionBar({ summary, selected, busy, error, onSell, onContract, onClear }: {
  summary: ReturnType<typeof summarize>
  selected: InventoryItem[]
  busy: boolean
  error: string | null
  onSell: () => void
  onContract: (() => void) | null
  onClear: () => void
}) {
  const { pieces, valueCents, unpriced } = summary
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24 }}
      className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex flex-col items-center gap-2 max-md:bottom-1 max-md:items-stretch max-md:px-3"
    >
      {error && (
        <ErrorText className="border-bad/40 bg-raised pointer-events-auto max-w-lg rounded-xl border px-3 py-1.5 text-alarm">
          {error}
        </ErrorText>
      )}
      <div
        role="region"
        aria-label="Auswahl"
        className="border-line bg-raised pointer-events-auto flex h-12 items-center gap-3 rounded-full border pr-2 pl-3 whitespace-nowrap shadow-2xl shadow-black/40 max-md:h-auto max-md:flex-wrap max-md:gap-y-1 max-md:rounded-3xl max-md:p-2 max-md:pl-3"
      >
        <span aria-hidden className="flex -space-x-2">
          <AnimatePresence initial={false}>
            {selected.slice(0, SHOWN_IMAGES).map(({ assetId, item, ...owned }) => (
              <motion.span
                key={assetId}
                layout="position"
                initial={{ opacity: 0, scale: 0.5 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.5 }}
                className="border-raised flex rounded-lg border-2"
              >
                <ItemImage src={item.imageUrl} decor={owned} className="bg-active! h-7 w-9 [&>img]:p-0!" />
              </motion.span>
            ))}
          </AnimatePresence>
        </span>
        <span aria-live="polite" className="money max-md:min-w-0 max-md:flex-1 max-md:truncate">
          {formatCount(pieces)} ausgewählt
          <span className="text-dim"> · </span>
          {unpriced < pieces && (
            <strong className="font-semibold">
              <Swap value={String(valueCents)}>{formatPayout(valueCents)}</Swap>
            </strong>
          )}
          {unpriced > 0 && (
            <span className="text-soft">
              {unpriced < pieces ? ` + ${formatCount(unpriced)} ohne Preis` : 'Preis unbekannt'}
            </span>
          )}
        </span>
        <Button variant="primary" busy={busy} className="max-md:order-1 max-md:-ml-2 max-md:basis-full" onClick={onSell}>
          In den Verkauf übernehmen
        </Button>
        {onContract && (
          <Button className="bg-active! max-md:order-1 max-md:basis-full" onClick={onContract}>
            <Hammer className="size-3.5" aria-hidden /> Trade-Up prüfen
          </Button>
        )}
        <IconButton label="Auswahl aufheben" onClick={onClear}>
          <X />
        </IconButton>
      </div>
    </motion.div>
  )
}
