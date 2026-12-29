import { Check, ListChecks, type LucideIcon, PackageCheck, ShoppingCart, Tag, Undo2, WandSparkles } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button } from '@/components/ui/Button'
import { Card, ItemImage } from '@/components/ui/Display'
import { Ring } from '@/components/ui/Effects'
import { AnimatedMoney, Reveal, Swap } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatMoney, formatRoundMoney } from '@/lib/format'
import type { Highlight } from './Board'
import { Budget } from './Budget'
import { type Change, cheaperConditions, type Choice, countFilled, summarize } from './model'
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
  fit: FitResult | null
  saving: boolean
  adding: boolean
  highlight: Highlight
  onHighlight: (highlight: Highlight) => void
  onBudget: (budgetCents: number | null) => void
  onFit: (changes: Change[], savedCents: number) => void
  onUndo: (fit: FitResult) => void
  onAddMissing: () => void
  onShowPlan: () => void
  onTrade: () => void
}

export function Summary({
  loadout, choices, ownedNames, toBuyCount, fit, saving, adding, highlight, onHighlight, onBudget, onFit, onUndo, onAddMissing, onShowPlan, onTrade,
}: SummaryProps) {
  const { owned, missing, ownedCents, missingCents, unpriced, unpricedInAll } = summarize(choices)
  const { budgetCents, slots } = loadout
  const filled = countFilled(slots)
  const totalCents = ownedCents + missingCents
  const overCents = budgetCents === null ? 0 : missingCents - budgetCents
  const cheaper = overCents > 0 ? cheaperConditions(loadout.skins, ownedNames, budgetCents!) : null
  const toBuyText = missing.length
    ? `Noch zu kaufen: ${skinCount(missing.length)}${unpriced < missing.length ? ` für ${formatMoney(missingCents)}` : ''}`
    : 'Du musst nichts mehr kaufen'
  const buyText = toBuyCount === missing.length ? 'Fehlende Skins auf die Kaufliste' : `${skinCount(toBuyCount)} auf die Kaufliste`
  return (
    <Card className="flex h-full flex-col p-4">
      <div className="flex items-center gap-3.5">
        <Ring value={filled / slots.length} className="size-14">
          <span className="money text-base font-semibold">
            <Swap value={String(filled)}>{filled}</Swap>
          </span>
        </Ring>
        <div className="min-w-0">
          {choices.length > 0 ? (
            <>
              <p className="text-soft text-xs leading-4">Dein Loadout ist wert</p>
              <p aria-hidden className="money text-[26px] leading-8 font-semibold tracking-tight whitespace-nowrap">
                {totalCents > 0 ? <AnimatedMoney cents={totalCents} /> : 'Noch unbekannt'}
              </p>
              <p className="sr-only">{totalCents > 0 ? formatMoney(totalCents) : 'Noch unbekannt'}</p>
            </>
          ) : (
            <p className="text-lg leading-7 font-semibold tracking-tight">Dein Loadout ist noch leer</p>
          )}
          <p className="text-dim money text-xs leading-4">
            {filled} von {slots.length} Plätzen belegt
          </p>
        </div>
      </div>
      {choices.length > 0 && (
        <>
          <p aria-live="polite" className="sr-only">
            {toBuyText}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Share
              icon={Check}
              tone="bg-accent text-on-accent"
              label="Schon deins"
              value={!owned.length ? 'Noch nichts' : ownedCents > 0 ? formatRoundMoney(ownedCents) : 'Preis unbekannt'}
              count={owned.length}
              active={highlight === 'owned'}
              onClick={() => onHighlight(highlight === 'owned' ? null : 'owned')}
            />
            <Share
              icon={ShoppingCart}
              tone="bg-active text-ink"
              label="Noch zu kaufen"
              value={!missing.length ? 'Nichts' : unpriced === missing.length ? 'Preis unbekannt' : formatRoundMoney(missingCents)}
              count={missing.length}
              active={highlight === 'missing'}
              onClick={() => onHighlight(highlight === 'missing' ? null : 'missing')}
            />
          </div>
          <Reveal show={unpricedInAll > 0 && totalCents > 0}>
            <p className="text-soft pt-2 text-xs">
              {unpricedInAll === 1 ? '1 Skin hat gerade keinen Preis.' : `${unpricedInAll} Skins haben gerade keinen Preis.`}
            </p>
          </Reveal>
        </>
      )}
      <Budget budgetCents={budgetCents} spentCents={missingCents} saving={saving} onBudget={onBudget} />
      <Reveal show={cheaper !== null && !cheaper.fits}>
        <p className="text-soft money pt-2">
          Auch im günstigsten Zustand {formatMoney((cheaper?.cents ?? 0) - (budgetCents ?? 0))} drüber. Tausch einen teuren Skin.
        </p>
      </Reveal>
      <Reveal show={fit !== null}>{fit && <Fit {...fit} saving={saving} onUndo={() => onUndo(fit)} />}</Reveal>
      {missing.length > 0 && (
        <div className="mt-auto flex gap-2 pt-3">
          {cheaper?.fits && (
            <Button variant="accent" className="flex-1 px-3!" busy={saving} onClick={() => onFit(cheaper.changes, missingCents - cheaper.cents)}>
              <WandSparkles className="size-4" aria-hidden /> Ins Budget bringen
            </Button>
          )}
          {toBuyCount > 0 ? (
            <Button variant={cheaper?.fits ? 'secondary' : 'primary'} className="flex-1 px-3!" aria-label={buyText} busy={adding} onClick={onAddMissing}>
              <ShoppingCart className="size-4" aria-hidden /> {cheaper?.fits ? 'Kaufliste' : buyText}
            </Button>
          ) : (
            <Button className="flex-1 px-3!" aria-label="Auf der Kaufliste, zum Tauschplan" onClick={onShowPlan}>
              <ListChecks className="text-accent size-4" aria-hidden /> {cheaper?.fits ? 'Zum Plan' : 'Auf der Kaufliste, zum Tauschplan'}
            </Button>
          )}
        </div>
      )}
      {missing.length > 0 && (
        <Button className="mt-2 w-full" onClick={onTrade}>
          <PackageCheck className="size-4" aria-hidden /> Alles auf einer Seite tauschen
        </Button>
      )}
    </Card>
  )
}

function Share({ icon: Icon, tone, label, value, count, active, onClick }: {
  icon: LucideIcon
  tone: string
  label: string
  value: string
  count: number
  active: boolean
  onClick: () => void
}) {
  return (
    <motion.button
      type="button"
      aria-pressed={active}
      disabled={!count}
      onClick={onClick}
      whileTap={{ scale: 0.97 }}
      title={count ? `${label} im Raster zeigen` : undefined}
      className={cx('flex min-w-0 items-center gap-2.5 rounded-xl border p-2.5 text-left', active ? 'border-accent bg-accent/5' : 'border-line bg-canvas enabled:hover:border-idle')}
    >
      <span className={cx('flex size-7 shrink-0 items-center justify-center rounded-full', count ? tone : 'bg-active text-dim')}>
        <Icon className="size-3.5" strokeWidth={2.5} aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="text-dim block truncate text-[11px] leading-4">{label}</span>
        <span className={cx('money block truncate font-semibold', !count && 'text-soft font-medium')}>{value}</span>
      </span>
    </motion.button>
  )
}

function Fit({ changes, savedCents, saving, onUndo }: FitResult & { saving: boolean; onUndo: () => void }) {
  return (
    <div role="status" className="bg-canvas border-line mt-3 rounded-xl border p-2.5">
      <div className="flex items-center gap-2">
        <span className="money min-w-0 flex-1 font-medium">{formatMoney(savedCents)} gespart</span>
        <Button variant="ghost" className="-my-1 px-3!" disabled={saving} onClick={onUndo}>
          <Undo2 className="size-3.5" aria-hidden /> Rückgängig
        </Button>
      </div>
      <ul className="max-h-28 overflow-y-auto">
        {changes.map(({ from, to }) => (
          <li key={from.item.name} className="text-soft flex items-center gap-2">
            <ItemImage src={to.item.imageUrl} className="size-7 bg-transparent!" />
            <span className="min-w-0 flex-1 truncate">{skinParts(from.item.name).title}</span>
            <span className="font-mono text-xs">
              {skinParts(from.item.name).wear} → <span className="text-ink">{skinParts(to.item.name).wear}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const listOf = new Intl.ListFormat('de-DE', { type: 'conjunction' })

export function SellingNotice({ selling, stopping, onStop }: { selling: WatchEntry[]; stopping: boolean; onStop: () => void }) {
  const titles = selling.map(({ item }) => skinParts(item.name).title)
  return (
    <AnimatePresence initial={false}>
      {selling.length > 0 && (
        <motion.div
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.94 }}
          title={listOf.format(titles)}
          className="border-warn/25 bg-warn/5 flex min-w-0 items-center gap-2 rounded-full border py-[3px] pr-[3px] pl-3"
        >
          <Tag className="text-warn size-3.5 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1 truncate">{selling.length === 1 ? titles[0] : skinCount(selling.length)} noch im Verkauf</p>
          <Button className="h-7! px-3! touch:h-11!" busy={stopping} onClick={onStop}>
            Nicht verkaufen
          </Button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
