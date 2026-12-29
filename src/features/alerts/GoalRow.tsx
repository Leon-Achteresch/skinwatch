import { useQueryClient } from '@tanstack/react-query'
import { Flag, PartyPopper, RotateCw, ShoppingCart, Tag } from 'lucide-react'
import { motion } from 'motion/react'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { IconButton } from '@/components/ui/Button'
import { MoneyInput, Toggle } from '@/components/ui/Controls'
import { Badge, ItemName, MarketName, PriceRange, Skeleton } from '@/components/ui/Display'
import { Burst } from '@/components/ui/Effects'
import { AnimatedMoney, Independent, ListRow } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { OwnImage } from '@/features/inventory/OwnImage'
import { errorMessage } from '@/lib/api'
import { rangeOf } from '@/features/compare/ranking'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { isSerious, WARNING_TEXT } from '@/lib/labels'
import { useCommand, useComparison } from '@/lib/queries'
import { goalProgress, hasGoal, ROW_BUTTON } from './logic'

const SPARKS = ['#b8f03c', '#ffffff', '#f5a524']

export function GoalRow({ entry, onOpen }: { entry: WatchEntry; onOpen: () => void }) {
  const update = useCommand('update_entry')
  const client = useQueryClient()
  const toast = useToast()
  const { item, side } = entry
  const comparison = useComparison(item.name, entry.quantity)
  const best = comparison.data?.[side === 'sell' ? 'bestSell' : 'bestBuy']
  const range = comparison.data && rangeOf(comparison.data, side, entry.quantity)

  const save = async (change: Partial<WatchEntry>) => {
    const entries = client.getQueryData<WatchEntry[]>(['entries']) ?? []
    const current = entries.find((candidate) => candidate.id === entry.id) ?? entry
    const next = { ...current, ...change }
    client.setQueryData<WatchEntry[]>(['entries'], (list) => list?.map((candidate) => (candidate.id === next.id ? next : candidate)))
    try {
      await update.mutateAsync({ entry: next })
      if (!hasGoal(next)) {
        toast({
          tone: 'info',
          text: 'Ziel entfernt.',
          action: { label: 'Rückgängig', run: () => void save(current) },
        })
      }
    } catch (error) {
      toast({ tone: 'error', text: errorMessage(error) })
    }
  }

  return (
    <ListRow className="hover:bg-raised/60 first:rounded-t-2xl last:rounded-b-2xl">
      <div className="relative grid min-h-16 grid-cols-[minmax(0,1fr)_150px_140px_104px_36px] items-center gap-x-4 min-[1100px]:grid-cols-[minmax(0,1fr)_160px_220px_112px_36px] px-4 py-2.5 max-desk:grid-cols-[minmax(0,1fr)_minmax(0,8rem)_36px] max-desk:gap-y-2 max-desk:py-3">
        <div className="flex min-w-0 items-center gap-3 max-desk:col-span-2">
          <OwnImage name={side === 'sell' ? item.name : null} src={item.imageUrl} glow={item.rarityColor} className="h-14 w-18" />
          <div className="min-w-0">
            <button type="button" onClick={onOpen} className={ROW_BUTTON}>
              <ItemName item={item} />
            </button>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <Badge>
                {side === 'sell' ? <Tag className="size-3" aria-hidden /> : <ShoppingCart className="size-3" aria-hidden />}
                {side === 'sell' ? 'Verkaufen' : 'Kaufen'}
                {entry.quantity > 1 && `, ${entry.quantity} Stück`}
              </Badge>
              {best?.warnings.filter(isSerious).map((warning) => (
                <Badge key={warning} tone="warn">
                  {WARNING_TEXT[warning]}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        {comparison.isPending ? (
          <Skeleton className="h-9 w-24 max-desk:row-start-2" />
        ) : comparison.data ? (
          <div className="min-w-0 text-right max-[359px]:col-span-full! max-desk:row-start-2 max-desk:text-left">
            <p className={cx('money', best ? 'text-lg leading-6 font-medium' : 'text-dim')}>
              <span className="sr-only">{side === 'sell' ? 'Du bekommst gerade: ' : 'Du zahlst gerade: '}</span>
              {best ? <AnimatedMoney cents={best.totalCents} /> : 'unbekannt'}
            </p>
            <p className="text-dim text-[11px] leading-4" title={best?.marketName}>
              {best ? (
                <MarketName id={best.marketId} name={best.marketName} />
              ) : comparison.data[side].length ? (
                'Kein verlässliches Angebot'
              ) : (
                'Kein Angebot'
              )}
            </p>
            {range && range.sites > 1 && (
              <p className="money text-dim text-[11px] leading-4">
                <PriceRange lowCents={range.lowCents} highCents={range.highCents} />
              </p>
            )}
          </div>
        ) : (
          <div className="relative z-10 flex items-center justify-end gap-1 max-desk:row-start-2 max-desk:justify-start">
            <span className="text-dim" title={errorMessage(comparison.error)}>
              Nicht geladen
            </span>
            <IconButton
              label={`Preis für ${item.name} neu laden`}
              disabled={comparison.isFetching}
              onClick={() => void comparison.refetch()}
            >
              <RotateCw />
            </IconButton>
          </div>
        )}

        <Goal entry={entry} bestCents={best?.totalCents ?? null} loading={comparison.isPending} />

        <div className="relative z-10 max-desk:col-span-2 max-desk:col-start-2 max-desk:row-start-2 max-desk:flex max-desk:flex-wrap max-desk:items-center max-desk:gap-x-2 max-[359px]:col-span-full! max-[359px]:row-start-3!">
          <span aria-hidden className="text-dim text-xs desk:hidden">
            Ziel
          </span>
          <MoneyInput
            cents={entry.targetCents}
            onCommit={(targetCents) => void save({ targetCents })}
            label={`Ziel für ${item.name}`}
            placeholder="Ziel setzen"
            className="max-desk:w-0 max-desk:flex-1"
          />
          {entry.quantity > 1 && <p className="text-dim mt-0.5 text-right text-[11px] leading-4 max-desk:w-full">pro Stück</p>}
        </div>
        <div className="relative z-10 flex max-desk:col-start-3 max-desk:row-start-1">
          <Toggle checked={entry.alertEnabled} onChange={(alertEnabled) => void save({ alertEnabled })} label={`Alarm für ${item.name}`} />
        </div>
      </div>
    </ListRow>
  )
}

function Goal({ entry, bestCents, loading }: { entry: WatchEntry; bestCents: number | null; loading: boolean }) {
  const { side, targetCents, alertEnabled, item } = entry
  if (loading) return <Skeleton className="h-4 max-desk:col-span-full" />
  if (targetCents === null) return <p className="text-dim max-desk:col-span-full">Ohne Ziel kein Alarm</p>
  if (bestCents === null) return <p className="text-dim max-desk:col-span-full">Abstand unbekannt</p>

  const { reached, share, missingCents } = goalProgress(side, bestCents, targetCents)
  const state = reached ? 'Ziel erreicht' : `noch ${formatMoney(missingCents)} ${side === 'sell' ? 'zu wenig' : 'zu teuer'}`
  const words = alertEnabled ? state : `${state}, Alarm aus`
  return (
    <div className="max-desk:col-span-full">
      <div className="flex items-center gap-1.5">
        <div
          role="progressbar"
          aria-label={`Fortschritt zum Ziel für ${item.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.floor(share * 100)}
          aria-valuetext={words}
          className="bg-active h-2 flex-1 overflow-hidden rounded-full"
        >
          <Independent>
            <motion.div
              className={cx('h-full rounded-full', reached ? 'bg-accent' : 'bg-dim')}
              initial={{ width: 0 }}
              animate={{ width: `${share * 100}%` }}
            />
          </Independent>
        </div>
        {!reached && <Flag className="text-dim size-3.5" aria-hidden />}
        {reached && (
          <span className="text-accent relative flex">
            <Burst colors={SPARKS} reach={24} />
            <Independent>
              <motion.span
                className="flex"
                initial={{ scale: 0, rotate: -50 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: 'spring', visualDuration: 0.4, bounce: 0.6 }}
              >
                <PartyPopper className="size-3.5" aria-hidden />
              </motion.span>
            </Independent>
          </span>
        )}
      </div>
      <p className={cx('money mt-1 text-xs', reached ? 'text-accent font-medium' : 'text-soft')}>{words}</p>
    </div>
  )
}
