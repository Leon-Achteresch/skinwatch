import { TriangleAlert } from 'lucide-react'
import { motion } from 'motion/react'
import type { Contract } from '@/bindings/Contract'
import type { ContractOutcome } from '@/bindings/ContractOutcome'
import { CompareBar } from '@/components/ui/CompareBar'
import { Badge, ItemImage, ItemName } from '@/components/ui/Display'
import { AnimatedMoney, OrderedRow } from '@/components/ui/Motion'
import { formatFloat } from '@/features/inventory/model'
import { cx } from '@/lib/cx'
import { formatMoney, formatShare, formatSignedMoney } from '@/lib/format'
import { chanceAfter, worstCents } from './model'

const SOME_CONTRACTS = 3
const SLAM = { type: 'spring', visualDuration: 0.35, bounce: 0.55, delay: 0.55 } as const

export interface Goal {
  name: string
  chance: number
  costPerHitCents: number
  buyCents: number
}

export function Result({ contract, filled, goal }: { contract: Contract; filled: boolean; goal?: Goal }) {
  const { outcomes, costCents, expectedCents, winChance } = contract
  const worst = worstCents(contract)
  return (
    <section aria-label="Ergebnis" className="space-y-4">
      {goal ? (
        <GoalVerdict goal={goal} />
      ) : (
        <div className="relative">
          <p className="label-mono">Im Schnitt</p>
          <p
            className={cx(
              'money mt-1 text-[26px] leading-8 font-semibold tracking-tight',
              expectedCents === null ? 'text-dim' : expectedCents >= 0 ? 'text-accent' : 'text-ink',
            )}
          >
            {expectedCents === null ? '–' : <AnimatedMoney cents={expectedCents} format={formatSignedMoney} />}
          </p>
          {filled && expectedCents !== null && <Stamp good={expectedCents > 0} />}
          {!filled && <p className="text-soft mt-1">Füll alle {contract.size} Plätze, dann siehst du Gewinn oder Verlust.</p>}
          {filled && expectedCents === null && <p className="text-soft mt-1">Für ein Ergebnis fehlt ein Preis. Darum gibt es hier keine Zahl.</p>}
        </div>
      )}
      <dl className="border-line divide-line grid grid-cols-3 divide-x rounded-2xl border py-2.5">
        <Fact label="Einsatz" value={costCents === null ? '–' : formatMoney(costCents)} />
        <Fact label="Gewinnchance" value={winChance === null ? '–' : formatShare(winChance)} />
        <Fact label="Schlimmstens" value={filled && worst !== null ? formatSignedMoney(worst) : '–'} />
      </dl>
      <div>
        <div aria-hidden className="mb-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
          {outcomes.map((outcome) => (
            <motion.span
              key={outcome.item.name}
              layout
              className={isWin(outcome, costCents) ? 'bg-accent' : 'bg-neutral-600'}
              style={{ flexGrow: outcome.chance, flexBasis: 0 }}
            />
          ))}
        </div>
        <ul aria-label="Mögliche Ergebnisse">
          {outcomes.map((outcome, index) => (
            <OrderedRow key={outcome.item.name} index={index} className="flex items-center gap-3 py-1.5">
              <ItemImage src={outcome.item.imageUrl} glow={outcome.item.rarityColor} className="h-10 w-13" />
              <span className="min-w-0 flex-1">
                <ItemName item={outcome.item} />
                <span className="text-dim money flex flex-wrap items-center gap-x-1.5 text-[11px] leading-4">
                  Float {formatFloat(outcome.floatValue)}
                  {outcome.nearBorder && <Badge tone="warn">Knapp an der Grenze</Badge>}
                </span>
              </span>
              <span className="money text-right">
                <span className={cx('block font-medium', isWin(outcome, costCents) && 'text-accent')}>
                  {outcome.netCents === null ? 'Kein Preis' : formatMoney(outcome.netCents)}
                </span>
                <span className="text-dim block text-[11px] leading-4">{formatShare(outcome.chance)}</span>
              </span>
            </OrderedRow>
          ))}
        </ul>
      </div>
      <p className="text-dim flex items-start gap-2 text-[11px] leading-4">
        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
        Durchschnitt, kein Versprechen. Valve veröffentlicht weder Chancen noch Float-Formel.
      </p>
    </section>
  )
}

const isWin = ({ netCents }: ContractOutcome, costCents: number | null) => netCents !== null && costCents !== null && netCents > costCents

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="min-w-0 px-3">
    <dt className="text-dim truncate text-[11px] leading-4">{label}</dt>
    <dd className="money truncate font-medium">{value}</dd>
  </div>
)

const Stamp = ({ good }: { good: boolean }) => (
  <motion.span
    aria-hidden
    key={String(good)}
    initial={{ opacity: 0, scale: 2.4, rotate: 14 }}
    animate={{ opacity: 1, scale: 1, rotate: -7 }}
    transition={SLAM}
    className={cx(
      'absolute top-1 right-1 rounded-lg border-2 px-2.5 py-1 font-mono text-xs font-bold tracking-widest uppercase',
      good ? 'border-accent text-accent' : 'border-warn text-warn',
    )}
  >
    {good ? 'Lohnt sich' : 'Verlust'}
  </motion.span>
)

function GoalVerdict({ goal: { chance, costPerHitCents, buyCents } }: { goal: Goal }) {
  const difference = costPerHitCents - buyCents
  const most = Math.max(costPerHitCents, buyCents)
  return (
    <div>
      <p className="text-[17px] leading-6 font-semibold">
        {difference > 0 ? (
          <>Kaufen ist im Schnitt {formatMoney(difference)} billiger.</>
        ) : (
          <>Bauen ist im Schnitt {formatMoney(-difference)} billiger.</>
        )}
      </p>
      <dl className="mt-3 space-y-2">
        <CompareBar label="Fertig kaufen" cents={buyCents} most={most} best={difference > 0} />
        <CompareBar label="Selbst bauen" cents={costPerHitCents} most={most} best={difference <= 0} />
      </dl>
      <p className="text-soft money mt-3">
        Chance je Vertrag: {formatShare(chance)}. Nach {SOME_CONTRACTS} Verträgen: {formatShare(chanceAfter(chance, SOME_CONTRACTS))}.
      </p>
    </div>
  )
}
