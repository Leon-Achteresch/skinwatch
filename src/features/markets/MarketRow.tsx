import { motion } from 'motion/react'
import type { FeeProfile } from '@/bindings/FeeProfile'
import type { MarketStatus } from '@/bindings/MarketStatus'
import { Toggle } from '@/components/ui/Controls'
import { Badge, MarketMark, StatusDot } from '@/components/ui/Display'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatAgo, formatBps, formatCount } from '@/lib/format'
import { useCommand } from '@/lib/queries'
import { HasAccount } from './Accounts'
import { CONFIDENCE, germanyLabel, HEALTH, KINDS, shortMoney, tradeLabel } from './labels'

export const MARKET_GRID = 
  'grid grid-cols-[minmax(0,1fr)_136px_84px_86px_90px_36px] max-desk:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] max-desk:gap-y-2.5 min-[1100px]:grid-cols-[minmax(0,1fr)_190px_130px_130px_120px_36px] items-center gap-x-2.5 px-4'

const MOBILE_LABEL = 'sr-only max-desk:not-sr-only max-desk:text-dim max-desk:block max-desk:text-[11px] max-desk:leading-4'

export function useMarketToggle(market: MarketStatus) {
  const command = useCommand('set_market_enabled')
  return {
    enabled: command.isPending ? command.variables.enabled : market.enabled,
    error: command.error,
    set: (enabled: boolean) => command.mutateAsync({ id: market.info.id, enabled }),
  }
}

export function statusDetail(market: MarketStatus): string | null {
  if (market.health === 'stale' && market.error) return market.error
  if (market.health === 'failed') return market.error ?? 'Grund unbekannt'
  if (['disabled', 'linkOnly', 'missingKey'].includes(market.health)) return null
  if (market.updatedAt === null) return 'Noch keine Preise'
  return `${formatCount(market.itemCount)} ${market.itemCount === 1 ? 'Skin' : 'Skins'}, ${formatAgo(market.updatedAt).replace(/Minuten?/, 'Min.')}`
}

export function MarketRow({ market, order, onOpen }: { market: MarketStatus; order: string; onOpen: () => void }) {
  const { info, fees } = market
  const health = HEALTH[market.health]
  const confidence = CONFIDENCE[fees.confidence]
  const detail = statusDetail(market)
  const toggle = useMarketToggle(market)
  const toast = useToast()

  const change = async (enabled: boolean) => {
    try {
      await toggle.set(enabled)
      if (!enabled) {
        toast({
          tone: 'info',
          text: `${info.name} ist aus.`,
          action: { label: 'Rückgängig', run: () => void change(true) },
        })
      }
    } catch (error) {
      toast({ tone: 'error', text: errorMessage(error) })
    }
  }

  return (
    <motion.div
      layout="position"
      layoutDependency={order}
      role="group"
      aria-label={info.name}
      className={cx(
        MARKET_GRID,
        'border-line hover:bg-raised/60 relative min-h-14 border-b py-2 last:rounded-b-2xl last:border-b-0 max-desk:py-3',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5 max-desk:col-span-2">
        <MarketMark id={info.id} name={info.name} className={cx('size-8 text-xs', !market.enabled && 'opacity-50 grayscale')} />
        <div className="min-w-0">
          <span className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onOpen}
              title={info.name}
              className="focus-visible:after:outline-accent block min-w-0 truncate font-medium after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
            >
              {info.name}
            </button>
            {market.registered && <HasAccount />}
          </span>
          <p className="text-dim truncate text-[11px] leading-4">
            {KINDS[info.kind]} · {tradeLabel(info)}
          </p>
        </div>
      </div>
      <div className="min-w-0 max-desk:col-span-full max-desk:flex max-desk:flex-wrap max-desk:items-baseline max-desk:gap-x-2">
        <p className="flex items-center gap-2">
          <StatusDot tone={health.tone} />
          {health.label}
        </p>
        {detail && (
          <p title={detail} className="text-dim money line-clamp-2 text-[11px] leading-4">
            {detail}
          </p>
        )}
      </div>
      <SellFee fees={fees} canSell={info.canSell} />
      <PayoutFee fees={fees} canSell={info.canSell} />
      <div className="flex flex-col items-start gap-0.5 max-desk:items-end">
        <Badge tone={confidence.tone}>
          <span className="sr-only">Gebühr: </span>
          {confidence.label}
        </Badge>
        <span className={cx('px-0.5 text-[11px] leading-4', info.usableInGermany === false ? 'text-warn' : 'text-dim')}>
          {germanyLabel(info.usableInGermany)}
        </span>
      </div>
      <div className="relative z-10 flex max-desk:col-start-3 max-desk:row-start-1 max-desk:justify-self-end">
        <Toggle checked={toggle.enabled} onChange={(enabled) => void change(enabled)} label={`${info.name} nutzen`} />
      </div>
    </motion.div>
  )
}

function SellFee({ fees, canSell }: { fees: FeeProfile; canSell: boolean }) {
  const [tier, ...more] = fees.sellTiers
  return (
    <div className="money">
      <span className={MOBILE_LABEL}>Verkaufsgebühr</span>
      {!canSell ? (
        <span className="text-dim">kein Verkauf</span>
      ) : fees.confidence === 'unknown' ? (
        <span className="text-dim">unbekannt</span>
      ) : (
        <>
          {formatBps(fees.sellBps)}
          {tier && (
            <span className="text-dim block text-[11px] leading-4 whitespace-nowrap">
              {more.length ? `+ ${fees.sellTiers.length} Stufen` : `${formatBps(tier.bps)} ab ${shortMoney(tier.fromCents)}`}
            </span>
          )}
        </>
      )}
    </div>
  )
}

function PayoutFee({ fees, canSell }: { fees: FeeProfile; canSell: boolean }) {
  return (
    <div className="money">
      <span className={MOBILE_LABEL}>Auszahlung</span>
      {!canSell ? (
        <span aria-label="entfällt" className="text-dim">
          –
        </span>
      ) : !fees.payoutPossible ? (
        <span className="text-dim">nur Guthaben</span>
      ) : fees.confidence === 'unknown' ? (
        <span className="text-dim">unbekannt</span>
      ) : (
        <>
          {formatBps(fees.payoutBps)}
          {fees.payoutFixedCents > 0 && (
            <span className="text-dim block text-[11px] leading-4">+ {shortMoney(fees.payoutFixedCents)}</span>
          )}
        </>
      )}
    </div>
  )
}
