import { Wallet } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { MoneyInput } from '@/components/ui/Controls'
import { Burst } from '@/components/ui/Effects'
import { SPRING, Swap } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { budgetScale } from './model'

const percent = (share: number) => `${Math.min(1, Math.max(0, share)) * 100}%`

export function Budget({ budgetCents, spentCents, saving, onBudget }: {
  budgetCents: number | null
  spentCents: number
  saving: boolean
  onBudget: (budgetCents: number | null) => void
}) {
  const [draft, setDraft] = useState<number | null>()
  const sent = useRef(budgetCents)
  useEffect(() => {
    if (saving) return
    const settled = sent.current
    sent.current = budgetCents
    setDraft((now) => (now === settled ? undefined : now))
  }, [saving, budgetCents])
  const { topCents, stepCents } = budgetScale(spentCents, budgetCents)
  const endCents = topCents + stepCents
  const limit = draft === undefined ? budgetCents : draft
  const position = (limit ?? endCents) / endCents
  const spent = spentCents / endCents
  const leftCents = (limit ?? 0) - spentCents
  const over = limit !== null && leftCents < 0
  const burst = useBudgetHit(over, limit)
  const commit = () => {
    if (draft === undefined) return
    if (draft !== sent.current) {
      sent.current = draft
      onBudget(draft)
    } else if (!saving) setDraft(undefined)
  }
  const transition = draft === undefined ? { ...SPRING, visualDuration: 0.5 } : { duration: 0 }
  return (
    <div className="mt-3">
      <div className="flex items-center gap-2.5">
        <Wallet className="text-dim size-4 shrink-0" aria-hidden />
        <span className="text-soft flex-1">Budget</span>
        <p className={cx('money truncate text-xs', over ? 'font-medium text-red-300' : limit === null ? 'text-dim' : 'text-ink font-medium')}>
          <Swap value={limit === null ? 'none' : String(over)}>
            {limit === null ? 'Zieh am Regler' : `${formatMoney(Math.abs(leftCents))} ${over ? 'drüber' : 'übrig'}`}
          </Swap>
        </p>
        <div className="w-24 shrink-0">
          <MoneyInput label="Budget" placeholder="Kein Limit" cents={limit} onCommit={onBudget} />
        </div>
      </div>
      <div className="touch:h-11 relative mt-1 h-8">
        <input
          type="range"
          aria-label="Budget einstellen"
          aria-valuetext={limit === null ? 'Kein Limit' : formatMoney(limit)}
          min={0}
          max={endCents}
          step={stepCents}
          value={Math.min(limit ?? endCents, endCents)}
          onChange={({ target }) => {
            const cents = Number(target.value)
            setDraft(cents > topCents ? null : Math.max(cents, stepCents))
          }}
          onPointerUp={commit}
          onPointerCancel={commit}
          onKeyUp={commit}
          onBlur={commit}
          className="peer absolute inset-0 size-full cursor-grab! touch-pan-y opacity-0 active:cursor-grabbing!"
        />
        <div aria-hidden className="pointer-events-none absolute inset-x-2 top-1/2 h-3 -translate-y-1/2 [mask-image:repeating-linear-gradient(90deg,#000_0_5px,transparent_5px_8px)]">
          <span className="bg-raised absolute inset-0" />
          <motion.span initial={false} animate={{ width: percent(position) }} transition={transition} className="absolute inset-y-0 left-0 bg-neutral-600" />
          <motion.span initial={false} animate={{ width: percent(spent) }} transition={transition} className="bg-bad absolute inset-y-0 left-0" />
          <motion.span initial={false} animate={{ width: percent(Math.min(spent, position)) }} transition={transition} className="bg-accent absolute inset-y-0 left-0" />
        </div>
        <span
          aria-hidden
          className="peer-focus-visible:[&>span]:outline-accent pointer-events-none absolute inset-x-2 inset-y-0 peer-focus-visible:[&>span]:outline-2 peer-focus-visible:[&>span]:outline-offset-2"
        >
          <motion.span
            initial={false}
            animate={{ left: percent(position), scale: draft === undefined ? 1 : 1.15 }}
            transition={{ left: transition }}
            className="absolute top-1/2 -mt-3 -ml-1.5 flex h-6 w-3 items-center justify-center gap-0.5 rounded-full bg-white"
          >
            <span className="h-2 w-px bg-black/35" />
            <span className="h-2 w-px bg-black/35" />
            {burst > 0 && <Burst key={burst} colors={['#b8f03c', '#ffffff']} reach={70} />}
          </motion.span>
        </span>
      </div>
    </div>
  )
}

function useBudgetHit(over: boolean, limit: number | null): number {
  const [hits, setHits] = useState(0)
  const before = useRef({ over, limit })
  useEffect(() => {
    if (before.current.over && !over && before.current.limit === limit) setHits((count) => count + 1)
    before.current = { over, limit }
  }, [over, limit])
  return hits
}
