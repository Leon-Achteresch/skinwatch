import { ExternalLink, LockKeyholeOpen, Tag } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { type ReactNode, useEffect, useState } from 'react'
import type { ViewProps } from '@/App'
import type { AlertEvent } from '@/bindings/AlertEvent'
import type { Notice } from '@/bindings/Notice'
import { Button, IconButton } from '@/components/ui/Button'
import { Badge, Card, ItemImage, ItemName, MarketMark, SMALL_MARK } from '@/components/ui/Display'
import { ListRow } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { formatMoney } from '@/lib/format'
import { useCommand, useMarketIds } from '@/lib/queries'
import { dayLabel, groupByDay, type Happening, ROW_BUTTON } from './logic'

const PAGE = 50
const SEEN_AFTER_MS = 1_000
const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

function useMarkSeen(happenings: Happening[]) {
  const { mutate } = useCommand('mark_alerts_seen')
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  const unseen = happenings.filter(({ seen }) => !seen).map(({ key }) => key)
  const unseenKeys = unseen.join('\n')

  useEffect(() => {
    if (!unseenKeys) return
    let timer = 0
    const schedule = () => {
      window.clearTimeout(timer)
      if (document.visibilityState !== 'visible') return
      timer = window.setTimeout(() => {
        setFresh((current) => new Set([...current, ...unseenKeys.split('\n')]))
        mutate(undefined)
      }, SEEN_AFTER_MS)
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [unseenKeys, mutate])

  return ({ key, seen }: Happening) => !seen || fresh.has(key)
}

export function AlertHistory({ happenings, openItem, goTo }: { happenings: Happening[] } & Pick<ViewProps, 'openItem' | 'goTo'>) {
  const isNew = useMarkSeen(happenings)
  const [limit, setLimit] = useState(PAGE)

  if (!happenings.length) {
    return (
      <Card className="text-soft px-4 py-3">
        <p>Noch nichts passiert. Hier stehen erreichte Ziele, freie Skins und Schnäppchen.</p>
      </Card>
    )
  }

  return (
    <div className="@container flex flex-col gap-4">
      {groupByDay(happenings.slice(0, limit)).map(({ day, happenings: list }) => (
        <div key={day}>
          <h3 className="label-mono mb-2">{dayLabel(list[0]?.at ?? 0)}</h3>
          <Card>
            <ul className="divide-line divide-y">
              <AnimatePresence initial={false}>
                {list.map((happening) => (
                  <ListRow key={happening.key} className="hover:bg-raised/60 first:rounded-t-2xl last:rounded-b-2xl">
                    <HappeningRow happening={happening} isNew={isNew(happening)} openItem={openItem} goTo={goTo} />
                  </ListRow>
                ))}
              </AnimatePresence>
            </ul>
          </Card>
        </div>
      ))}
      {happenings.length > limit && (
        <Button className="self-center" onClick={() => setLimit((current) => current + PAGE)}>
          Ältere anzeigen
        </Button>
      )}
    </div>
  )
}

export const HappeningRow = ({ happening, ...props }: { happening: Happening; isNew: boolean } & Pick<ViewProps, 'openItem' | 'goTo'>) =>
  'alert' in happening ? <AlertRow alert={happening.alert} {...props} /> : <NoticeRow notice={happening.notice} {...props} />

const ROW =
  'relative grid min-h-16 grid-cols-[56px_minmax(0,1fr)_auto_44px_28px] items-center gap-x-3 px-4 py-2.5 @max-2xl:grid-cols-[56px_minmax(0,1fr)_auto] @max-2xl:gap-y-1.5'

const Time = ({ at, className = '' }: { at: number; className?: string }) => (
  <time dateTime={new Date(at).toISOString()} className={`text-dim money text-right text-xs ${className}`}>
    {timeFormat.format(at)}
  </time>
)

function AlertRow({ alert, isNew, openItem }: { alert: AlertEvent; isNew: boolean; openItem: (name: string) => void }) {
  const marketIds = useMarketIds()
  const openUrl = useCommand('open_url')
  const toast = useToast()
  const open = () => openUrl.mutate({ url: alert.url }, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) })
  return (
    <div className={ROW}>
      <ItemImage src={alert.item.imageUrl} glow={alert.item.rarityColor} className="h-11 w-14" />
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" onClick={() => openItem(alert.item.name)} className={ROW_BUTTON}>
          <ItemName item={alert.item} />
        </button>
        {isNew && <Badge tone="accent">Neu</Badge>}
      </div>
      <div className="money text-right @max-2xl:col-span-2 @max-2xl:col-start-1 @max-2xl:row-start-2 @max-2xl:text-left">
        <p>
          <span className="text-soft">{alert.side === 'sell' ? 'Verkaufen für' : 'Kaufen für'}</span>{' '}
          <span className="text-lg leading-6 font-medium">{formatMoney(alert.totalCents)}</span>
        </p>
        <p className="text-dim flex items-center justify-end gap-1 text-[11px] leading-4 @max-2xl:justify-start">
          <MarketMark id={marketIds.get(alert.marketName) ?? ''} name={alert.marketName} className={SMALL_MARK} />
          {alert.marketName}, Ziel {formatMoney(alert.targetCents)}
        </p>
      </div>
      <Time at={alert.at} className="@max-2xl:row-start-2" />
      <IconButton
        label={`${alert.item.name} auf ${alert.marketName} öffnen`}
        className="relative z-10 @max-2xl:col-start-3 @max-2xl:row-start-1 @max-2xl:-mr-2 @max-2xl:justify-self-end"
        onClick={open}
      >
        <ExternalLink />
      </IconButton>
    </div>
  )
}

const NOTICE_ICON: Record<Notice['kind'], ReactNode> = {
  locksOpen: <LockKeyholeOpen className="text-accent size-5" />,
  bargain: <Tag className="text-warn size-5" />,
}

export const NoticePicture = ({ notice: { item, kind }, className }: { notice: Notice; className: string }) =>
  item ? (
    <ItemImage src={item.imageUrl} glow={item.rarityColor} className={className} />
  ) : (
    <span aria-hidden className={`bg-raised flex shrink-0 items-center justify-center rounded-lg ${className}`}>
      {NOTICE_ICON[kind]}
    </span>
  )

function NoticeRow({ notice, isNew, openItem, goTo }: { notice: Notice; isNew: boolean } & Pick<ViewProps, 'openItem' | 'goTo'>) {
  const { item, title, text, at } = notice
  return (
    <div className={ROW}>
      <NoticePicture notice={notice} className="h-11 w-14" />
      <div className="@2xl:col-span-2 flex min-w-0 items-center gap-2">
        <button type="button" onClick={() => (item ? openItem(item.name) : goTo('inventory'))} className={ROW_BUTTON}>
          <span className="min-w-0">
            <span className="@2xl:truncate block font-medium">{title}</span>
            <span className="text-dim money block text-[11px] leading-4" title={text}>
              {text}
            </span>
          </span>
        </button>
        {isNew && <Badge tone="accent">Neu</Badge>}
      </div>
      <Time at={at} />
    </div>
  )
}
