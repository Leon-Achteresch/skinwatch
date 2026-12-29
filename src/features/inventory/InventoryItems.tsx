import { useVirtualizer } from '@tanstack/react-virtual'
import { Lock, TriangleAlert } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, type RefObject, useCallback, useState } from 'react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { Badge, ItemImage, ItemName, MarketMark, MarketName, SMALL_MARK } from '@/components/ui/Display'
import { Shine, useTilt } from '@/components/ui/Effects'
import { SPRING, Tick } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatCount, formatMoney, formatPayout } from '@/lib/format'
import { useMedia } from '@/lib/media'
import { useMarketIds } from '@/lib/queries'
import { formatFloat, holdDay, holdText, type Selection, stackValue } from './model'

export type Layout = 'grid' | 'table'

interface ItemProps {
  owned: InventoryItem
  amount: number
  listed: boolean
  warning: string | undefined
  marketId: string | undefined
  selecting: boolean
  delay: number | null
  onAmount: (assetId: string, amount: number) => void
  onOpen: (assetId: string) => void
}

interface InventoryItemsProps {
  page: RefObject<HTMLDivElement | null>
  items: InventoryItem[]
  layout: Layout
  selection: Selection
  listedNames: ReadonlySet<string>
  warnings: ReadonlyMap<string, string>
  onAmount: ItemProps['onAmount']
  onOpen: ItemProps['onOpen']
}

const CARD_MIN_WIDTH = 188
const CARD_MIN_WIDTH_COMPACT = 160
const ROW_HEIGHT = { grid: 250, table: 64 }
const COMPACT_ROW_HEIGHT = 92
const ENTRANCE_MS = 500
const DEALT_CARDS = 16
const DEAL_DELAY = 0.028
const TABLE_COLUMNS = 'grid-cols-[36px_minmax(0,1fr)_104px_52px_126px_200px]'
const COVER =
  'after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent'

export function InventoryItems({ page, items, layout, selection, listedNames, warnings, onAmount, onOpen }: InventoryItemsProps) {
  const [shownAt] = useState(() => performance.now())
  const marketIds = useMarketIds()
  const compact = useMedia('(max-width: 959.98px)')
  const [{ width, top }, setBox] = useState({ width: 0, top: 0 })
  const measure = useCallback((node: HTMLDivElement) => {
    const update = () => setBox({ width: node.clientWidth, top: node.offsetTop })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    if (node.offsetParent) observer.observe(node.offsetParent)
    return () => observer.disconnect()
  }, [])
  const isTable = layout === 'table'
  const columns = isTable ? 1 : Math.max(1, Math.floor(width / (compact ? CARD_MIN_WIDTH_COMPACT : CARD_MIN_WIDTH)))
  const virtualizer = useVirtualizer({
    count: width ? Math.ceil(items.length / columns) : 0,
    getScrollElement: () => page.current,
    estimateSize: () => (isTable && compact ? COMPACT_ROW_HEIGHT : ROW_HEIGHT[layout]),
    scrollMargin: top,
    overscan: isTable ? 8 : 2,
    paddingEnd: compact ? 128 : 72,
  })
  const Item = isTable ? (compact ? CompactRow : TableRow) : GridCard

  return (
    <div
      role={isTable ? 'table' : undefined}
      aria-label={isTable ? 'Inventar' : undefined}
      aria-rowcount={isTable ? items.length + 1 : undefined}
      className="px-3.5 max-md:px-2.5"
    >
      {isTable && !compact && <TableHead />}
      <div
        ref={measure}
        role={isTable ? 'rowgroup' : 'list'}
        aria-label={isTable ? undefined : 'Inventar'}
        className="relative"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().flatMap((row) =>
          items.slice(row.index * columns, (row.index + 1) * columns).map((owned, column) => {
            const position = row.index * columns + column + 1
            const enters = performance.now() - shownAt < ENTRANCE_MS
            return (
              <div
                key={owned.assetId}
                role={isTable ? 'row' : 'listitem'}
                aria-rowindex={isTable ? position + 1 : undefined}
                aria-setsize={isTable ? undefined : items.length}
                aria-posinset={isTable ? undefined : position}
                data-piece={owned.assetId}
                data-placed
                className={cx('absolute top-0 px-1.5 transition-[transform,left] duration-300 ease-out motion-reduce:transition-none', !isTable && 'pb-3')}
                style={{
                  width: `${100 / columns}%`,
                  left: `${(column * 100) / columns}%`,
                  height: row.size,
                  transform: `translateY(${row.start - top}px)`,
                }}
              >
                <Item
                  owned={owned}
                  amount={selection.get(owned.assetId) ?? 0}
                  listed={listedNames.has(owned.item.name)}
                  warning={warnings.get(owned.bestSellMarket ?? '')}
                  marketId={marketIds.get(owned.bestSellMarket ?? '')}
                  selecting={selection.size > 0}
                  delay={enters ? Math.min(position - 1, DEALT_CARDS) * DEAL_DELAY : null}
                  onAmount={onAmount}
                  onOpen={onOpen}
                />
              </div>
            )
          }),
        )}
      </div>
    </div>
  )
}

const entrance = (delay: number | null) => ({
  initial: delay === null ? (false as const) : { opacity: 0, y: 22, scale: 0.94 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { ...SPRING, visualDuration: 0.36, delay: delay ?? 0 } },
})

function GridCard({ owned, amount, listed, warning, marketId, selecting, delay, onAmount, onOpen }: ItemProps) {
  const { item, quantity } = owned
  const { style, ...pointer } = useTilt(5)
  const [entering] = useState(() => entrance(delay))
  return (
    <motion.article
      {...entering}
      {...pointer}
      style={style}
      whileTap={{ scale: 0.98 }}
      className={cx(
        'group group/shine bg-surface relative flex h-full flex-col overflow-hidden rounded-2xl border transition-[border-color,translate] duration-200 hover:-translate-y-1 motion-reduce:transition-none',
        amount ? 'border-accent' : 'border-line hover:border-idle',
      )}
    >
      <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={owned} size="large" className="h-36 w-full rounded-none! [&>img]:p-2.5" />
      <Shine className="h-36" />
      <div className="absolute top-2 right-2 flex items-center gap-1">
        {warning && <OnImage title={warning}><TriangleAlert className="text-warn" aria-hidden /><span className="sr-only">{warning}</span></OnImage>}
        <Hold owned={owned} />
        {listed && <OnImage title="Im Verkauf"><Tick className="text-accent" /><span className="sr-only">Im Verkauf</span></OnImage>}
      </div>
      <SelectBox owned={owned} amount={amount} selecting={selecting} onAmount={onAmount} className="absolute top-0 left-0" />
      {quantity > 1 && (
        <div className="absolute top-36 right-2 z-10 -translate-y-[calc(100%+8px)]">
          <Amount owned={owned} amount={amount} onAmount={onAmount} />
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col justify-between p-3">
        <OpenButton owned={owned} onOpen={onOpen} className="after:rounded-2xl">
          <ItemName item={item} />
        </OpenButton>
        <div className="money flex h-6 flex-wrap items-center gap-x-1.5 overflow-hidden">
          <Proceeds owned={owned} className="min-w-0 truncate text-[16px] leading-6 font-semibold" />
          {owned.bestSellMarket && (
            <span title={`Am meisten auf ${owned.bestSellMarket}`} className="flex">
              <MarketMark id={marketId ?? ''} name={owned.bestSellMarket} className={SMALL_MARK} />
              <span className="sr-only">auf {owned.bestSellMarket}</span>
            </span>
          )}
          {owned.floatValue !== null && (
            <span className="text-dim ml-auto font-mono text-[11px]">
              <span className="sr-only">Float </span>
              {formatFloat(owned.floatValue)}
            </span>
          )}
        </div>
      </div>
    </motion.article>
  )
}

const OpenButton = ({ owned: { assetId, item }, onOpen, className, children }: { owned: InventoryItem; onOpen: ItemProps['onOpen']; className?: string; children: ReactNode }) => (
  <button type="button" aria-label={`${item.name} ansehen`} aria-haspopup="dialog" onClick={() => onOpen(assetId)} className={cx('min-w-0 text-left', COVER, className)}>
    {children}
  </button>
)

function Hold({ owned }: { owned: InventoryItem }) {
  const hold = holdText(owned)
  if (!hold) return null
  const day = holdDay(owned)
  return (
    <OnImage title={hold}>
      <Lock className="text-warn" aria-hidden />
      <span className="sr-only">{hold}</span>
      {day && <span aria-hidden className="money pr-0.5">{day}</span>}
    </OnImage>
  )
}

function TableHead() {
  return (
    <div className="bg-canvas sticky top-14 z-10 px-1.5">
      <div role="row" aria-rowindex={1} className={cx('label-mono border-line grid h-8 items-center gap-3 border-b', TABLE_COLUMNS)}>
        <span role="columnheader" className="sr-only">
          Auswahl
        </span>
        <span role="columnheader" className="col-start-2">Item</span>
        <span role="columnheader">Anzahl</span>
        <span role="columnheader" className="text-right">Float</span>
        <span role="columnheader">Status</span>
        <span role="columnheader" className="text-right">Erlös</span>
      </div>
    </div>
  )
}

function TableRow({ owned, amount, listed, warning, marketId, delay, onAmount, onOpen }: ItemProps) {
  const { item, quantity } = owned
  const hold = holdText(owned)
  const [entering] = useState(() => entrance(delay))
  return (
    <motion.div
      {...entering}
      role="presentation"
      className={cx(
        'border-line relative grid h-full items-center gap-3 border-b',
        TABLE_COLUMNS,
        amount ? 'bg-accent/5' : 'hover:bg-surface',
      )}
    >
      <span role="cell">
        <SelectBox owned={owned} amount={amount} onAmount={onAmount} />
      </span>
      <span role="cell" className="flex min-w-0 items-center gap-3">
        <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={owned} className="h-12 w-16" />
        <OpenButton owned={owned} onOpen={onOpen} className="flex-1 after:rounded-lg">
          <ItemName item={item} nameTag={owned.nameTag} />
        </OpenButton>
      </span>
      <span role="cell" className="money text-dim flex flex-col items-start">
        {quantity > 1 ? <Amount owned={owned} amount={amount} onAmount={onAmount} /> : quantity}
      </span>
      <span role="cell" className="text-soft money text-right font-mono text-[11px]">
        {owned.floatValue === null ? '–' : formatFloat(owned.floatValue)}
      </span>
      <span role="cell" className="flex min-w-0 flex-col items-start gap-0.5">
        {hold && <Badge tone="warn">{hold}</Badge>}
        {warning && <Warning text={warning} />}
        {listed && !(hold && warning) && <ListedBadge />}
      </span>
      <span role="cell" className="money flex min-w-0 flex-col items-end">
        <span className="flex max-w-full items-center gap-2 whitespace-nowrap">
          {owned.bestSellMarket && <MarketName id={marketId} name={owned.bestSellMarket} className="text-dim text-[11px]" />}
          <Proceeds owned={owned} className="font-semibold" />
        </span>
        <span className="text-soft max-w-full truncate text-[11px] leading-4">
          <HighEnd owned={owned} />
        </span>
      </span>
    </motion.div>
  )
}

function CompactRow({ owned, amount, listed, warning, marketId, delay, onAmount, onOpen }: ItemProps) {
  const { item, quantity } = owned
  const hold = holdText(owned)
  const [entering] = useState(() => entrance(delay))
  return (
    <motion.div
      {...entering}
      role="presentation"
      className={cx(
        'border-line relative grid h-full grid-cols-[36px_72px_minmax(0,1fr)_auto] content-center items-center gap-x-2 gap-y-1 border-b',
        amount > 0 && 'bg-accent/5',
      )}
    >
      <span role="cell" className="row-span-2 self-start">
        <SelectBox owned={owned} amount={amount} onAmount={onAmount} />
      </span>
      <span role="cell" className="contents">
        <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={owned} className="row-span-2 h-13.5 w-18 self-start" />
        <OpenButton owned={owned} onOpen={onOpen} className="after:rounded-lg">
          <ItemName item={item} nameTag={owned.nameTag} />
        </OpenButton>
      </span>
      <span role="cell" className="money flex min-w-0 flex-col items-end">
        <Proceeds owned={owned} className="text-[15px] font-semibold" />
        {owned.bestSellMarket && (
          <MarketName id={marketId} name={owned.bestSellMarket} className="text-dim text-[11px] leading-4" />
        )}
      </span>
      <span role="cell" className="scroll-row col-span-2 flex min-h-5 items-center gap-1.5">
        {quantity > 1 && <Amount owned={owned} amount={amount} onAmount={onAmount} />}
        {hold && <Badge tone="warn">{hold}</Badge>}
        {listed && <ListedBadge />}
        {warning && <span className="text-warn text-[11px] whitespace-nowrap">{warning}</span>}
        {owned.floatValue !== null && (
          <span className="text-dim font-mono text-[11px] whitespace-nowrap">Float {formatFloat(owned.floatValue)}</span>
        )}
      </span>
    </motion.div>
  )
}

const OnImage = ({ title, children }: { title?: string; children: ReactNode }) => (
  <motion.span
    title={title}
    initial={{ scale: 0.5, opacity: 0 }}
    animate={{ scale: 1, opacity: 1 }}
    className="bg-canvas/80 text-soft flex h-5.5 min-w-5.5 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-medium backdrop-blur-sm [&_svg]:size-3"
  >
    {children}
  </motion.span>
)

const Warning = ({ text }: { text: string }) => (
  <p title={text} className="text-warn line-clamp-2 text-[11px] leading-3.5">
    {text}
  </p>
)

const ListedBadge = () => (
  <Badge>
    <Tick className="text-accent size-3" />
    Im Verkauf
  </Badge>
)

function HighEnd({ owned: { patientSellCents, patientSellMarket, quantity } }: { owned: InventoryItem }) {
  if (!patientSellCents) return null
  return (
    <span title="Mit Geduld: So viel bleibt nach Gebühren, wenn jemand zum höchsten glaubwürdigen Preis kauft">
      bis <span className="text-ink font-semibold">{formatMoney(patientSellCents * quantity)}</span> · {patientSellMarket}
    </span>
  )
}

function Proceeds({ owned, className }: { owned: InventoryItem; className: string }) {
  const value = stackValue(owned)
  if (!owned.marketable) return <span className="text-dim leading-6">Nicht verkaufbar</span>
  if (value === null) return <span className="text-dim leading-6">Preis unbekannt</span>
  return <span className={className}>{formatPayout(value)}</span>
}

function SelectBox({ owned, amount, selecting = true, onAmount, className }: Pick<ItemProps, 'owned' | 'amount' | 'onAmount'> & { selecting?: boolean; className?: string }) {
  if (!owned.marketable) return null
  return (
    <label
      className={cx(
        'z-10 flex size-9 items-center justify-center transition-opacity touch:size-11',
        !selecting && 'opacity-0 group-hover:opacity-100 focus-within:opacity-100 touch:opacity-60',
        className ?? 'relative',
      )}
    >
      <input
        type="checkbox"
        aria-label={`${owned.item.name} auswählen`}
        checked={amount > 0}
        onChange={(event) => onAmount(owned.assetId, event.target.checked ? owned.quantity : 0)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="border-idle bg-canvas/70 peer-checked:border-accent peer-checked:bg-accent text-on-accent peer-focus-visible:outline-accent flex size-5 items-center justify-center rounded-full border-[1.5px] transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2"
      >
        {amount > 0 && <Tick className="size-3" />}
      </span>
    </label>
  )
}

function Amount({ owned, amount, onAmount }: Pick<ItemProps, 'owned' | 'amount' | 'onAmount'>) {
  const { quantity, assetId, item } = owned
  if (!amount) return <OnImage><span className="money px-0.5">{formatCount(quantity)} Stück</span></OnImage>
  return (
    <span className="border-line bg-canvas money relative z-10 flex h-7 items-center gap-1 rounded-full border pr-2.5 pl-1 text-xs touch:h-11.5">
      <input
        type="number"
        min={1}
        max={quantity}
        defaultValue={amount}
        aria-label={`Anzahl ${item.name}`}
        onFocus={(event) => event.target.select()}
        onChange={({ target }) => {
          if (target.value && target.validity.valid) onAmount(assetId, target.valueAsNumber)
        }}
        onBlur={({ target }) => {
          target.value = String(amount)
        }}
        className="bg-raised text-ink h-5 w-12 rounded-full touch:h-full text-center outline-none [appearance:textfield] focus-visible:outline-2 focus-visible:outline-offset-0 [&::-webkit-inner-spin-button]:appearance-none"
      />
      <span className="text-dim whitespace-nowrap">von {formatCount(quantity)}</span>
    </span>
  )
}
