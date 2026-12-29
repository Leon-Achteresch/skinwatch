import { ArrowRight, Bot, Trash2 } from 'lucide-react'
import { motion } from 'motion/react'
import type { Contract } from '@/bindings/Contract'
import { IconButton } from '@/components/ui/Button'
import { Badge, ItemImage } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { ROW_BUTTON } from '@/features/alerts/logic'
import { ChanceBar } from '@/features/contract/ChanceBar'
import { cx } from '@/lib/cx'
import { formatMoney, formatShare, formatSignedMoney, formatTrend } from '@/lib/format'
import { bestOutcome, outcomesOf } from './model'

const SHOWN = 3
const TILT = ['-rotate-6', 'rotate-3', '-rotate-2']

export function TradeUpCard({ name, note, byAi, contract, index, onOpen, onRemove }: {
  name: string
  note?: string | null
  byAi?: boolean
  contract: Contract | null
  index: number
  onOpen: () => void
  onRemove?: () => void
}) {
  const best = contract && bestOutcome(contract)
  return (
    <li className="flex min-w-0">
      <Rise index={Math.min(index, 8)} className="flex w-full min-w-0">
        <motion.article
          initial="rest"
          whileHover="hover"
          className="group/card border-line bg-surface hover:border-idle relative isolate flex w-full min-w-0 flex-col overflow-hidden rounded-2xl border"
        >
          <div
            aria-hidden
            style={{ color: best?.item.rarityColor ?? undefined }}
            className="border-line relative isolate flex h-25 items-center justify-between gap-2 border-b px-4"
          >
            <span className="absolute inset-0 -z-10 opacity-25 [background:radial-gradient(70%_120%_at_85%_60%,currentColor,transparent)] light:opacity-20" />
            <span className="grid shrink-0 grid-cols-5 gap-0.75">
              {(contract ? contract.inputs : []).map(({ item }, place) => (
                <ItemImage key={place} src={item.imageUrl} glow={item.rarityColor} className="h-6 w-7 rounded-md! [&_img]:p-0!" />
              ))}
            </span>
            <motion.span variants={{ rest: { x: 0 }, hover: { x: 5 } }} className="text-dim shrink-0">
              <ArrowRight className="size-5" />
            </motion.span>
            <span className="flex min-w-0 -space-x-6">
              {(contract ? outcomesOf(contract).slice(0, SHOWN) : []).map((item, place) => (
                <motion.span key={item.name} variants={{ rest: { x: 0, y: 0 }, hover: { x: (place - 1) * 6, y: -3 } }} className={cx('border-line bg-raised h-14 w-16 shrink-0 overflow-hidden rounded-xl border shadow-lg shadow-black/20', TILT[place])}>
                  <ItemImage src={item.imageUrl} glow={item.rarityColor} className="size-full rounded-none!" />
                </motion.span>
              ))}
            </span>
          </div>
          <div className="flex flex-1 flex-col gap-3 p-4">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="min-w-0 flex-1 font-semibold">
                  <button type="button" onClick={onOpen} className={cx(ROW_BUTTON, 'w-full')}>
                    <span className="truncate">{name}</span>
                  </button>
                </h3>
                {onRemove && (
                  <IconButton label={`${name} löschen`} className="relative z-10 -my-1 opacity-0 transition-opacity group-hover/card:opacity-100 focus-visible:opacity-100 touch:opacity-100" onClick={onRemove}>
                    <Trash2 />
                  </IconButton>
                )}
                {byAi && (
                  <Badge tone="accent">
                    <Bot className="size-3" aria-hidden /> KI
                  </Badge>
                )}
              </div>
              {note && (
                <p className="text-dim mt-0.5 truncate text-xs" title={note}>
                  {note}
                </p>
              )}
            </div>
            {contract ? <Numbers contract={contract} /> : <p className="text-dim mt-auto">Lässt sich gerade nicht berechnen</p>}
          </div>
        </motion.article>
      </Rise>
    </li>
  )
}

function Numbers({ contract }: { contract: Contract }) {
  const { costCents, expectedCents, winChance } = contract
  const roi = expectedCents === null || !costCents ? null : expectedCents / costCents
  return (
    <div className="mt-auto">
      <div className="flex items-end justify-between gap-3">
        <p>
          <span
            className={cx(
              'money block text-xl leading-6 font-semibold tracking-tight',
              expectedCents === null ? 'text-dim' : expectedCents > 0 ? 'text-accent' : 'text-warn',
            )}
          >
            {expectedCents === null ? '–' : formatSignedMoney(expectedCents)}
          </span>
          <span className="text-dim money block text-[11px] leading-4">{roi === null ? 'Preis fehlt' : `${formatTrend(roi * 10_000)} im Schnitt`}</span>
        </p>
        <dl className="money flex gap-4 text-right">
          <Fact label="Einsatz" value={costCents === null ? '–' : formatMoney(costCents)} />
          <Fact label="Chance" value={winChance === null ? '–' : formatShare(winChance)} />
        </dl>
      </div>
      <ChanceBar contract={contract} className="mt-3 h-1.5" />
    </div>
  )
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="flex flex-col-reverse">
    <dt className="text-dim text-[11px] leading-4">{label}</dt>
    <dd className="leading-6 font-medium">{value}</dd>
  </div>
)
