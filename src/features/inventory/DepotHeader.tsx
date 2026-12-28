import { ArrowDownRight, ArrowUpRight, ClipboardPaste, Coins, Minus, PackageCheck, RefreshCw, Zap } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useMemo, useState } from 'react'
import type { Inventory } from '@/bindings/Inventory'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Card, ItemImage } from '@/components/ui/Display'
import { AnimatedMoney, Reveal, Rise, Spin } from '@/components/ui/Motion'
import { startOfDay } from '@/features/compare/series'
import { useDayPicker } from '@/features/compare/useDayPicker'
import { cx } from '@/lib/cx'
import { formatAgo, formatCount, formatMoney, formatRoundMoney, formatShare, formatSignedMoney, formatTrend, splitName } from '@/lib/format'
import { usePlatform } from '@/lib/platform'
import { useDepot } from '@/lib/queries'
import { type Balance, balanceOf, DAY, type DepotPoint, depotPoints } from './depot'
import { DepotChart } from './DepotChart'
import { countPieces, hiddenText } from './model'
import { OwnInventoryButton } from './OwnInventoryButton'
import { PurchaseDialog } from './PurchaseDialog'

const RANGES = [
  { value: '30', label: '30 Tage' },
  { value: '90', label: '90 Tage' },
  { value: '365', label: '1 Jahr' },
] as const
type Range = (typeof RANGES)[number]['value']

const NOTEWORTHY_CENTS = 100
const shortDate = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' })
const labelOf = ({ at }: DepotPoint) => (at === startOfDay(Date.now()) ? 'Heute' : shortDate.format(at))

export function DepotHeader({ inventory, reloading, onReload, onImport, openItem }: {
  inventory: Inventory
  reloading: boolean
  onReload: () => void
  onImport: () => void
  openItem: (name: string) => void
}) {
  const { items, totalBestCents, hiddenCount, fetchedAt } = inventory
  const depot = useDepot().data
  const { desktop } = usePlatform()
  const [range, setRange] = useState<Range>('30')
  const [editing, setEditing] = useState(false)
  const balance = useMemo(() => balanceOf(items), [items])
  const points = useMemo(() => (depot ? depotPoints(depot, totalBestCents, Date.now()) : []), [depot, totalBestCents])
  const recordedDays = depot?.days.length ?? 0
  const ranges = RANGES.filter((_, index) => index === 0 || recordedDays > Number(RANGES[index - 1]!.value))
  const since = startOfDay(Date.now()) - Number(range) * DAY
  const shown = ranges.length > 1 ? points.filter(({ at }) => at >= since) : points
  const [first, last] = [shown[0]?.at ?? 0, shown.at(-1)?.at ?? 1]
  const picker = useDayPicker(shown.map(({ at }) => at), (day) => (day - first) / (last - first), 1)
  const picked = picker.isPicking ? shown[picker.index] : undefined
  const point = picked ?? points.at(-1)
  const unpriced = countPieces(items.filter((owned) => owned.marketable && owned.bestSellCents === null))
  const isPriced = !items.length || items.some((owned) => owned.bestSellCents !== null)
  const pieces = countPieces(items)
  const facts = [
    `${formatCount(pieces)} ${pieces === 1 ? 'Item' : 'Items'}`,
    unpriced > 0 && `${formatCount(unpriced)} ohne Preis`,
    fetchedAt !== null && `Stand ${formatAgo(fetchedAt)}`,
  ].filter(Boolean)
  const gone = depot?.gone ?? []
  const guessed = shown.some(({ estimated }) => estimated)

  return (
    <Rise className="px-5 pt-5 pb-3 max-md:px-4 max-md:pt-4" role="region" aria-label="Dein Depot">
      <Card className="overflow-hidden">
        <div className="relative flex max-desk:flex-col">
          <div className="relative z-10 flex w-[19rem] shrink-0 flex-col justify-center py-4 pl-5 max-desk:w-full max-desk:pr-5 max-desk:pb-0">
            <p className="label-mono">
              {picked ? labelOf(picked) : 'Dein Depot'}
              {picked?.estimated && ' · geschätzt'}
            </p>
            <p className="money mt-1 text-3xl leading-9 font-semibold tracking-tight">
              {!isPriced ? 'unbekannt' : picked ? formatMoney(picked.cents) : <AnimatedMoney cents={totalBestCents} />}
            </p>
            <p className="mt-2 flex h-6 items-center gap-1.5">
              <Movements point={point} isToday={!picked} started={recordedDays > 1} />
            </p>
            <p className="text-dim money mt-2 text-[11px] leading-4">Nach Gebühren · {facts.join(' · ')}</p>
            {hiddenCount > 0 && (
              <>
                <p className="text-warn money text-[11px] leading-4">
                  {hiddenText(hiddenCount)}
                  {!desktop && '. Die Mac-App kann sie holen'}
                </p>
                {desktop && <OwnInventoryButton className="mt-2 self-start" />}
              </>
            )}
          </div>
          <div className="relative min-w-0 flex-1">
            {shown.length > 1 && isPriced ? <DepotChart points={shown} picker={picker} labelOf={labelOf} /> : <div className="desk:h-36" />}
            <div className="desk:right-19 absolute top-3 right-3 flex items-center gap-2 max-desk:top-1">
              {guessed && <span className="text-dim text-[11px]">gestrichelt = geschätzt</span>}
              {ranges.length > 1 && <Segmented label="Zeitraum" value={range} onChange={setRange} options={ranges.map((option) => ({ ...option }))} />}
            </div>
          </div>
          <div className="absolute top-3.5 right-3 z-10 flex items-center gap-0.5 max-desk:top-2 max-desk:right-1.5">
            <IconButton label="Inventar selbst importieren" onClick={onImport}>
              <ClipboardPaste />
            </IconButton>
            <IconButton label="Inventar neu laden" onClick={onReload} disabled={reloading} aria-busy={reloading}>
              <Spin active={reloading}>
                <RefreshCw />
              </Spin>
            </IconButton>
          </div>
        </div>
        <Reveal show={gone.length > 0}>
          <div className="border-line bg-warn/5 flex items-center gap-2.5 border-t py-1.5 pr-3 pl-5 max-md:pl-4">
            <PackageCheck className="text-warn size-4 shrink-0" aria-hidden />
            <p className="min-w-0 flex-1">
              {gone.length === 1 ? `${splitName(gone[0]!.item.name).title} ist nicht mehr da.` : `${gone.length} Skins sind nicht mehr da.`}
              <span className="text-soft"> Verkauft?</span>
            </p>
            <Button className="px-3!" onClick={() => setEditing(true)}>
              Eintragen
            </Button>
          </div>
        </Reveal>
        {items.length > 0 && (
          <ul className="border-line divide-line grid border-t max-[359px]:divide-y min-[360px]:grid-cols-3 min-[360px]:divide-x">
            <InstantTile balance={balance} />
            <GainTile balance={balance} onEdit={() => setEditing(true)} />
            <LargestTile balance={balance} openItem={openItem} />
          </ul>
        )}
      </Card>
      <PurchaseDialog open={editing} items={items} gone={gone} settledCents={depot?.settledCents ?? null} onClose={() => setEditing(false)} />
    </Rise>
  )
}

function Movements({ point, isToday, started }: { point: DepotPoint | undefined; isToday: boolean; started: boolean }) {
  if (!point || point.movedCents === null) {
    return isToday && point && !started ? <span className="text-soft">Dein Verlauf startet heute.</span> : null
  }
  const added = point.addedCents ?? 0
  return (
    <>
      <Movement cents={point.movedCents} label={isToday ? 'heute' : 'durch Preise'} />
      {Math.abs(added) >= NOTEWORTHY_CENTS && (
        <span className="text-soft money text-[11px]">
          {formatSignedMoney(added)} {added > 0 ? 'neue Skins' : 'abgegeben'}
        </span>
      )}
    </>
  )
}

function Movement({ cents, label }: { cents: number; label: string }) {
  const Icon = cents > 0 ? ArrowUpRight : cents < 0 ? ArrowDownRight : Minus
  return (
    <span
      className={cx(
        'money inline-flex h-6 items-center gap-1 rounded-full pr-2.5 pl-1.5 text-xs font-medium',
        cents > 0 ? 'bg-accent/12 text-accent' : cents < 0 ? 'bg-warn/12 text-warn' : 'bg-raised text-soft',
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {formatSignedMoney(cents)}
      <span className="font-normal opacity-80">{label}</span>
    </span>
  )
}

const WIGGLE = { rest: { rotate: 0, scale: 1 }, hover: { rotate: [0, -14, 11, -6, 0], scale: 1.12, transition: { duration: 0.5 } } }

function Tile({ icon, label, value, tone, note, onClick, hint }: {
  icon: ReactNode
  label: string
  value: string
  tone?: string
  note: string
  onClick?: () => void
  hint?: string
}) {
  const content = (
    <>
      <motion.span aria-hidden variants={WIGGLE} className="bg-raised flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-xl max-md:hidden">
        {icon}
      </motion.span>
      <span className="min-w-0 flex-1">
        <span className="text-dim block truncate text-[11px] leading-4">{label}</span>
        <span className={cx('money block truncate text-[15px] leading-5 font-semibold max-md:text-sm', tone)}>{value}</span>
        <span className="text-dim money line-clamp-4 text-[11px] leading-4" title={note}>
          {note}
        </span>
      </span>
    </>
  )
  const layout = 'flex h-full w-full items-center gap-3 px-5 py-3 text-left max-md:items-start max-md:px-3'
  return (
    <motion.li initial="rest" whileHover="hover" className="min-w-0">
      {onClick ? (
        <motion.button type="button" title={hint} onClick={onClick} whileTap={{ scale: 0.98 }} className={cx(layout, 'hover:bg-raised/60')}>
          {content}
        </motion.button>
      ) : (
        <div className={layout}>{content}</div>
      )}
    </motion.li>
  )
}

function InstantTile({ balance: { instantCents, patientCents, withoutBuyer } }: { balance: Balance }) {
  const less = `${formatMoney(patientCents - instantCents)} weniger als mit Geduld`
  return (
    <Tile
      icon={<Zap className="size-4.5 fill-current text-amber-300" />}
      label="Sofort verkaufen"
      value={instantCents ? `≈ ${formatRoundMoney(instantCents)}` : 'unbekannt'}
      note={!instantCents ? 'Kein Sofortkäufer bekannt' : withoutBuyer ? `${less} · ${formatCount(withoutBuyer)} ohne Käufer` : less}
    />
  )
}

function GainTile({ balance, onEdit }: { balance: Balance; onEdit: () => void }) {
  const { gainCents, paidCents, withPrice, sellable } = balance
  const notes = [
    gainCents === null ? 'Was hast du bezahlt?' : paidCents > 0 && formatTrend(Math.round((gainCents / paidCents) * 10_000)),
    gainCents !== null && `${formatCount(withPrice)} von ${formatCount(sellable)} eingetragen`,
  ]
  return (
    <Tile
      icon={<Coins className="text-accent size-4.5" />}
      label="Dein Gewinn"
      value={gainCents === null ? 'Eintragen' : formatSignedMoney(gainCents)}
      tone={gainCents === null ? undefined : gainCents < 0 ? 'text-warn' : 'text-accent'}
      note={notes.filter(Boolean).join(' · ')}
      onClick={onEdit}
      hint="Kaufpreise ansehen und eintragen"
    />
  )
}

function LargestTile({ balance: { largest }, openItem }: { balance: Balance; openItem: (name: string) => void }) {
  if (!largest) return <Tile icon={<Minus className="text-dim size-4" />} label="Größter Posten" value="unbekannt" note="Preise fehlen noch" />
  const { title, subtitle } = splitName(largest.item.name)
  return (
    <Tile
      icon={<ItemImage src={largest.item.imageUrl} className="size-9 bg-transparent! [&_img]:p-0.5!" />}
      label="Größter Posten"
      value={formatShare(largest.share)}
      note={[title, subtitle].filter(Boolean).join(' · ')}
      onClick={() => openItem(largest.item.name)}
    />
  )
}
