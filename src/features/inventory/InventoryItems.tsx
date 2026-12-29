import { useVirtualizer } from '@tanstack/react-virtual'
import { Check } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, type RefObject, useCallback, useState } from 'react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { Badge, ItemImage, ItemName, MarketName } from '@/components/ui/Display'
import { cx } from '@/lib/cx'
import { formatCount, formatMoney, formatPayout } from '@/lib/format'
import { useMedia } from '@/lib/media'
import { useMarketIds } from '@/lib/queries'
import { formatFloat, holdText, type Selection, stackValue } from './model'

export type Layout = 'grid' | 'table'

interface ItemProps {
  owned: InventoryItem
  amount: number
  listed: boolean
  warning: string | undefined
  marketId: string | undefined
  onAmount: (assetId: string, amount: number) => void
  openItem: (name: string) => void
}

interface InventoryItemsProps {
  page: RefObject<HTMLDivElement | null>
  items: InventoryItem[]
  layout: Layout
  selection: Selection
  listedNames: ReadonlySet<string>
  warnings: ReadonlyMap<string, string>
  onAmount: ItemProps['onAmount']
  openItem: ItemProps['openItem']
}

const CARD_MIN_WIDTH = 188
const CARD_MIN_WIDTH_COMPACT = 160
const ROW_HEIGHT = { grid: 270, table: 56 }
const COMPACT_ROW_HEIGHT = 88
const TABLE_COLUMNS = 'grid-cols-[36px_minmax(0,1fr)_104px_52px_126px_200px]'
const COVER =
  'after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent'

export function InventoryItems({ page, items, layout, selection, listedNames, warnings, onAmount, openItem }: InventoryItemsProps) {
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
            return (
              <div
                key={owned.assetId}
                role={isTable ? 'row' : 'listitem'}
                aria-rowindex={isTable ? position + 1 : undefined}
                aria-setsize={isTable ? undefined : items.length}
                aria-posinset={isTable ? undefined : position}
                className={cx('absolute top-0 px-1.5', !isTable && 'pb-3')}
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
                  onAmount={onAmount}
                  openItem={openItem}
                />
              </div>
            )
          }),
        )}
      </div>
    </div>
  )
}

function GridCard({ owned, amount, listed, warning, marketId, onAmount, openItem }: ItemProps) {
  const { item, quantity } = owned
  const hold = holdText(owned)
  return (
    <motion.article
      whileHover={{ y: -2 }}
      className={cx(
        'bg-surface relative flex h-full flex-col overflow-hidden rounded-2xl border',
        amount ? 'border-accent' : 'border-line hover:border-idle',
      )}
    >
      <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={owned} size="large" className="h-30 w-full rounded-none! [&>img]:p-2" />
      <div className="absolute top-2 right-2 flex flex-col items-end gap-1">
        {hold && <OnImage><Badge tone="warn">{hold}</Badge></OnImage>}
        {listed && <OnImage><ListedBadge /></OnImage>}
      </div>
      <SelectBox owned={owned} amount={amount} onAmount={onAmount} className="absolute top-0 left-0" />
      {quantity > 1 && (
        <div className="absolute top-30 left-2 z-10 -translate-y-[calc(100%+8px)]">
          <Amount owned={owned} amount={amount} onAmount={onAmount} />
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col justify-between p-3">
        <button
          type="button"
          aria-label={`${item.name} vergleichen`}
          onClick={() => openItem(item.name)}
          className={cx('min-w-0 text-left after:rounded-2xl', COVER)}
        >
          <ItemName item={item} />
        </button>
        <div className="money">
          {warning && <Warning text={warning} />}
          <div className="text-dim flex h-4 justify-between gap-2 text-[11px] leading-4">
            {owned.bestSellMarket ? <MarketName id={marketId} name={owned.bestSellMarket} /> : <span />}
            {owned.floatValue !== null && (
              <span className="font-mono">
                <span className="sr-only">Float </span>
                {formatFloat(owned.floatValue)}
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-1.5">
            <Proceeds owned={owned} className="text-[16px] leading-6 font-semibold" />
            {quantity > 1 && owned.bestSellCents !== null && (
              <span className="text-dim truncate text-[11px]">je {formatPayout(owned.bestSellCents)}</span>
            )}
          </div>
          <p className="text-soft h-4 truncate text-xs leading-4"><HighEnd owned={owned} /></p>
        </div>
      </div>
    </motion.article>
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

function TableRow({ owned, amount, listed, warning, marketId, onAmount, openItem }: ItemProps) {
  const { item, quantity } = owned
  const hold = holdText(owned)
  return (
    <div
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
        <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={owned} className="h-10 w-13" />
        <button
          type="button"
          aria-label={`${item.name} vergleichen`}
          onClick={() => openItem(item.name)}
          className={cx('min-w-0 flex-1 text-left after:rounded-lg', COVER)}
        >
          <ItemName item={item} nameTag={owned.nameTag} />
        </button>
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
    </div>
  )
}

function CompactRow({ owned, amount, listed, warning, marketId, onAmount, openItem }: ItemProps) {
  const { item, quantity } = owned
  const hold = holdText(owned)
  return (
    <div
      role="presentation"
      className={cx(
        'border-line relative grid h-full grid-cols-[36px_56px_minmax(0,1fr)_auto] content-center items-center gap-x-2 gap-y-1 border-b',
        amount > 0 && 'bg-accent/5',
      )}
    >
      <span role="cell" className="row-span-2 self-start">
        <SelectBox owned={owned} amount={amount} onAmount={onAmount} />
      </span>
      <span role="cell" className="contents">
        <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={owned} className="row-span-2 h-11 w-14 self-start" />
        <button
          type="button"
          aria-label={`${item.name} vergleichen`}
          onClick={() => openItem(item.name)}
          className={cx('min-w-0 text-left after:rounded-lg', COVER)}
        >
          <ItemName item={item} nameTag={owned.nameTag} />
        </button>
      </span>
      <span role="cell" className="money flex min-w-0 flex-col items-end">
        <Proceeds owned={owned} className="text-[15px] font-semibold" />
        {owned.bestSellMarket && (
          <MarketName id={marketId} name={owned.bestSellMarket} className="text-dim text-[11px] leading-4" />
        )}
      </span>
      <span role="cell" className="scroll-row col-span-2 flex min-h-5 items-center gap-1.5">
        {quantity > 1 && <Amount owned={owned} amount={amount} onAmount={onAmount} />}
        <span className="money text-soft text-[11px] whitespace-nowrap">
          <HighEnd owned={owned} />
        </span>
        {hold && <Badge tone="warn">{hold}</Badge>}
        {listed && <ListedBadge />}
        {warning && <span className="text-warn text-[11px] whitespace-nowrap">{warning}</span>}
        {owned.floatValue !== null && (
          <span className="text-dim font-mono text-[11px] whitespace-nowrap">Float {formatFloat(owned.floatValue)}</span>
        )}
      </span>
    </div>
  )
}

const OnImage = ({ children }: { children: ReactNode }) => (
  <span className="bg-canvas/85 flex rounded-full [&>span]:bg-transparent">{children}</span>
)

const Warning = ({ text }: { text: string }) => (
  <p title={text} className="text-warn line-clamp-2 text-[11px] leading-3.5">
    {text}
  </p>
)

const ListedBadge = () => (
  <Badge>
    <Check className="size-3" aria-hidden />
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

function SelectBox({ owned, amount, onAmount, className }: Pick<ItemProps, 'owned' | 'amount' | 'onAmount'> & { className?: string }) {
  if (!owned.marketable) return null
  return (
    <label className={cx('z-10 flex size-9 items-center justify-center touch:size-11', className ?? 'relative')}>
      <input
        type="checkbox"
        aria-label={`${owned.item.name} auswählen`}
        checked={amount > 0}
        onChange={(event) => onAmount(owned.assetId, event.target.checked ? owned.quantity : 0)}
        className="accent-accent size-4 touch:size-5"
      />
    </label>
  )
}

function Amount({ owned, amount, onAmount }: Pick<ItemProps, 'owned' | 'amount' | 'onAmount'>) {
  const { quantity, assetId, item } = owned
  if (!amount) return <OnImage><Badge>{formatCount(quantity)} Stück</Badge></OnImage>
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
