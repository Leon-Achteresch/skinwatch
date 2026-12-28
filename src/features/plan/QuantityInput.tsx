import { Minus, Plus } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'

const MAX = 9999
const BUTTON =
  'text-dim hover:text-ink flex h-full w-6 shrink-0 items-center justify-center rounded-lg disabled:opacity-40 [&_svg]:size-3 touch:w-11 touch:[&_svg]:size-4'

export function QuantityInput({ value, onCommit, itemName }: {
  value: number
  onCommit: (value: number) => void
  itemName: string
}) {
  const shown = String(value)
  const [draft, setDraft] = useState(shown)
  useEffect(() => setDraft(shown), [shown])
  const commit = () => {
    const next = Math.min(MAX, Number(draft))
    if (next >= 1 && next !== value) onCommit(next)
    else setDraft(shown)
  }
  return (
    <div className="border-line bg-canvas focus-within:border-dim flex h-7 shrink-0 items-center rounded-lg border touch:h-11.5">
      <motion.button
        type="button"
        whileTap={{ scale: 0.8 }}
        aria-label={`Menge verringern, ${itemName}`}
        disabled={value <= 1}
        onClick={() => onCommit(value - 1)}
        className={BUTTON}
      >
        <Minus aria-hidden />
      </motion.button>
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value.replace(/\D/g, ''))}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') setDraft(shown)
        }}
        inputMode="numeric"
        autoComplete="off"
        aria-label={`Menge, ${itemName}`}
        style={{ width: `${Math.max(2, draft.length)}ch` }}
        className="money box-content bg-transparent text-center outline-none select-text touch:h-full touch:px-1 touch:min-[360px]:min-w-9"
      />
      <motion.button
        type="button"
        whileTap={{ scale: 0.8 }}
        aria-label={`Menge erhöhen, ${itemName}`}
        disabled={value >= MAX}
        onClick={() => onCommit(value + 1)}
        className={BUTTON}
      >
        <Plus aria-hidden />
      </motion.button>
    </div>
  )
}
