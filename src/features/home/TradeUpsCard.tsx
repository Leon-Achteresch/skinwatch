import type { ViewProps } from '@/App'
import type { Contract } from '@/bindings/Contract'
import { Card, ItemImage, Skeleton } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { titleOf } from '@/features/contract/model'
import { bestOutcome, isWorthIt } from '@/features/tradeups/model'
import { ROW_BUTTON } from '@/features/alerts/logic'
import { cx } from '@/lib/cx'
import { formatMoney, formatShare, formatSignedMoney } from '@/lib/format'
import { useTradeUpIdeas } from '@/lib/insights'
import { useTradeUps } from '@/lib/queries'
import { Heading } from './Heading'

const SHOWN = 3

export function TradeUpsCard({ goTo }: Pick<ViewProps, 'goTo'>) {
  const saved = useTradeUps().data
  const { data: ideas, isPending } = useTradeUpIdeas(null)
  const rows = [
    ...(saved ?? []).flatMap(({ id, name, contract }) => (contract && isWorthIt(contract) ? [{ key: String(id), name, contract, own: true }] : [])),
    ...(ideas ?? []).map((contract) => ({ key: contract.inputs[0]!.item.name, name: titleOf(contract.inputs.map(({ item }) => item)), contract, own: false })),
  ].slice(0, SHOWN)
  if (!isPending && !rows.length) return null
  return (
    <Rise index={4} role="region" aria-labelledby="trade-ups-title" className="max-desk:order-4">
      <Heading id="trade-ups-title" title="Trade-Ups mit Gewinn" action="Alle" onAction={() => goTo('tradeups')} />
      {rows.length ? (
        <Card>
          <ul className="divide-line divide-y">
            {rows.map(({ key, name, contract, own }) => (
              <Row key={key} name={name} contract={contract} own={own} onOpen={() => goTo('tradeups')} />
            ))}
          </ul>
        </Card>
      ) : (
        <Skeleton className="h-40 rounded-2xl!" />
      )}
    </Rise>
  )
}

function Row({ name, contract, own, onOpen }: { name: string; contract: Contract; own: boolean; onOpen: () => void }) {
  const best = bestOutcome(contract)?.item
  return (
    <li className="hover:bg-raised/60 relative flex min-h-15 items-center gap-3 px-3.5 py-2 first:rounded-t-2xl last:rounded-b-2xl">
      <ItemImage src={best?.imageUrl ?? null} glow={best?.rarityColor} className="h-10 w-13 shrink-0" />
      <div className="min-w-0 flex-1">
        <button type="button" onClick={onOpen} className={cx(ROW_BUTTON, 'w-full')}>
          <span className="truncate font-medium">{name}</span>
        </button>
        <p className="text-dim money truncate text-[11px] leading-4">
          {own ? 'Gespeichert · ' : ''}Einsatz {formatMoney(contract.costCents!)}
        </p>
      </div>
      <p className="money shrink-0 text-right">
        <span className="text-accent block leading-5 font-semibold">{formatSignedMoney(contract.expectedCents!)}</span>
        <span className="text-dim block text-[11px] leading-4">{formatShare(contract.winChance ?? 0)} Chance</span>
      </p>
    </li>
  )
}
