import { ExternalLink } from 'lucide-react'
import type { Ref } from 'react'
import type { MarketCashFlow } from '@/bindings/MarketCashFlow'
import type { Plan } from '@/bindings/Plan'
import type { PlanStep } from '@/bindings/PlanStep'
import { Button } from '@/components/ui/Button'
import { Card, MarketMark } from '@/components/ui/Display'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { formatMoney } from '@/lib/format'
import { isSerious, WARNING_TEXT } from '@/lib/labels'
import { useCommand } from '@/lib/queries'
import { balanceLeft, groupByMarket, isBalanceOnlyStep } from './model'

function instruction(step: PlanStep): string {
  const { side, quantity, offer } = step
  const each = quantity > 1 ? 'je ' : ''
  const price = `${each}${formatMoney(offer.priceCents)}`
  const total = `${quantity > 1 ? 'zusammen ' : ''}${formatMoney(offer.totalCents * quantity)}`
  if (side === 'sell') {
    return `${offer.instant ? `Sofort für ${price} verkaufen` : `Für ${price} einstellen`}, du bekommst ${total}${isBalanceOnlyStep(step) ? ' Guthaben' : ''}`
  }
  return offer.priceCents === offer.totalCents && quantity === 1
    ? `Für ${price} kaufen`
    : `Für ${price} kaufen, mit Gebühren ${total}`
}

function Transfer({ flow, balanceOnly }: { flow: MarketCashFlow | undefined; balanceOnly: boolean }) {
  if (!flow) return null
  const amounts = [
    { label: 'Einzahlen', cents: flow.depositCents },
    balanceOnly
      ? { label: 'Bleibt als Guthaben', cents: balanceLeft(flow) }
      : { label: 'Auszahlen', cents: flow.payoutCents },
  ].filter(({ cents }) => cents > 0)
  if (!amounts.length) return <span className="text-soft">Keine Ein- oder Auszahlung nötig</span>
  return amounts.map(({ label, cents }) => (
    <span key={label} className="text-soft">
      {label} <span className="money text-ink font-medium">{formatMoney(cents)}</span>
    </span>
  ))
}

export function StepList({ plan, headingRef }: { plan: Plan; headingRef: Ref<HTMLHeadingElement> }) {
  const toast = useToast()
  const open = useCommand('open_url')
  return (
    <Card>
      <h2 ref={headingRef} tabIndex={-1} className="scroll-mt-4 px-4 py-3 font-semibold outline-none">
        So gehst du vor
      </h2>
      {groupByMarket(plan).map((group) => (
        <section key={group.marketId} aria-label={group.marketName} className="border-line border-t px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h3 className="flex flex-1 items-center gap-2 font-medium">
              <MarketMark id={group.marketId} name={group.marketName} />
              {group.marketName}
            </h3>
            <Transfer flow={group.flow} balanceOnly={group.steps.some(isBalanceOnlyStep)} />
          </div>
          <ol start={group.firstNumber} className="mt-2 space-y-1">
            {group.steps.map((step, index) => {
              const number = group.firstNumber + index
              return (
                <li key={`${step.entryId}-${step.offer.instant}-${step.offer.priceCents}`} className="flex items-center gap-3 py-1 max-md:flex-wrap max-md:items-start max-md:gap-y-2 max-md:py-2">
                  <span className="border-line bg-raised money flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium">
                    {number}
                  </span>
                  <div className="min-w-0 flex-1 max-md:basis-3/4">
                    <p className="truncate font-medium max-md:whitespace-normal" title={step.item.name}>
                      {step.quantity > 1 && <span className="money">{step.quantity} × </span>}
                      {step.item.name}
                    </p>
                    <p className="money text-soft text-xs">
                      {instruction(step)}
                      {step.offer.warnings.length > 0 && (
                        <span className={step.offer.warnings.some(isSerious) ? 'text-warn' : 'text-dim'}>
                          {' · '}
                          {step.offer.warnings.map((warning) => WARNING_TEXT[warning]).join(' · ')}
                        </span>
                      )}
                    </p>
                  </div>
                  <Button
                    variant={number === 1 ? 'primary' : 'secondary'}
                    aria-label={`Öffnen, ${step.item.name} bei ${group.marketName}`}
                    className="max-md:ml-8 max-md:flex-1"
                    onClick={() =>
                      open.mutate({ url: step.offer.url }, {
                        onError: (error) => toast({ tone: 'error', text: `Seite ließ sich nicht öffnen: ${errorMessage(error)}` }),
                      })
                    }
                  >
                    Öffnen <ExternalLink className="size-3.5" aria-hidden />
                  </Button>
                </li>
              )
            })}
          </ol>
        </section>
      ))}
    </Card>
  )
}
