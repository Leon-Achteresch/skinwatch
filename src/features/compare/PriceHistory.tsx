import { motion } from 'motion/react'
import { type KeyboardEvent, type PointerEvent, useCallback, useState } from 'react'
import type { SalesWindow } from '@/bindings/SalesWindow'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { MarketMark, Skeleton, SMALL_MARK } from '@/components/ui/Display'
import { errorMessage } from '@/lib/api'
import { formatCount, formatMoney } from '@/lib/format'
import { useHistory } from '@/lib/queries'
import { dailySeries, priceTicks, type Series, startOfDay } from './series'

const DAY = 86_400_000
const COLORS = ['#338ced', '#e76624', '#00a888', '#9887ef']
const MAX_WIDTH = 448
const HEIGHT = 172
const PLOT = { left: 52, top: 8, bottom: 144 }

const FOLLOW = { type: 'spring', visualDuration: 0.12, bounce: 0 } as const

const shortDate = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' })
const axisMoney = (whole: boolean) =>
  new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })

const dayLabel = (day: number) => (day === startOfDay(Date.now()) ? 'Heute' : shortDate.format(day))
const valueText = (cents: number | undefined) => (cents === undefined ? 'unbekannt' : formatMoney(cents))

function Chart({ days, series, nameOf }: { days: number[]; series: Series[]; nameOf: (id: string) => string }) {
  const [picked, setPicked] = useState<number | null>(null)
  const [width, setWidth] = useState(MAX_WIDTH)
  const right = width - 8
  const pickedIndex = picked === null ? -1 : days.indexOf(picked)
  const index = pickedIndex < 0 ? days.length - 1 : pickedIndex
  const day = days[index]!
  const first = days[0]!
  const last = days.at(-1)!
  const prices = series.flatMap(({ byDay }) => [...byDay.values()])
  const ticks = priceTicks(Math.min(...prices), Math.max(...prices))
  const low = ticks[0]!
  const high = ticks.at(-1)!
  const money = axisMoney(ticks.every((tick) => tick % 100 === 0))
  const x = (at: number) => PLOT.left + ((at - first) / (last - first)) * (right - PLOT.left)
  const y = (cents: number) => PLOT.bottom - ((cents - low) / (high - low)) * (PLOT.bottom - PLOT.top)

  const fitWidth = useCallback((node: HTMLDivElement | null) => {
    if (node && node.clientWidth > 0 && node.clientWidth < MAX_WIDTH - 8) setWidth(node.clientWidth)
  }, [])
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const at = ((event.clientX - box.left) / box.width) * width
    setPicked(days.reduce((near, candidate) => (Math.abs(x(candidate) - at) < Math.abs(x(near) - at) ? candidate : near)))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const target = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: days.length - 1 }[event.key]
    if (target === undefined) return
    event.preventDefault()
    setPicked(days[Math.min(days.length - 1, Math.max(0, target))]!)
  }

  return (
    <div>
      <div className="mb-2 flex items-start gap-4">
        <span className="money w-14 shrink-0 text-xs font-medium">{dayLabel(day)}</span>
        <ul aria-label="Preise am gewählten Tag" className="grid min-w-0 flex-1 grid-cols-2 gap-x-4">
          {series.map(({ marketId, byDay }, slot) => (
            <li key={marketId} className="flex min-w-0 items-center gap-1.5">
              <span aria-hidden className="h-0.5 w-3 shrink-0 rounded-full" style={{ backgroundColor: COLORS[slot] }} />
              <MarketMark id={marketId} name={nameOf(marketId)} className={SMALL_MARK} />
              <span className="text-soft min-w-0 flex-1 truncate text-xs">{nameOf(marketId)}</span>
              <span className="money text-xs font-medium">{valueText(byDay.get(day))}</span>
            </li>
          ))}
        </ul>
      </div>
      <div
        ref={fitWidth}
        role="slider"
        tabIndex={0}
        aria-label="Tag im Preisverlauf"
        aria-valuemin={0}
        aria-valuemax={days.length - 1}
        aria-valuenow={index}
        aria-valuetext={`${dayLabel(day)}: ${series.map(({ marketId, byDay }) => `${nameOf(marketId)} ${valueText(byDay.get(day))}`).join(', ')}`}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setPicked(null)}
        onBlur={() => setPicked(null)}
        onKeyDown={onKeyDown}
        className="touch-pan-y rounded-lg"
      >
        <svg viewBox={`0 0 ${width} ${HEIGHT}`} className="block w-full" aria-hidden>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={PLOT.left} x2={right} y1={y(tick)} y2={y(tick)} className="stroke-line" />
              <text x={PLOT.left - 8} y={y(tick) + 3.5} textAnchor="end" className="fill-dim money text-[10px]">
                {money.format(tick / 100)}
              </text>
            </g>
          ))}
          <text x={PLOT.left} y={HEIGHT - 8} className="fill-dim text-[10px]">
            {dayLabel(first)}
          </text>
          <text x={right} y={HEIGHT - 8} textAnchor="end" className="fill-dim text-[10px]">
            {dayLabel(last)}
          </text>
          <motion.line
            x1={0}
            x2={0}
            y1={PLOT.top}
            y2={PLOT.bottom}
            initial={false}
            animate={{ x: x(day) }}
            transition={FOLLOW}
            className="stroke-dim"
          />
          {series.map(({ marketId, byDay }, slot) => {
            const coordinates = [...byDay].map(([at, cents]) => `${x(at).toFixed(1)} ${y(cents).toFixed(1)}`)
            return (
              <motion.path
                key={`${marketId}-${first}`}
                initial={{ pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1], delay: slot * 0.06 }}
                d={`M${coordinates[0]}L${coordinates.join('L')}`}
                fill="none"
                stroke={COLORS[slot]}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )
          })}
          {series.map(({ marketId, byDay }, slot) => {
            const cents = byDay.get(day)
            return (
              cents !== undefined && (
                <motion.circle
                  key={marketId}
                  r={5}
                  initial={false}
                  animate={{ x: x(day), y: y(cents) }}
                  transition={FOLLOW}
                  fill={COLORS[slot]}
                  strokeWidth={2}
                  className="stroke-surface"
                />
              )
            )
          })}
        </svg>
      </div>
    </div>
  )
}

function Sales({ windows }: { windows: SalesWindow[] }) {
  return (
    <section aria-label="Verkäufe" className="border-line mt-5 border-t pt-4">
      <h3 className="flex items-center gap-2 font-semibold">
        <MarketMark id="skinport" name="Skinport" /> Echte Verkäufe auf Skinport
      </h3>
      <p className="text-soft mb-3">Für so viel wurde der Skin dort wirklich verkauft (Median).</p>
      {windows.length === 0 ? (
        <p className="text-soft">Verkaufszahlen unbekannt.</p>
      ) : (
        <dl className="divide-line border-line flex divide-x rounded-xl border">
          {windows.map(({ days, medianCents, volume }) => (
            <div key={days} className="min-w-0 flex-1 px-3 py-2.5 max-md:px-2">
              <dt className="label-mono">{days} Tage</dt>
              <dd className="money mt-1 text-[15px] font-semibold">{medianCents === null ? 'unbekannt' : formatMoney(medianCents)}</dd>
              <dd className="text-dim money text-[11px] leading-4">
                {volume === 0 ? 'Keine Verkäufe' : `${formatCount(volume)} ${volume === 1 ? 'Verkauf' : 'Verkäufe'}`}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

function HistoryNote({ days }: { days: number[] }) {
  const since = days[0] === undefined || days[0] === startOfDay(Date.now()) ? 'ab heute' : `seit ${shortDate.format(days[0])}`
  return (
    <div className="border-line flex h-52 flex-col items-center justify-center rounded-xl border border-dashed px-6 text-center">
      <p className="font-medium">Verlauf wird {since} aufgezeichnet</p>
      <p className="text-soft mt-1">Ab zwei Tagen mit Preisen siehst du hier eine Linie.</p>
    </div>
  )
}

export function PriceHistory({ name, relevance, nameOf }: { name: string; relevance: string[]; nameOf: (id: string) => string }) {
  const [range, setRange] = useState<'30' | '90'>('30')
  const history = useHistory(name, 90)
  const { days, series } = dailySeries(history.data?.points ?? [], relevance, startOfDay(Date.now()) - Number(range) * DAY)

  return (
    <>
      <section aria-label="Preisverlauf">
        <div className="mb-3 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold">Preisverlauf</h3>
            <p className="text-soft">Günstigster Listenpreis, ohne Gebühren</p>
          </div>
          <div className="border-line inline-flex rounded-full border">
            <Segmented
              label="Zeitraum"
              value={range}
              onChange={setRange}
              options={[
                { value: '30', label: '30 Tage' },
                { value: '90', label: '90 Tage' },
              ]}
            />
          </div>
        </div>
        {history.data ? (
          days.length < 2 ? <HistoryNote days={days} /> : <Chart days={days} series={series} nameOf={nameOf} />
        ) : history.isError ? (
          <div role="alert" className="flex h-52 flex-col items-center justify-center gap-3 text-center">
            <p className="text-soft">Verlauf nicht geladen: {errorMessage(history.error)}</p>
            <Button onClick={() => void history.refetch()}>Erneut versuchen</Button>
          </div>
        ) : (
          <Skeleton className="h-52" />
        )}
      </section>
      {history.data ? <Sales windows={history.data.sales} /> : history.isPending && <Skeleton className="mt-5 h-32" />}
    </>
  )
}
