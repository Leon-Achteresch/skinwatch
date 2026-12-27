import { ArrowDown, LoaderCircle, TriangleAlert } from 'lucide-react'
import type { Plan } from '@/bindings/Plan'
import { Button } from '@/components/ui/Button'
import { Badge, Card, Skeleton } from '@/components/ui/Display'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { netResult, planWarnings } from './model'
import { planMoney } from './money'

export function NetAmount({ netCents, className }: { netCents: number; className: string }) {
  const { label, cents } = netResult(netCents)
  const [amount, unit] = formatMoney(cents).split(/\s/)
  return (
    <div aria-live="polite" aria-atomic className="min-w-0">
      <p className="text-soft font-medium">{label}</p>
      <p className={cx('money font-semibold tracking-tight whitespace-nowrap', className)}>
        {amount} <span className="text-dim font-medium">{unit}</span>
      </p>
    </div>
  )
}

function Bar({ label, cents, max, accent }: { label: string; cents: number; max: number; accent?: boolean }) {
  return (
    <div>
      <div className="flex justify-between gap-4">
        <span className="text-soft">{label}</span>
        <span className="money font-medium">{formatMoney(cents)}</span>
      </div>
      <div className="bg-active mt-1 h-1.5 overflow-hidden rounded-[3px]">
        <div
          className={cx('h-full rounded-[3px] transition-[width] duration-300', accent ? 'bg-accent' : 'bg-neutral-400')}
          style={{ width: `${max > 0 ? (Math.max(0, cents) / max) * 100 : 0}%` }}
        />
      </div>
    </div>
  )
}

function Fact({ label, cents, accent }: { label: string; cents: number; accent?: boolean }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-dim text-[11px] leading-4">{label}</dt>
      <dd className={cx('money text-[15px] font-medium', accent && 'text-accent')}>{formatMoney(cents)}</dd>
    </div>
  )
}

export function ResultSkeleton() {
  return (
    <Card className="p-5 max-md:p-4">
      <div role="status" aria-label="Plan wird berechnet" className="flex h-[78px] items-center gap-10 max-md:h-[168px] max-md:flex-col max-md:items-stretch max-md:gap-4">
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-11 w-64" />
        </div>
        <div className="flex-1 space-y-4">
          <Skeleton className="h-6" />
          <Skeleton className="h-6" />
        </div>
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
  const max = Math.max(earnedCents, spentCents)
  const warnings = planWarnings(plan)
  const hasSteps = plan.steps.length > 0
  const saved = plan.savedVsSingleMarketCents
  return (
    <Card className="p-5 max-md:p-4">
      <div className="flex min-h-[78px] flex-wrap items-center gap-x-10 gap-y-4">
        <div className="relative min-w-[240px] flex-1">
          <span
            aria-hidden={!busy}
            className={cx('text-dim absolute top-0 right-0 flex items-center gap-1.5 text-xs transition-opacity', busy ? 'delay-200' : 'opacity-0')}
          >
            <LoaderCircle className={cx('size-3.5', busy && 'animate-spin')} aria-hidden /> Rechnet neu
          </span>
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
          <div className="min-w-[min(280px,100%)] flex-1 space-y-2.5">
            <Bar label="Erlös nach Gebühren" cents={earnedCents} max={max} accent />
            <Bar label="Kosten der Käufe" cents={spentCents} max={max} />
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
      {(warnings.length > 0 || failed || (hasSteps && !plan.provenOptimal)) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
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
      )}
    </Card>
  )
}
