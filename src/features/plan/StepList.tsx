import { ExternalLink, Gavel } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type Ref, useState } from 'react'
import type { MarketCashFlow } from '@/bindings/MarketCashFlow'
import type { Plan } from '@/bindings/Plan'
import type { PlanStep } from '@/bindings/PlanStep'
import type { SkinInsight } from '@/bindings/SkinInsight'
import { Button } from '@/components/ui/Button'
import { Card, MarketMark } from '@/components/ui/Display'
import { Burst, Ring } from '@/components/ui/Effects'
import { AnimatedMoney, ListRow, Rise, Tick } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { InfoPopup } from '@/components/ui/Popup'
import { OwnImage } from '@/features/inventory/OwnImage'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { isSerious, WARNING_TEXT } from '@/lib/labels'
import { lockText } from '@/features/inventory/model'
import { useCommand, useStoredInventory } from '@/lib/queries'
import { groupByMarket } from './model'
import { type Money, planMoney } from './money'
import { bidText } from './tips'
import { stepKey, useDoneSteps } from './useDoneSteps'

const SPARKS = ['#b8f03c', '#ffffff', '#f5a524']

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

function mildNotes(plan: Plan) {
  const notes = new Map<string, Set<string>>()
  for (const { offer } of plan.steps) {
    for (const warning of offer.warnings) {
      if (isSerious(warning)) continue
      const text = WARNING_TEXT[warning]
      notes.set(text, (notes.get(text) ?? new Set()).add(offer.marketName))
    }
  }
  return [...notes].map(([text, markets]) => [text, [...markets]] as const)
}

function StepMark({ number, name, done, onToggle }: { number: number; name: string; done: boolean; onToggle: () => void }) {
  const [cheers, setCheers] = useState(0)
  return (
    <motion.button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`Erledigt, ${name}`}
      title={done ? 'Doch nicht erledigt' : 'Als erledigt abhaken'}
      onClick={() => {
        if (!done) setCheers(cheers + 1)
        onToggle()
      }}
      whileHover={{ scale: 1.12 }}
      whileTap={{ scale: 0.85 }}
      className={cx(
        'money relative flex size-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium touch:size-8 touch:after:absolute touch:after:-inset-2',
        done ? 'border-accent bg-accent text-on-accent' : 'border-line bg-raised hover:border-dim',
      )}
    >
      {done ? <Tick className="size-3.5" /> : number}
      {done && cheers > 0 && <Burst key={cheers} colors={SPARKS} reach={36} />}
    </motion.button>
  )
}

export function StepList({ plan, insights, headingRef }: { plan: Plan; insights: SkinInsight[]; headingRef: Ref<HTMLHeadingElement> }) {
  const toast = useToast()
  const open = useCommand('open_url')
  const money = planMoney(plan)
  const inventory = useStoredInventory()
  const { done, toggle } = useDoneSteps(plan.steps)
  const mild = mildNotes(plan)
  const groups = groupByMarket(plan)
  const current = groups.flatMap(({ steps, firstNumber }) => steps.map((step, index) => ({ key: stepKey(step), number: firstNumber + index }))).find(({ key }) => !done.includes(key))?.number
  return (
    <Card>
      <header className="flex items-center gap-3 px-4 py-3">
        <h2 ref={headingRef} tabIndex={-1} className="scroll-mt-4 flex-1 font-semibold outline-none">
          So gehst du vor
        </h2>
        <AnimatePresence>
          {done.length > 0 && (
            <motion.p role="status" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="text-soft money relative flex items-center gap-2 text-xs">
              {done.length === plan.steps.length ? 'Alles erledigt' : `${done.length} von ${plan.steps.length} erledigt`}
              <Ring value={done.length / plan.steps.length} className="size-5">{null}</Ring>
              {done.length === plan.steps.length && <Burst colors={SPARKS} reach={80} />}
            </motion.p>
          )}
        </AnimatePresence>
        {mild.length > 0 && (
          <InfoPopup label="Hinweis zu den Preisen">
            {mild.map(([text, markets]) => (
              <p key={text}>
                {text}: {markets.join(', ')}
              </p>
            ))}
          </InfoPopup>
        )}
      </header>
      {groups.map((group) => (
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
                const key = stepKey(step)
                const isDone = done.includes(key)
                const notes = step.offer.warnings.filter(isSerious).map((warning) => WARNING_TEXT[warning])
                if (severalAtOnce)
                  notes.push(step.side === 'buy' ? 'Weitere Stücke können mehr kosten' : 'Weitere Stücke können weniger bringen')
                return (
                  <ListRow key={`${step.entryId}-${step.offer.instant}-${step.offer.priceCents}`}>
                    <div className="flex items-center gap-3 py-1.5 max-md:flex-wrap max-md:items-start max-md:gap-y-2 max-md:py-2">
                      <StepMark number={number} name={step.item.name} done={isDone} onToggle={() => toggle(key)} />
                      <OwnImage name={step.side === 'sell' ? step.item.name : null} src={step.item.imageUrl} glow={step.item.rarityColor} className={cx('h-11 w-14 transition-opacity', isDone && 'opacity-40')} />
                      <div className={cx('min-w-0 flex-1 transition-opacity max-md:basis-1/2', isDone && 'opacity-45')}>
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
                        {bid && !isDone && (
                          <p className="text-dim money flex items-center gap-1.5 text-xs">
                            <Gavel className="size-3 shrink-0" aria-hidden /> Ohne Eile: {bid}
                          </p>
                        )}
                      </div>
                      <Button
                        variant={number === current && !lock ? 'primary' : 'secondary'}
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
