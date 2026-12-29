import { CircleAlert, PackageOpen, TrendingDown, TrendingUp } from 'lucide-react'
import { motion } from 'motion/react'
import { useMemo, useState } from 'react'
import type { ViewProps } from '@/App'
import type { CaseReturn } from '@/bindings/CaseReturn'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Badge, Card, EmptyState, ItemImage, Skeleton } from '@/components/ui/Display'
import { Dots } from '@/components/ui/Effects'
import { ErrorText, OrderedRow, Rise } from '@/components/ui/Motion'
import { PriceBar } from '@/components/ui/PriceBar'
import { ROW_BUTTON } from '@/features/alerts/logic'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatCount, formatMoney, formatShare, formatTrend } from '@/lib/format'
import { useCases } from '@/lib/insights'
import { type Order, ordered, roiOf } from './model'
import { ReturnBar } from './ReturnBar'

const ORDERS: { value: Order; label: string }[] = [
  { value: 'roi', label: 'Beste Rendite' },
  { value: 'trend', label: 'Steigt' },
  { value: 'price', label: 'Billigste' },
]
const EXAMPLE_CENTS = 1_000
const GRID = 'grid gap-3 md:grid-cols-2 min-[75rem]:grid-cols-3'
const PILLS = 'border-line inline-flex shrink-0 rounded-full border'

export function CasesView({ openItem }: ViewProps) {
  const { data, isPlaceholderData, isError, error, refetch } = useCases()
  const [order, setOrder] = useState<Order>('roi')
  const [mine, setMine] = useState(false)
  const owned = data?.filter(({ quantity }) => quantity > 0) ?? []
  const shown = useMemo(() => ordered((data ?? []).filter(({ quantity }) => !mine || quantity > 0), order), [data, mine, order])
  const best = useMemo(() => ordered(data ?? [], 'roi')[0], [data])
  if (data?.length === 0 || (isError && !data)) {
    return (
      <div className="mx-auto flex max-w-7xl flex-col gap-5 p-5 max-md:p-4">
        <PriceBar />
        {data ? (
          <EmptyState icon={<PackageOpen />} title="Noch keine Preise" text="Sobald Preise da sind, siehst du hier, was jede Kiste im Schnitt zurückgibt." />
        ) : (
          <ErrorText className="text-warn flex items-center gap-2">
            <CircleAlert className="size-4 shrink-0" aria-hidden /> {errorMessage(error)}
            <Button onClick={() => void refetch()}>Nochmal versuchen</Button>
          </ErrorText>
        )}
      </div>
    )
  }
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5 p-5 max-md:p-4">
      <PriceBar />
      {best ? <Best value={best} onOpen={() => openItem(best.item.name)} /> : <Skeleton className="h-40 rounded-2xl!" />}
      <section aria-labelledby="cases-title" aria-busy={isPlaceholderData}>
        <h2 id="cases-title" className="sr-only">
          Alle Kisten
        </h2>
        <div className="scroll-row -mx-4 mb-3 flex gap-2 px-4 md:mx-0 md:px-0">
          <span className={PILLS}>
            <Segmented label="Sortierung" value={order} onChange={setOrder} options={ORDERS} />
          </span>
          {owned.length > 0 && (
            <span className={PILLS}>
              <Segmented
                label="Welche Kisten"
                value={mine ? 'mine' : 'all'}
                onChange={(value) => setMine(value === 'mine')}
                options={[
                  { value: 'all', label: 'Alle' },
                  { value: 'mine', label: `Deine ${formatCount(owned.length)}` },
                ]}
              />
            </span>
          )}
        </div>
        {data ? (
          <ul className={cx(GRID, 'transition-opacity', isPlaceholderData && 'opacity-50')}>
            {shown.map((value, index) => (
              <Tile key={value.item.name} value={value} index={index} onOpen={() => openItem(value.item.name)} />
            ))}
          </ul>
        ) : (
          <div role="status" aria-label="Kisten werden gerechnet" className={GRID}>
            {[1, 2, 3, 4, 5, 6].map((place) => (
              <Skeleton key={place} className="h-44 rounded-2xl!" />
            ))}
          </div>
        )}
      </section>
      <p className="text-dim text-[11px] leading-4">
        Rendite: was der Inhalt im Schnitt bringt, gemessen an Kiste und Schlüssel. Gerechnet mit den bekannten Chancen, Valve veröffentlicht sie nur für China. Fehlt ein Steam-Preis oder ist er unglaubwürdig, zählt der beste andere Marktplatz.
      </p>
    </div>
  )
}

function Best({ value, onOpen }: { value: CaseReturn; onOpen: () => void }) {
  const roi = roiOf(value)
  return (
    <Rise>
      <Card className="hover:border-idle relative isolate flex items-center gap-6 overflow-hidden px-6 py-5 max-md:gap-4 max-md:p-4">
        <Dots className="text-accent -z-10 opacity-30 [mask-image:radial-gradient(60%_140%_at_100%_0%,#000,transparent)]" />
        <motion.span aria-hidden initial={{ rotate: -14, scale: 0.9 }} animate={{ rotate: -6, scale: 1.2 }} transition={{ type: 'spring', visualDuration: 0.5, bounce: 0.5 }} className="shrink-0">
          <ItemImage src={value.item.imageUrl} size="large" className="h-28 w-36 bg-transparent! max-md:h-18 max-md:w-22" />
        </motion.span>
        <div className="min-w-0 flex-1">
          <p className="label-mono">Beste Rendite gerade</p>
          <h2 className="mt-1 text-xl leading-7 font-semibold tracking-tight">
            <button type="button" onClick={onOpen} className={cx(ROW_BUTTON, 'max-w-full')}>
              <span className="truncate">{value.item.name}</span>
            </button>
          </h2>
          <p className="text-soft money mt-0.5">
            Von {formatMoney(EXAMPLE_CENTS)} {roi < 0 ? 'bleiben' : 'werden'} im Schnitt {formatMoney(EXAMPLE_CENTS * (1 + roi))}.
            {roi < 0 && ' Öffnen kostet also auf Dauer Geld, bei jeder Kiste.'}
          </p>
        </div>
        <div className="max-md:hidden">
          <Roi value={roi} className="text-3xl leading-9" />
        </div>
      </Card>
    </Rise>
  )
}

const Roi = ({ value, className }: { value: number; className: string }) => (
  <p className="shrink-0 text-right">
    <span className={cx('money block font-semibold tracking-tight', value > 0 ? 'text-accent' : 'text-ink', className)}>{formatTrend(value * 10_000)}</span>
    <span className="text-dim block text-[11px] leading-4">Rendite</span>
  </p>
)

function Tile({ value, index, onOpen }: { value: CaseReturn; index: number; onOpen: () => void }) {
  const { item, quantity, caseCents, keyCents, contentsCents, winChance, trendBps } = value
  return (
    <OrderedRow index={index} className="flex min-w-0">
      <motion.article
        initial="rest"
        whileHover="hover"
        className="border-line bg-surface hover:border-idle relative flex w-full min-w-0 flex-col rounded-2xl border p-4"
      >
        <div className="flex items-center gap-3">
          <motion.span aria-hidden variants={{ rest: { rotate: 0, y: 0 }, hover: { rotate: -8, y: -4 } }} className="shrink-0">
            <ItemImage src={item.imageUrl} className="h-15 w-19 bg-transparent!" />
          </motion.span>
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold">
              <button type="button" onClick={onOpen} className={cx(ROW_BUTTON, 'w-full')}>
                <span className="line-clamp-2">{item.name}</span>
              </button>
            </h3>
            {quantity > 0 && (
              <span className="mt-1 inline-flex">
                <Badge tone="accent">{formatCount(quantity)} × deine</Badge>
              </span>
            )}
          </div>
          <Roi value={roiOf(value)} className="text-xl leading-6" />
        </div>
        <ReturnBar value={value} className="mt-4 h-2" />
        <p className="money text-dim mt-1.5 flex justify-between gap-3 text-[11px] leading-4">
          <span>
            <span className="text-ink font-medium">{formatMoney(contentsCents)}</span> kommen zurück
          </span>
          <span>
            von <span className="text-ink font-medium">{formatMoney(caseCents + keyCents)}</span>
          </span>
        </p>
        <dl className="money border-line mt-3 grid grid-cols-3 gap-3 border-t pt-3">
          <Fact label="Kiste" value={formatMoney(caseCents)} />
          <Fact label="Gewinnchance" value={formatShare(winChance)} />
          <Fact label="90 Tage" value={trendBps === null ? '–' : formatTrend(trendBps)} trend={trendBps ?? 0} />
        </dl>
      </motion.article>
    </OrderedRow>
  )
}

function Fact({ label, value, trend = 0 }: { label: string; value: string; trend?: number }) {
  const Icon = trend > 0 ? TrendingUp : TrendingDown
  return (
    <div className="flex min-w-0 flex-col-reverse">
      <dt className="text-dim truncate text-[11px] leading-4">{label}</dt>
      <dd className={cx('flex items-center gap-1 leading-6 font-medium', trend > 0 ? 'text-accent' : trend < 0 && 'text-warn')}>
        {trend !== 0 && <Icon className="size-3.5 shrink-0" aria-hidden />}
        {value}
      </dd>
    </div>
  )
}
