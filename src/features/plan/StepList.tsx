import { ExternalLink, Gavel } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import type { Ref } from 'react'
import type { MarketCashFlow } from '@/bindings/MarketCashFlow'
import type { Plan } from '@/bindings/Plan'
import type { PlanStep } from '@/bindings/PlanStep'
import type { SkinInsight } from '@/bindings/SkinInsight'
import { Button } from '@/components/ui/Button'
import { Card, MarketMark } from '@/components/ui/Display'
import { AnimatedMoney, ListRow, Rise } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { OwnImage } from '@/features/inventory/OwnImage'
import { errorMessage } from '@/lib/api'
import { formatMoney } from '@/lib/format'
import { isSerious, WARNING_TEXT } from '@/lib/labels'
import { lockText } from '@/features/inventory/model'
import { useCommand, useStoredInventory } from '@/lib/queries'
import { groupByMarket } from './model'
import { type Money, planMoney } from './money'
import { bidText } from './tips'

function instruction({ side, quantity, offer }: PlanStep, { cents, creditCents }: Money): string {
  const together = quantity > 1 ? 'zusammen ' : ''
  const price = `${quantity > 1 ? 'je ' : ''}${formatMoney(offer.priceCents)}`
  if (side === 'sell') {
    const amounts = [
      ...(cents > 0 || !creditCents ? [formatMoney(cents)] : []),
      ...(creditCents > 0 ? [`${formatMoney(creditCents)} Guthaben`] : []),
    ]
    return `${offer.instant ? `Sofort für ${price} verkaufen` : `Für ${price} einstellen`}, du bekommst ${together}${amounts.join(' und ')}`
  }
  if (cents !== offer.priceCents * quantity) return `Für ${price} kaufen, mit Gebühren ${together}${formatMoney(cents)}`
  return `Für ${price} kaufen${together && `, ${together}${formatMoney(cents)}`}`
}

function Transfer({ flow, creditCents }: { flow: MarketCashFlow | undefined; creditCents: number }) {
  if (!flow) return null
  const amounts = [
    { label: 'Einzahlen', cents: flow.depositCents },
    { label: 'Auszahlen', cents: flow.payoutCents },
    { label: 'Bleibt als Guthaben', cents: creditCents },
  ].filter(({ cents }) => cents > 0)
  if (!amounts.length) return <span className="text-soft">Keine Ein- oder Auszahlung nötig</span>
  return amounts.map(({ label, cents }) => (
    <span key={label} className="text-soft">
      {label}{' '}
      <span className="money text-ink font-medium">
        <AnimatedMoney cents={cents} />
      </span>
    </span>
  ))
}

export function StepList({ plan, insights, headingRef }: { plan: Plan; insights: SkinInsight[]; headingRef: Ref<HTMLHeadingElement> }) {
  const toast = useToast()
  const open = useCommand('open_url')
  const money = planMoney(plan)
  const inventory = useStoredInventory()
  return (
    <Card>
      <h2 ref={headingRef} tabIndex={-1} className="scroll-mt-4 px-4 py-3 font-semibold outline-none">
        So gehst du vor
      </h2>
      {groupByMarket(plan).map((group) => (
        <Rise key={group.marketId} role="region" aria-label={group.marketName} className="border-line border-t px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h3 className="flex flex-1 items-center gap-2 font-medium">
              <MarketMark id={group.marketId} name={group.marketName} className="size-6" />
              {group.marketName}
            </h3>
            <Transfer flow={group.flow} creditCents={money.site(group.marketId)?.creditCents ?? 0} />
          </div>
          <ol start={group.firstNumber} className="mt-2">
            <AnimatePresence initial={false}>
              {group.steps.map((step, index) => {
                const number = group.firstNumber + index
                const severalAtOnce = step.quantity > 1 && (step.side === 'buy' || step.offer.instant)
                const lock = step.side === 'sell' ? lockText(inventory.data?.items, step.item.name) : null
                const insight = step.side === 'buy' ? insights.find(({ item }) => item.name === step.item.name) : undefined
                const bid = insight && bidText(insight)
                const notes = step.offer.warnings.map((warning) => WARNING_TEXT[warning])
                if (severalAtOnce)
                  notes.push(step.side === 'buy' ? 'Weitere Stücke können mehr kosten' : 'Weitere Stücke können weniger bringen')
                return (
                  <ListRow key={`${step.entryId}-${step.offer.instant}-${step.offer.priceCents}`}>
                    <div className="flex items-center gap-3 py-1.5 max-md:flex-wrap max-md:items-start max-md:gap-y-2 max-md:py-2">
                      <span className="border-line bg-raised money flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium">
                        {number}
                      </span>
                      <OwnImage name={step.side === 'sell' ? step.item.name : null} src={step.item.imageUrl} glow={step.item.rarityColor} className="h-10 w-13" />
                      <div className="min-w-0 flex-1 max-md:basis-1/2">
                        <p className="truncate font-medium max-md:whitespace-normal" title={step.item.name}>
                          {step.quantity > 1 && <span className="money">{step.quantity} × </span>}
                          {step.item.name}
                        </p>
                        <p className="money text-soft text-xs">
                          {lock && <span className="text-warn">{lock} · </span>}
                          {instruction(step, money.step(step))}
                          {notes.length > 0 && (
                            <span className={step.offer.warnings.some(isSerious) ? 'text-warn' : 'text-dim'}>
                              {' · '}
                              {notes.join(' · ')}
                            </span>
                          )}
                        </p>
                        {bid && (
                          <p className="text-dim money flex items-center gap-1.5 text-xs">
                            <Gavel className="size-3 shrink-0" aria-hidden /> Ohne Eile: {bid}
                          </p>
                        )}
                      </div>
                      <Button
                        variant={number === 1 && !lock ? 'primary' : 'secondary'}
                        aria-label={`Öffnen, ${step.item.name} bei ${group.marketName}`}
                        className="max-md:ml-8 max-md:flex-1"
                        onClick={() =>
                          open.mutate(
                            { url: step.offer.url },
                            {
                              onError: (error) => toast({ tone: 'error', text: `Seite ließ sich nicht öffnen: ${errorMessage(error)}` }),
                            },
                          )
                        }
                      >
                        Öffnen <ExternalLink className="size-3.5" aria-hidden />
                      </Button>
                    </div>
                  </ListRow>
                )
              })}
            </AnimatePresence>
          </ol>
        </Rise>
      ))}
    </Card>
  )
}
