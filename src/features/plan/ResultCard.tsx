import { ArrowDown, TriangleAlert } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { Plan } from '@/bindings/Plan'
import { Button } from '@/components/ui/Button'
import { Badge, Card, Skeleton } from '@/components/ui/Display'
import { Dots } from '@/components/ui/Effects'
import { AnimatedMoney, Reveal, Spinner } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { Balance } from './Balance'
import { netResult, planWarnings } from './model'
import { planMoney } from './money'

const amountOnly = (cents: number) => formatMoney(cents).split(/\s/)[0]!

export function NetAmount({ netCents, className }: { netCents: number; className: string }) {
  const { label, cents } = netResult(netCents)
  return (
    <div className="min-w-0">
      <motion.p key={label} aria-hidden initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="text-soft font-medium">
        {label}
      </motion.p>
      <p aria-hidden className={cx('money font-semibold tracking-tight whitespace-nowrap', className)}>
        <AnimatedMoney cents={cents} format={amountOnly} /> <span className="text-dim font-medium">€</span>
      </p>
      <p aria-live="polite" aria-atomic className="sr-only">
        {`${label}: ${formatMoney(cents)}`}
      </p>
    </div>
  )
}

function Fact({ label, cents, accent }: { label: string; cents: number; accent?: boolean }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-dim text-[11px] leading-4">{label}</dt>
      <dd className={cx('money text-[15px] font-medium', accent && 'text-accent')}>
        <AnimatedMoney cents={cents} />
      </dd>
    </div>
  )
}

export function ResultSkeleton() {
  return (
    <Card className="p-5 max-md:p-4">
      <div role="status" aria-label="Plan wird berechnet" className="flex h-27 items-center gap-10 max-md:h-[246px] max-md:flex-col max-md:items-stretch max-md:gap-4">
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-11 w-64" />
        </div>
        <Skeleton className="h-full flex-[1.8] rounded-2xl!" />
      </div>
      <div className="border-line mt-4 border-t pt-4">
        <Skeleton className="h-9 w-72" />
      </div>
    </Card>
  )
}

export function ResultCard({ plan, busy, failed, onRetry, onShowSteps }: {
  plan: Plan
  busy: boolean
  failed: boolean
  onRetry: () => void
  onShowSteps: () => void
}) {
  const { earnedCents, spentCents } = planMoney(plan)
  const warnings = planWarnings(plan)
  const hasSteps = plan.steps.length > 0
  const saved = plan.savedVsSingleMarketCents
  return (
    <Card className="relative isolate overflow-hidden p-5 max-md:p-4">
      <Dots
        className={cx(
          '-z-10 [mask-image:radial-gradient(60%_100%_at_72%_0%,#000,transparent)] opacity-25 max-desk:[mask-image:radial-gradient(90%_70%_at_50%_45%,#000,transparent)]',
          plan.netCents > 0 ? 'text-accent' : 'text-soft',
        )}
      />
      <div className="flex min-h-27 flex-wrap items-center gap-x-10 gap-y-4">
        <div className="relative min-w-[240px] flex-1">
          <AnimatePresence>
            {busy && (
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: { delay: 0.2 } }}
                exit={{ opacity: 0 }}
                className="text-dim absolute top-0 right-0 flex items-center gap-1.5 text-xs"
              >
                <Spinner className="size-3.5" /> Rechnet neu
              </motion.span>
            )}
          </AnimatePresence>
          {hasSteps ? (
            <NetAmount netCents={plan.netCents} className="text-[44px] leading-[52px]" />
          ) : (
            <>
              <p className="text-xl font-semibold tracking-tight">Noch kein Ergebnis</p>
              <p className="text-soft mt-1">
                {plan.unplaced.length ? 'Gerade passt kein Angebot. Ändere Ziele oder Optionen.' : 'Nimm unten einen Skin in den Plan auf.'}
              </p>
            </>
          )}
        </div>
        {hasSteps && (
          <div className="@container min-w-[min(256px,100%)] flex-[1.8]">
            <Balance plan={plan} earnedCents={earnedCents} spentCents={spentCents} />
          </div>
        )}
      </div>
      {hasSteps && (
        <div className="border-line mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 border-t pt-4">
          <dl className="flex flex-wrap gap-x-6 gap-y-3">
            <Fact label="Gebühren, schon eingerechnet" cents={plan.feesCents} />
            <Fact label="Vorab nötig" cents={plan.upfrontCents} />
            {saved !== null && saved > 0 && <Fact label="gespart gegenüber nur einer Seite" cents={saved} accent />}
          </dl>
          <Button variant="primary" className="ml-auto max-md:w-full" onClick={onShowSteps}>
            So gehst du vor <ArrowDown className="size-3.5" aria-hidden />
          </Button>
        </div>
      )}
      <Reveal show={warnings.length > 0 || failed || (hasSteps && !plan.provenOptimal)}>
        <div className="flex flex-wrap items-center gap-2 pt-3">
          {warnings.map((warning) => (
            <Badge key={warning} tone="warn">
              <TriangleAlert className="size-3" aria-hidden />
              {warning}
            </Badge>
          ))}
          {hasSteps && !plan.provenOptimal && (
            <Badge>
              {plan.gapCents > 0
                ? `Gute Lösung, höchstens ${formatMoney(plan.gapCents)} besser möglich`
                : 'Gute Lösung, nicht bewiesen die beste'}
            </Badge>
          )}
          {failed && (
            <>
              <Badge tone="bad">Neu rechnen hat nicht geklappt</Badge>
              <Button variant="ghost" className="touch:h-11! h-6! px-2!" onClick={onRetry}>
                Nochmal versuchen
              </Button>
            </>
          )}
        </div>
      </Reveal>
    </Card>
  )
}
