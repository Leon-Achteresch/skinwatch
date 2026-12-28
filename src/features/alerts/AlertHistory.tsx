import { ExternalLink } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useState } from 'react'
import type { AlertEvent } from '@/bindings/AlertEvent'
import { Button, IconButton } from '@/components/ui/Button'
import { Badge, Card, ItemImage, ItemName, MarketMark, SMALL_MARK } from '@/components/ui/Display'
import { ListRow } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { formatMoney } from '@/lib/format'
import { useCommand, useMarketIds } from '@/lib/queries'
import { dayLabel, groupByDay, ROW_BUTTON } from './logic'

const PAGE = 50
const SEEN_AFTER_MS = 1_000
const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

function useMarkSeen(alerts: AlertEvent[]) {
  const { mutate } = useCommand('mark_alerts_seen')
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set())
  const unseen = alerts.filter((alert) => !alert.seen).map((alert) => alert.id)
  const unseenKey = unseen.join(',')

  useEffect(() => {
    if (!unseenKey) return
    let timer = 0
    const schedule = () => {
      window.clearTimeout(timer)
      if (document.visibilityState !== 'visible') return
      timer = window.setTimeout(() => {
        setFresh((current) => new Set([...current, ...unseenKey.split(',').map(Number)]))
        mutate(undefined)
      }, SEEN_AFTER_MS)
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [unseenKey, mutate])

  return (alert: AlertEvent) => !alert.seen || fresh.has(alert.id)
}

export function AlertHistory({ alerts, openItem }: { alerts: AlertEvent[]; openItem: (name: string) => void }) {
  const isNew = useMarkSeen(alerts)
  const marketIds = useMarketIds()
  const [limit, setLimit] = useState(PAGE)
  const openUrl = useCommand('open_url')
  const toast = useToast()

  if (!alerts.length) {
    return (
      <Card className="text-soft px-4 py-3">
        <p>Noch kein Alarm. Skinwatch prüft deine Ziele, sobald neue Preise geladen sind.</p>
      </Card>
    )
  }

  const days = groupByDay(alerts.toSorted((a, b) => b.at - a.at).slice(0, limit))
  const open = (url: string) => openUrl.mutate({ url }, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) })

  return (
    <div className="flex flex-col gap-4">
      {days.map(({ day, alerts: list }) => (
        <div key={day}>
          <h3 className="label-mono mb-2">{dayLabel(list[0]?.at ?? 0)}</h3>
          <Card>
            <ul className="divide-line divide-y">
              <AnimatePresence initial={false}>
                {list.map((alert) => (
                  <ListRow key={alert.id} className="hover:bg-raised/60 first:rounded-t-2xl last:rounded-b-2xl">
                    <div className="relative grid min-h-16 grid-cols-[44px_minmax(0,1fr)_auto_44px_28px] items-center gap-x-3 px-4 py-2.5 max-desk:grid-cols-[44px_minmax(0,1fr)_auto] max-desk:gap-y-1.5">
                      <ItemImage src={alert.item.imageUrl} className="h-11 w-14" />
                      <div className="flex min-w-0 items-center gap-2">
                        <button type="button" onClick={() => openItem(alert.item.name)} className={ROW_BUTTON}>
                          <ItemName item={alert.item} />
                        </button>
                        {isNew(alert) && <Badge tone="accent">Neu</Badge>}
                      </div>
                      <div className="money text-right max-desk:col-span-2 max-desk:col-start-1 max-desk:row-start-2 max-desk:text-left">
                        <p>
                          <span className="text-soft">{alert.side === 'sell' ? 'Verkaufen für' : 'Kaufen für'}</span>{' '}
                          <span className="text-lg leading-6 font-medium">{formatMoney(alert.totalCents)}</span>
                        </p>
                        <p className="text-dim flex items-center justify-end gap-1 text-[11px] leading-4 max-desk:justify-start">
                          <MarketMark id={marketIds.get(alert.marketName) ?? ''} name={alert.marketName} className={SMALL_MARK} />
                          {alert.marketName}, Ziel {formatMoney(alert.targetCents)}
                        </p>
                      </div>
                      <time dateTime={new Date(alert.at).toISOString()} className="text-dim money text-right text-xs max-desk:row-start-2">
                        {timeFormat.format(alert.at)}
                      </time>
                      <IconButton
                        label={`${alert.item.name} auf ${alert.marketName} öffnen`}
                        className="relative z-10 max-desk:col-start-3 max-desk:row-start-1 max-desk:-mr-2 max-desk:justify-self-end"
                        onClick={() => open(alert.url)}
                      >
                        <ExternalLink />
                      </IconButton>
                    </div>
                  </ListRow>
                ))}
              </AnimatePresence>
            </ul>
          </Card>
        </div>
      ))}
      {alerts.length > limit && (
        <Button className="self-center" onClick={() => setLimit((current) => current + PAGE)}>
          Ältere anzeigen
        </Button>
      )}
    </div>
  )
}
