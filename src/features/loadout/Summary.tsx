import { Check, TriangleAlert, Undo2 } from 'lucide-react'
import { motion } from 'motion/react'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button } from '@/components/ui/Button'
import { MoneyInput } from '@/components/ui/Controls'
import { Card, ItemImage } from '@/components/ui/Display'
import { AnimatedMoney, Reveal, Swap } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { type Change, cheaperConditions, type Choice, summarize } from './model'
import { skinParts } from './slots'

const skinCount = (count: number) => (count === 1 ? '1 Skin' : `${count} Skins`)

export interface FitResult {
  changes: Change[]
  savedCents: number
  slots: LoadoutSlot[]
}

interface SummaryProps {
  loadout: Loadout
  choices: Choice[]
  ownedNames: ReadonlySet<string>
  toBuyCount: number
  selling: WatchEntry[]
  fit: FitResult | null
  saving: boolean
  adding: boolean
  onBudget: (budgetCents: number | null) => void
  onFit: (changes: Change[], savedCents: number) => void
  onUndo: (fit: FitResult) => void
  onAddMissing: () => void
  stopping: boolean
  onStopSelling: () => void
  onShowPlan: () => void
}

export function Summary({
  loadout, choices, ownedNames, toBuyCount, selling, stopping, fit, saving, adding, onBudget, onFit, onUndo, onAddMissing, onStopSelling, onShowPlan,
}: SummaryProps) {
  const { owned, missing, ownedCents, missingCents, unpriced } = summarize(choices)
  const { budgetCents } = loadout
  const overCents = budgetCents === null ? 0 : missingCents - budgetCents
  const cheaper = overCents > 0 ? cheaperConditions(loadout.skins, ownedNames, budgetCents!) : null
  const status = missing.length
    ? [`${skinCount(missing.length)} ${missing.length === 1 ? 'fehlt' : 'fehlen'}`, unpriced > 0 && `${unpriced} ohne Preis`].filter(Boolean).join(', ')
    : choices.length
      ? 'Alles liegt schon in deinem Inventar'
      : 'Tippe auf einen Platz und wähle einen Skin'
  return (
    <Card className="p-5 max-md:p-4">
      <div className="flex flex-wrap items-start gap-x-10 gap-y-4">
        <div className="min-w-[240px] flex-1">
          <p className="text-soft font-medium">Das kostet dich noch</p>
          <p aria-hidden className="money text-[44px] leading-[52px] font-semibold tracking-tight whitespace-nowrap max-md:text-4xl max-md:leading-11">
            <AnimatedMoney cents={missingCents} />
          </p>
          <p aria-live="polite" className="sr-only">{`Das kostet dich noch ${formatMoney(missingCents)}`}</p>
          <p className="money">{status}</p>
          {owned.length > 0 && (
            <p className="text-dim money">
              Ganzes Loadout {formatMoney(ownedCents + missingCents)}
              {missing.length > 0 && `, davon ${formatMoney(ownedCents)} schon deins`}
            </p>
          )}
        </div>
        <div className="min-w-[min(280px,100%)] flex-1 space-y-3">
          <Budget budgetCents={budgetCents} spentCents={missingCents} onBudget={onBudget} />
          <Reveal show={cheaper !== null}>
            {cheaper &&
              (cheaper.fits ? (
                <Button
                  variant="accent"
                  className="w-full"
                  busy={saving}
                  onClick={() => onFit(cheaper.changes, missingCents - cheaper.cents)}
                >
                  Ins Budget bringen
                </Button>
              ) : (
                <p className="text-soft money">
                  Auch im günstigsten Zustand {formatMoney(cheaper.cents - budgetCents!)} drüber. Tausch einen teuren Skin.
                </p>
              ))}
          </Reveal>
          {toBuyCount > 0 ? (
            <Button variant={cheaper?.fits ? 'secondary' : 'primary'} className="w-full" busy={adding} onClick={onAddMissing}>
              {toBuyCount === missing.length ? 'Fehlende Skins auf die Kaufliste' : `${skinCount(toBuyCount)} auf die Kaufliste`}
            </Button>
          ) : (
            missing.length > 0 && (
              <Button className="w-full" onClick={onShowPlan}>
                <Check className="text-accent size-3.5" aria-hidden /> Auf der Kaufliste, zum Tauschplan
              </Button>
            )
          )}
        </div>
      </div>
      <Reveal show={fit !== null}>
        {fit && (
          <div role="status" className="border-line mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
            <span className="money font-medium">{formatMoney(fit.savedCents)} gespart</span>
            {fit.changes.map(({ from, to }) => (
              <span key={from.item.name} className="text-soft flex items-center gap-1.5">
                <ItemImage src={to.item.imageUrl} className="size-7" />
                {skinParts(from.item.name).title}
                <span className="font-mono text-xs">
                  {skinParts(from.item.name).wear} → <span className="text-ink">{skinParts(to.item.name).wear}</span>
                </span>
              </span>
            ))}
            <Button variant="ghost" className="ml-auto px-3!" disabled={saving} onClick={() => onUndo(fit)}>
              <Undo2 className="size-3.5" aria-hidden /> Rückgängig
            </Button>
          </div>
        )}
      </Reveal>
      <Reveal show={selling.length > 0}>
        <div className="border-line mt-4 flex items-center gap-2.5 border-t pt-3">
          <TriangleAlert className="text-warn size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1 md:flex md:items-center md:gap-3">
            <p>Steht noch zum Verkauf</p>
            <ul className="flex flex-wrap gap-x-3 gap-y-1 max-md:mt-1">
              {selling.map(({ item }) => (
                <li key={item.name} className="text-soft flex items-center gap-1.5">
                  <ItemImage src={item.imageUrl} className="size-7" />
                  {skinParts(item.name).title}
                </li>
              ))}
            </ul>
          </div>
          <Button variant="ghost" className="px-3!" busy={stopping} onClick={onStopSelling}>
            Nicht verkaufen
          </Button>
        </div>
      </Reveal>
    </Card>
  )
}

function Budget({ budgetCents, spentCents, onBudget }: {
  budgetCents: number | null
  spentCents: number
  onBudget: (budgetCents: number | null) => void
}) {
  const leftCents = budgetCents === null ? 0 : budgetCents - spentCents
  const over = leftCents < 0
  return (
    <div>
      <div className="flex items-center gap-3">
        <span className="text-soft flex-1">Budget</span>
        <div className="w-32">
          <MoneyInput label="Budget" placeholder="Keins" cents={budgetCents} onCommit={onBudget} />
        </div>
      </div>
      <Reveal show={budgetCents !== null}>
        <div className="bg-active mt-2.5 h-1.5 overflow-hidden rounded-[3px]">
          <motion.div
            className={cx('h-full rounded-[3px]', over ? 'bg-bad' : 'bg-accent')}
            initial={false}
            animate={{ width: `${budgetCents ? Math.min(1, spentCents / budgetCents) * 100 : 0}%` }}
            transition={{ type: 'spring', visualDuration: 0.6, bounce: 0 }}
          />
        </div>
        <p className={cx('money mt-1.5 text-right font-medium', over && 'text-red-300')}>
          <Swap value={String(over)}>
            {formatMoney(Math.abs(leftCents))} {over ? 'drüber' : 'übrig'}
          </Swap>
        </p>
      </Reveal>
    </div>
  )
}
