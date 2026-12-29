import type { ViewProps } from '@/App'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Card, ItemImage, Skeleton } from '@/components/ui/Display'
import { AnimatedMoney, Rise } from '@/components/ui/Motion'
import { goalProgress, ROW_BUTTON } from '@/features/alerts/logic'
import { cx } from '@/lib/cx'
import { formatMoney, splitName } from '@/lib/format'
import { useComparison, useEntries } from '@/lib/queries'
import { Heading } from './Heading'

const SHOWN = 4

export function Watchlist({ openItem, goTo }: Pick<ViewProps, 'openItem' | 'goTo'>) {
  const entries = useEntries().data
  if (!entries?.length) return null
  const shown = [...entries].sort((a, b) => Number(b.targetCents !== null) - Number(a.targetCents !== null)).slice(0, SHOWN)
  return (
    <Rise index={3} role="region" aria-labelledby="watchlist-title" className="max-desk:order-3">
      <Heading id="watchlist-title" title="Beobachtet" action={entries.length > SHOWN ? `Alle ${entries.length}` : 'Alle'} onAction={() => goTo('plan')} />
      <Card>
        <ul className="divide-line divide-y">
          {shown.map((entry) => (
            <Watched key={entry.id} entry={entry} onOpen={() => openItem(entry.item.name)} />
          ))}
        </ul>
      </Card>
    </Rise>
  )
}

function Watched({ entry: { item, side, quantity, targetCents }, onOpen }: { entry: WatchEntry; onOpen: () => void }) {
  const { data, isPending } = useComparison(item.name, quantity)
  const cents = data?.[side === 'sell' ? 'bestSell' : 'bestBuy']?.totalCents ?? null
  const goal = cents !== null && targetCents !== null ? goalProgress(side, cents, targetCents) : null
  const { title, subtitle, wear } = splitName(item.name)
  return (
    <li className="hover:bg-raised/60 relative flex min-h-15 items-center gap-3 px-3.5 py-2 first:rounded-t-2xl last:rounded-b-2xl">
      <ItemImage src={item.imageUrl} glow={item.rarityColor} className="h-10 w-13 shrink-0" />
      <div className="min-w-0 flex-1">
        <button type="button" onClick={onOpen} className={cx(ROW_BUTTON, 'w-full')}>
          <span className="truncate font-medium">{title}</span>
        </button>
        <p className="text-dim truncate text-[11px] leading-4">{[side === 'sell' ? 'Verkaufen' : 'Kaufen', subtitle, wear].filter(Boolean).join(' · ')}</p>
      </div>
      {isPending ? (
        <Skeleton className="h-8 w-20" />
      ) : (
        <div className="money w-22 shrink-0 text-right">
          <p className={cx('leading-5 font-semibold', goal?.reached && 'text-accent')}>{cents === null ? '–' : <AnimatedMoney cents={cents} />}</p>
          {goal ? (
            <>
              <span aria-hidden className="bg-active mt-0.5 block h-1 overflow-hidden rounded-full">
                <span className={cx('block h-full rounded-full', goal.reached ? 'bg-accent' : 'bg-dim')} style={{ width: `${goal.share * 100}%` }} />
              </span>
              <span className="text-dim block text-[11px] leading-4">{goal.reached ? 'Ziel erreicht' : `Ziel ${formatMoney(targetCents!)}`}</span>
            </>
          ) : (
            <span className="text-dim block text-[11px] leading-4">Ohne Ziel</span>
          )}
        </div>
      )}
    </li>
  )
}
