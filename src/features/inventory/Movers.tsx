import { ArrowRight, PackageOpen, TrendingDown, TrendingUp } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useMemo, useState } from 'react'
import type { CaseReturn } from '@/bindings/CaseReturn'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { CatalogItem } from '@/bindings/CatalogItem'
import { Rise } from '@/components/ui/Motion'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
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
  const [shown, setShown] = useState(false)
  const cases = useCases(names.some(isCase)).data?.filter(({ quantity }) => quantity > 0) ?? []
  const { up, down } = useMemo(() => movers(items, insights ?? []), [items, insights])
  const market = insights?.find(({ signal }) => signal.marketTrendBps !== null)?.signal.marketTrendBps ?? null
  if (!up.length && !down.length && !cases.length) return null
  const open = (name: string) => {
    setShown(false)
    openItem(name)
  }
  const [best, worst, box] = [up[0], down[0], cases[0]]
  return (
    <section aria-label="Bewegung in deinem Inventar">
      <Rise index={3} className="scroll-row flex items-center gap-2 px-5 pb-1 max-md:px-4">
        {best && (
          <Chip item={best.item} label="Steigt am meisten" onClick={() => openItem(best.item.name)}>
            <span className="text-accent">{formatSignedMoney(best.changeCents)}</span>
          </Chip>
        )}
        {worst && (
          <Chip item={worst.item} label="Fällt am meisten" onClick={() => openItem(worst.item.name)}>
            <span className="text-warn">{formatSignedMoney(worst.changeCents)}</span>
          </Chip>
        )}
        {box && (
          <Chip item={box.item} label="Kiste" onClick={() => openItem(box.item.name)}>
            {formatMoney(box.sellCents)}
          </Chip>
        )}
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setShown(true)}
          className="text-soft hover:text-ink group flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium touch:h-11"
        >
          Alle Bewegungen <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </button>
      </Rise>
      <Dialog open={shown} onClose={() => setShown(false)} label="Bewegungen" className="w-[460px] md:max-w-[calc(100%-2rem)]">
        <DialogHeader title="Letzte 30 Tage" onClose={() => setShown(false)}>
          <span className="text-dim money text-[11px]">{marketText(market)}</span>
        </DialogHeader>
        <ul className="space-y-3 p-2.5">
          {up.length > 0 && (
            <Panel index={0} icon={<TrendingUp className="text-accent size-4" />} title="Gestiegen" direction="up">
              {up.map((mover) => (
                <MoverRow key={mover.item.name} mover={mover} openItem={open} />
              ))}
            </Panel>
          )}
          {down.length > 0 && (
            <Panel index={1} icon={<TrendingDown className="text-warn size-4" />} title="Gefallen" direction="down">
              {down.map((mover) => (
                <MoverRow key={mover.item.name} mover={mover} openItem={open} />
              ))}
            </Panel>
          )}
          {cases.length > 0 && (
            <Panel index={2} icon={<PackageOpen className="text-soft size-4" />} title="Kisten" direction="up" note={prices === 'steam' ? 'Erlös in Steam-Guthaben' : 'Verkaufen oder öffnen?'}>
              {cases.slice(0, SHOWN_CASES).map((value) => (
                <CaseRow key={value.item.name} value={value} openItem={open} />
              ))}
            </Panel>
          )}
        </ul>
      </Dialog>
    </section>
  )
}

const Chip = ({ item, label, onClick, children }: { item: CatalogItem; label: string; onClick: () => void; children: ReactNode }) => (
  <motion.button
    type="button"
    onClick={onClick}
    title={label}
    whileHover={{ y: -2 }}
    whileTap={{ scale: 0.96 }}
    className="border-line bg-surface hover:border-idle flex h-9 shrink-0 items-center gap-2 rounded-full border pr-3.5 pl-1.5 text-xs transition-colors touch:h-11"
  >
    <span className="sr-only">{label}: </span>
    <OwnImage name={item.name} src={item.imageUrl} className="h-7 w-9 bg-transparent! [&>img]:p-0!" />
    <span className="font-medium">{splitName(item.name).title}</span>
    <span className="money font-semibold">{children}</span>
  </motion.button>
)

const marketText = (bps: number | null) => (bps === null ? null : `Alle Skins: ${formatTrend(bps)}`)

const Panel = ({ index, icon, title, direction, note, children }: {
  index: number
  icon: ReactNode
  title: string
  direction: keyof typeof BOB
  note?: string | null
  children: ReactNode
}) => (
  <motion.li initial="rest" whileHover="hover">
    <Rise index={index * 3}>
      <h3 className="flex items-center gap-2 px-2 pt-1.5 pb-1">
        <motion.span aria-hidden variants={{ rest: { y: 0 }, hover: { y: BOB[direction], transition: { duration: 0.45, repeat: 1 } } }}>
          {icon}
        </motion.span>
        <span className="font-semibold">{title}</span>
        <span className="text-dim money ml-auto text-[11px]">{note}</span>
      </h3>
      <ul>{children}</ul>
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
        className="hover:bg-raised flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left touch:min-h-12"
      >
        <OwnImage name={item.name} src={item.imageUrl} glow={item.rarityColor} className="h-10 w-13" />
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
