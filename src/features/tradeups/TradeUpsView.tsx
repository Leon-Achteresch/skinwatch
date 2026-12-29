import { Bot, CircleAlert, Hammer, Plus } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import type { ViewProps } from '@/App'
import type { ContractPick } from '@/bindings/ContractPick'
import type { TradeUp } from '@/bindings/TradeUp'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Card, Skeleton } from '@/components/ui/Display'
import { Dots } from '@/components/ui/Effects'
import { ErrorText, Rise } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { PriceBar } from '@/components/ui/PriceBar'
import { ContractDialog } from '@/features/contract/ContractDialog'
import { picksOf, titleOf } from '@/features/contract/model'
import { Heading } from '@/features/home/Heading'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatCount } from '@/lib/format'
import { useTradeUpIdeas } from '@/lib/insights'
import { usePriceSource } from '@/lib/prices'
import { useCommand, useTradeUps } from '@/lib/queries'
import { isWorthIt } from './model'
import { TradeUpCard } from './TradeUpCard'

const BUDGETS = [
  { value: '', label: 'Alle' },
  { value: '1000', label: 'bis 10 €' },
  { value: '5000', label: 'bis 50 €' },
  { value: '20000', label: 'bis 200 €' },
]
const GRID = 'grid gap-3 md:grid-cols-2 min-[75rem]:grid-cols-3'

interface Opened {
  start?: ContractPick[]
  saved?: TradeUp
}

export function TradeUpsView({ goTo }: ViewProps) {
  const saved = useTradeUps()
  const [opened, setOpened] = useState<Opened>({})
  const [calculating, setCalculating] = useState(false)
  const open = (next: Opened) => {
    setOpened(next)
    setCalculating(true)
  }
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-7 p-5 max-md:gap-6 max-md:p-4">
      <Rise className="relative z-20 -mb-2 flex flex-wrap items-center gap-2">
        <PriceBar>
          <p>Gesucht wird unter Trade-Ups aus zehn gleichen Skins mit mittlerem Float, die oft verkauft werden.</p>
          <p>Fehlt ein Steam-Preis oder ist er unglaubwürdig, zählt der beste andere Marktplatz.</p>
          <p>Alles ist ein Durchschnitt, kein Versprechen.</p>
        </PriceBar>
        <span className="flex flex-1 justify-end gap-2 max-md:basis-full">
          <Button className="max-md:flex-1" onClick={() => goTo('settings', 'ai')}>
            <Bot className="size-3.5" aria-hidden /> KI bauen lassen
          </Button>
          <Button variant="primary" className="max-md:flex-1" onClick={() => open({})}>
            <Plus className="size-3.5" aria-hidden /> Neuer Trade-Up
          </Button>
        </span>
      </Rise>
      {saved.data?.length === 0 && <Workshop />}
      {saved.isError ? (
        <ErrorText className="text-warn flex items-center gap-2">
          <CircleAlert className="size-4 shrink-0" aria-hidden /> {errorMessage(saved.error)}
          <Button onClick={() => void saved.refetch()}>Nochmal versuchen</Button>
        </ErrorText>
      ) : (
        <Saved tradeUps={saved.data} updating={saved.isPlaceholderData} onOpen={(tradeUp) => open({ saved: tradeUp })} />
      )}
      <Ideas onOpen={(start) => open({ start })} />
      <ContractDialog open={calculating} {...opened} onClose={() => setCalculating(false)} />
    </div>
  )
}

const Workshop = () => (
  <Rise index={1}>
    <Card className="relative isolate flex items-center gap-5 overflow-hidden px-6 py-5 max-md:gap-4 max-md:p-4">
      <Dots className="text-accent -z-10 opacity-30 [mask-image:radial-gradient(60%_140%_at_100%_0%,#000,transparent)]" />
      <motion.span
        aria-hidden
        initial={{ rotate: 30 }}
        animate={{ rotate: -6 }}
        transition={{ type: 'spring', visualDuration: 0.45, bounce: 0.6 }}
        className="bg-accent text-on-accent flex size-12 shrink-0 items-center justify-center rounded-2xl"
      >
        <Hammer className="size-6" />
      </motion.span>
      <div className="min-w-0 flex-1">
        <h2 className="text-lg leading-6 font-semibold tracking-tight">Zehn Skins rein, ein besserer raus</h2>
        <p className="text-soft mt-0.5">Rechne vorher durch, ob sich der Tausch lohnt.</p>
      </div>
    </Card>
  </Rise>
)

function Saved({ tradeUps, updating, onOpen }: { tradeUps: TradeUp[] | undefined; updating: boolean; onOpen: (tradeUp: TradeUp) => void }) {
  const prices = usePriceSource()
  const remove = useCommand('remove_trade_up')
  const save = useCommand('save_trade_up')
  const toast = useToast()
  const failed = (error: unknown) => toast({ tone: 'error', text: errorMessage(error) })
  if (tradeUps?.length === 0) return null
  const drop = ({ contract: _, createdAt: __, ...draft }: TradeUp) =>
    remove.mutate(
      { id: draft.id },
      {
        onSuccess: () =>
          toast({
            tone: 'info',
            text: `„${draft.name}“ gelöscht`,
            action: { label: 'Rückgängig', run: () => save.mutate({ prices, tradeUp: { ...draft, id: null } }, { onError: failed }) },
          }),
        onError: failed,
      },
    )
  const good = tradeUps?.filter(({ contract }) => isWorthIt(contract)).length ?? 0
  return (
    <section aria-labelledby="saved-title">
      <Heading id="saved-title" title="Deine Trade-Ups">
        {tradeUps && <span className="text-dim money text-xs">{`${formatCount(good)} von ${formatCount(tradeUps.length)} lohnen sich gerade`}</span>}
      </Heading>
      <Cards label="Gespeicherte Trade-Ups werden geladen" loading={!tradeUps} updating={updating}>
        {tradeUps?.map((tradeUp, index) => (
          <TradeUpCard key={tradeUp.id} {...tradeUp} index={index} onOpen={() => onOpen(tradeUp)} onRemove={() => drop(tradeUp)} />
        ))}
      </Cards>
    </section>
  )
}

function Ideas({ onOpen }: { onOpen: (start: ContractPick[]) => void }) {
  const [budget, setBudget] = useState('')
  const ideas = useTradeUpIdeas(budget ? Number(budget) : null)
  return (
    <section aria-labelledby="ideas-title">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-0.5">
        <h2 id="ideas-title" className="text-sm font-semibold">
          Lohnt sich gerade
        </h2>
        <Segmented label="Höchster Einsatz" value={budget} onChange={setBudget} options={BUDGETS} />
      </div>
      {ideas.isError ? (
        <ErrorText className="text-warn">{errorMessage(ideas.error)}</ErrorText>
      ) : ideas.data?.length === 0 ? (
        <Card className="text-soft px-5 py-6 text-center">
          {budget ? 'In diesem Rahmen lohnt sich gerade keiner. Probier einen höheren Einsatz.' : 'Gerade macht kein Trade-Up im Schnitt Gewinn. Skinwatch sucht mit neuen Preisen weiter.'}
        </Card>
      ) : (
        <Cards label="Trade-Ups werden gesucht" loading={!ideas.data} updating={ideas.isPlaceholderData}>
          {ideas.data?.map((contract, index) => (
            <TradeUpCard
              key={contract.inputs[0]!.item.name}
              name={titleOf(contract.inputs.map(({ item }) => item))}
              contract={contract}
              index={index}
              onOpen={() => onOpen(picksOf(contract))}
            />
          ))}
        </Cards>
      )}
    </section>
  )
}

const Cards = ({ label, loading, updating, children }: { label: string; loading: boolean; updating: boolean; children: ReactNode }) =>
  loading ? (
    <div role="status" aria-label={label} className={GRID}>
      {[1, 2, 3].map((place) => (
        <Skeleton key={place} className="h-60 rounded-2xl!" />
      ))}
    </div>
  ) : (
    <ul aria-busy={updating} className={cx(GRID, 'transition-opacity', updating && 'opacity-50')}>
      {children}
    </ul>
  )
