import { PackageOpen, TrendingDown, TrendingUp } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useMemo } from 'react'
import type { CaseReturn } from '@/bindings/CaseReturn'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { Card } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { OwnImage } from './OwnImage'
import { isCase } from '@/features/cases/model'
import { cx } from '@/lib/cx'
import { formatMoney, formatSignedMoney, formatTrend, splitName } from '@/lib/format'
import { useCases, useInsights } from '@/lib/insights'
import { usePriceSource } from '@/lib/prices'
import { tradedNames } from './model'
import { type Mover, movers } from './trend'

const SHOWN_CASES = 3
const BOB = { up: [0, -4, 0], down: [0, 4, 0] }

export function Movers({ items, openItem }: { items: InventoryItem[]; openItem: (name: string) => void }) {
  const names = useMemo(() => tradedNames(items), [items])
  const insights = useInsights(names).data
  const prices = usePriceSource()
  const cases = useCases(names.some(isCase)).data?.filter(({ quantity }) => quantity > 0) ?? []
  const { up, down } = useMemo(() => movers(items, insights ?? []), [items, insights])
  const market = insights?.find(({ signal }) => signal.marketTrendBps !== null)?.signal.marketTrendBps ?? null
  if (!up.length && !down.length && !cases.length) return null
  return (
    <section aria-label="Bewegung in deinem Inventar" className="px-5 pb-1 max-md:px-0">
      <ul className="max-md:scroll-row grid gap-3 max-md:flex max-md:snap-x max-md:scroll-px-4 max-md:px-4 md:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
        {up.length > 0 && (
          <Panel index={0} icon={<TrendingUp className="text-accent size-4" />} title="Gestiegen" direction="up" note={marketText(market)}>
            {up.map((mover) => (
              <MoverRow key={mover.item.name} mover={mover} openItem={openItem} />
            ))}
          </Panel>
        )}
        {down.length > 0 && (
          <Panel index={1} icon={<TrendingDown className="text-warn size-4" />} title="Gefallen" direction="down" note={up.length ? null : marketText(market)}>
            {down.map((mover) => (
              <MoverRow key={mover.item.name} mover={mover} openItem={openItem} />
            ))}
          </Panel>
        )}
        {cases.length > 0 && (
          <Panel index={2} icon={<PackageOpen className="text-soft size-4" />} title="Kisten" direction="up" note={prices === 'steam' ? 'Erlös in Steam-Guthaben' : 'Verkaufen oder öffnen?'}>
            {cases.slice(0, SHOWN_CASES).map((value) => (
              <CaseRow key={value.item.name} value={value} openItem={openItem} />
            ))}
          </Panel>
        )}
      </ul>
    </section>
  )
}

const marketText = (bps: number | null) => (bps === null ? null : `Alle Skins: ${formatTrend(bps)}`)

const Panel = ({ index, icon, title, direction, note, children }: {
  index: number
  icon: ReactNode
  title: string
  direction: keyof typeof BOB
  note: string | null
  children: ReactNode
}) => (
  <motion.li initial="rest" whileHover="hover" className="flex max-md:w-[78%] max-md:shrink-0 max-md:snap-start">
    <Rise index={index * 2} className="flex w-full">
      <Card className="w-full p-2">
        <h2 className="flex items-center gap-2 px-2 pt-1.5 pb-1">
          <motion.span aria-hidden variants={{ rest: { y: 0 }, hover: { y: BOB[direction], transition: { duration: 0.45, repeat: 1 } } }}>
            {icon}
          </motion.span>
          <span className="font-semibold">{title}</span>
          <span className="text-dim money ml-auto text-[11px]">{note}</span>
        </h2>
        <ul>{children}</ul>
      </Card>
    </Rise>
  </motion.li>
)

function Row({ item, amount, detail, tone, onClick }: {
  item: InventoryItem['item']
  amount: string
  detail: string
  tone: string
  onClick: () => void
}) {
  const { title, subtitle, wear } = splitName(item.name)
  return (
    <li>
      <motion.button
        type="button"
        whileTap={{ scale: 0.98 }}
        onClick={onClick}
        className="hover:bg-raised flex w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left touch:min-h-11"
      >
        <OwnImage name={item.name} src={item.imageUrl} glow={item.rarityColor} className="h-8 w-10.5" />
        <span className="min-w-0 flex-1 truncate" title={item.name}>
          {title} <span className="text-dim text-[11px]">{[subtitle, wear].filter(Boolean).join(' ')}</span>
        </span>
        <span className="money text-right">
          <span className={cx('block leading-4 font-medium', tone)}>{amount}</span>
          <span className="text-dim block text-[11px] leading-4">{detail}</span>
        </span>
      </motion.button>
    </li>
  )
}

const MoverRow = ({ mover: { item, trendBps, changeCents, pieces }, openItem }: { mover: Mover; openItem: (name: string) => void }) => (
  <Row
    item={item}
    amount={formatSignedMoney(changeCents)}
    detail={`${formatTrend(trendBps)}${pieces > 1 ? ` · ${pieces} Stück` : ''}`}
    tone={changeCents > 0 ? 'text-accent' : 'text-warn'}
    onClick={() => openItem(item.name)}
  />
)

const CaseRow = ({ value: { item, sellCents, keyCents, contentsCents }, openItem }: { value: CaseReturn; openItem: (name: string) => void }) => {
  const opening = contentsCents - keyCents
  return (
    <Row
      item={item}
      amount={`${formatMoney(sellCents)} sicher`}
      detail={`öffnen im Schnitt ${formatSignedMoney(opening)}`}
      tone="text-ink"
      onClick={() => openItem(item.name)}
    />
  )
}
