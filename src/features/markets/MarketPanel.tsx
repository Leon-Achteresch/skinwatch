import { ExternalLink } from 'lucide-react'
import type { MarketStatus } from '@/bindings/MarketStatus'
import { Button } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Controls'
import { Badge, MarketMark, StatusDot } from '@/components/ui/Display'
import { ErrorText } from '@/components/ui/Motion'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { useCommand } from '@/lib/queries'
import { useAccountToggle } from './Accounts'
import { FeeEditor } from './FeeEditor'
import { KeySection } from './KeySection'
import { germanyLabel, HEALTH, KINDS, tradeLabel } from './labels'
import { statusDetail, useMarketToggle } from './MarketRow'

export function MarketPanel({ market, isOwner, refreshing, onClose }: {
  market: MarketStatus | null
  isOwner: boolean
  refreshing: boolean
  onClose: () => void
}) {
  return (
    <Dialog open={market !== null} onClose={onClose} label={market ? `${market.info.name} einstellen` : 'Marktplatz'} side="right">
      {market && (
        <div className="flex h-full flex-col">
          <DialogHeader
            title={
              <span className="flex items-center gap-2.5">
                <MarketMark id={market.info.id} name={market.info.name} className="size-6" />
                <span className="truncate">{market.info.name}</span>
              </span>
            }
            onClose={onClose}
          />
          <div key={market.info.id} className="divide-line min-h-0 flex-1 divide-y overflow-y-auto">
            <StatusSection market={market} isOwner={isOwner} refreshing={refreshing} />
            {isOwner && (market.info.access === 'requiresKey' || market.info.access === 'optionalKey') && <KeySection market={market} />}
            <FeeEditor market={market} />
          </div>
        </div>
      )}
    </Dialog>
  )
}

function StatusSection({ market, isOwner, refreshing }: { market: MarketStatus; isOwner: boolean; refreshing: boolean }) {
  const { info } = market
  const health = HEALTH[market.health]
  const detail = statusDetail(market)
  const toggle = useMarketToggle(market)
  const account = useAccountToggle(market)
  const refresh = useCommand('refresh_prices')
  const openUrl = useCommand('open_url')
  const error = refresh.error ?? openUrl.error ?? toggle.error
  const setEnabled = (enabled: boolean) => void toggle.set(enabled).catch(() => undefined)

  return (
    <section aria-label="Status" className="flex flex-col gap-3 p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 font-medium">
            <StatusDot tone={health.tone} />
            {health.label}
          </p>
          {detail && <p className="text-soft money mt-0.5 break-words select-text">{detail}</p>}
        </div>
        <Toggle checked={toggle.enabled} onChange={setEnabled} label={`${info.name} nutzen`} />
      </div>
      <label className="border-line bg-canvas flex min-h-11 items-center gap-3 rounded-xl border px-3">
        <span className="min-w-0 flex-1 font-medium">Hier habe ich ein Konto</span>
        <Toggle label={`Konto bei ${info.name}`} checked={account.registered} onChange={account.set} />
      </label>
      <div className="flex flex-wrap gap-1.5">
        <Badge>{KINDS[info.kind]}</Badge>
        <Badge>{tradeLabel(info)}</Badge>
        <Badge tone={info.usableInGermany === false ? 'warn' : 'neutral'}>{germanyLabel(info.usableInGermany)}</Badge>
      </div>
      {info.note && <p className="text-soft select-text">{info.note}</p>}
      <div className="flex gap-2">
        {isOwner && HEALTH[market.health].group === 'problem' && (
          <Button variant="primary" busy={refreshing || refresh.isPending} onClick={() => refresh.mutate(undefined)}>
            Neu laden
          </Button>
        )}
        <Button onClick={() => openUrl.mutate({ url: info.homepage })}>
          Seite öffnen
          <ExternalLink className="size-3.5" aria-hidden />
        </Button>
      </div>
      {error != null && (
        <ErrorText className="text-alarm">{errorMessage(error)}</ErrorText>
      )}
    </section>
  )
}
