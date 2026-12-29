import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ViewProps } from '@/App'
import { Segmented } from '@/components/ui/Controls'
import { Card, ItemImage, ItemName } from '@/components/ui/Display'
import { OrderedRow, Rise } from '@/components/ui/Motion'
import { ROW_BUTTON } from '@/features/alerts/logic'
import { tradedNames } from '@/features/inventory/model'
import { cx } from '@/lib/cx'
import { formatMoney, formatSignedMoney, formatTrend } from '@/lib/format'
import { useInsights } from '@/lib/insights'
import { useStoredInventory } from '@/lib/queries'
import { Heading } from './Heading'
import { type Order, ordered, type Position, positionsOf } from './model'

const SHOWN = 6
const NOTHING = { value: 'Noch keine Preise', up: 'Gerade steigt nichts', down: 'Gerade fällt nichts' }
const ORDERS: { value: Order; label: string }[] = [
  { value: 'value', label: 'Größte' },
  { value: 'up', label: 'Steigt' },
  { value: 'down', label: 'Fällt' },
]
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_5.5rem_6.5rem_7rem] items-center gap-x-4 px-4 max-md:grid-cols-[minmax(0,1fr)_auto]'

export function Positions({ openItem, goTo }: Pick<ViewProps, 'openItem' | 'goTo'>) {
  const items = useStoredInventory().data?.items
  const names = useMemo(() => tradedNames(items ?? []), [items])
  const insights = useInsights(names).data
  const [order, setOrder] = useState<Order>('value')
  const positions = useMemo(() => positionsOf(items ?? [], insights ?? []), [items, insights])
  const shown = useMemo(() => ordered(positions, order).slice(0, SHOWN), [positions, order])
  if (!positions.length) return null
  return (
    <Rise index={4} role="region" aria-labelledby="positions-title" className="max-desk:order-3 min-w-0">
      <Heading id="positions-title" title="Deine Positionen" action="Alle" onAction={() => goTo('inventory')}>
        <Segmented label="Sortierung" value={order} onChange={setOrder} options={ORDERS} />
      </Heading>
      <Card>
        <div aria-hidden className={cx(COLUMNS, 'label-mono border-line border-b py-2 max-md:hidden')}>
          <span>Skin</span>
          <span className="text-right">30 Tage</span>
          <span className="text-right">Gewinn</span>
          <span className="text-right">Wert</span>
        </div>
        {shown.length ? (
          <ul className="divide-line divide-y">
            {shown.map((position, index) => (
              <Row key={position.item.name} position={position} index={index} onOpen={() => openItem(position.item.name)} />
            ))}
          </ul>
        ) : (
          <p className="text-soft px-4 py-6 text-center">{NOTHING[order]}</p>
        )}
      </Card>
    </Rise>
  )
}

function Row({ position: { item, decor, pieces, valueCents, gainCents, trendBps, changeCents }, index, onOpen }: { position: Position; index: number; onOpen: () => void }) {
  return (
    <OrderedRow index={index} className="hover:bg-raised/60 last:rounded-b-2xl">
      <div className={cx(COLUMNS, 'relative min-h-14 py-2')}>
        <div className="flex min-w-0 items-center gap-3">
          <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={decor} className="h-10 w-13 shrink-0" />
          <button type="button" onClick={onOpen} className={ROW_BUTTON}>
            <ItemName item={item} nameTag={decor.nameTag} />
          </button>
          {pieces > 1 && <span className="text-dim money shrink-0 text-xs">× {pieces}</span>}
        </div>
        <Trend bps={trendBps} cents={changeCents} className="max-md:hidden" />
        <span className={cx('money text-right', gainCents === null ? 'text-dim' : cx('own-money', gainCents < 0 ? 'text-warn' : 'text-accent'), 'max-md:hidden')}>
          {gainCents === null ? '–' : formatSignedMoney(gainCents)}
        </span>
        <span className="money text-right">
          <span className="own-money block font-semibold">{valueCents === null ? '–' : formatMoney(valueCents)}</span>
          <Trend bps={trendBps} cents={changeCents} className="md:hidden" />
        </span>
      </div>
    </OrderedRow>
  )
}

function Trend({ bps, cents, className }: { bps: number | null; cents: number | null; className: string }) {
  if (bps === null) return <span className={cx('text-dim text-right', className)}>–</span>
  const Icon = bps > 0 ? ArrowUpRight : bps < 0 ? ArrowDownRight : Minus
  return (
    <span
      title={cents === null ? undefined : formatSignedMoney(cents)}
      className={cx('money flex items-center justify-end gap-0.5 text-xs font-medium', bps > 0 ? 'text-accent' : bps < 0 ? 'text-warn' : 'text-soft', className)}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {formatTrend(bps)}
    </span>
  )
}
