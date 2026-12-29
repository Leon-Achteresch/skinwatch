import { CheckCheck, LockKeyholeOpen, type LucideIcon, Scale, Tag, TrendingDown, TrendingUp } from 'lucide-react'
import { motion } from 'motion/react'
import { useMemo } from 'react'
import type { ViewProps } from '@/App'
import type { AlertEvent } from '@/bindings/AlertEvent'
import type { Bargain } from '@/bindings/Bargain'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Plan } from '@/bindings/Plan'
import type { SkinInsight } from '@/bindings/SkinInsight'
import { Skeleton } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { savedPercent, splitBargains } from '@/features/alerts/bargains'
import { lockDays, openingText } from '@/features/alerts/locks'
import { tradedNames } from '@/features/inventory/model'
import { OwnImage } from '@/features/inventory/OwnImage'
import { movers } from '@/features/inventory/trend'
import { netResult } from '@/features/plan/model'
import { cx } from '@/lib/cx'
import { formatMoney, formatPayout, formatSignedMoney, splitName } from '@/lib/format'
import { useBargains, useInsights } from '@/lib/insights'
import { useAlerts, useAppState, useEntries, usePlan, useStoredInventory } from '@/lib/queries'
import { Heading } from './Heading'

const RECENT_MS = 3 * 86_400_000
const SHOWN = 4

export interface Tip {
  key: string
  icon: LucideIcon
  label: string
  title: string
  text: string
  tone?: 'good' | 'warn'
  item: CatalogItem | null
  leadsTo: 'item' | 'plan' | 'bargains' | 'locks'
}

interface Known {
  alerts: AlertEvent[]
  bargains: Bargain[]
  items: InventoryItem[]
  insights: SkinInsight[]
  plan: Plan | undefined
}

const nameOf = ({ name }: CatalogItem) => {
  const { title, subtitle } = splitName(name.replace('★ ', ''))
  return [subtitle, title].filter(Boolean).join(' ')
}

export function tipsOf({ alerts, bargains, items, insights, plan }: Known, now = Date.now()): Tip[] {
  const [hit] = alerts.filter(({ at }) => now - at < RECENT_MS).sort((a, b) => b.at - a.at)
  const [lock] = lockDays(items, now)
  const deals = splitBargains(bargains.filter(({ item }) => item.name !== hit?.item.name), 'all')
  const deal = [...deals.wanted, ...deals.others].sort((a, b) => Number(b.wanted) - Number(a.wanted) || savedPercent(b) - savedPercent(a))[0]
  const { up, down } = movers(items, insights)
  const net = plan?.steps.length ? netResult(plan.netCents) : null
  const found: (Tip | false | null | undefined)[] = [
    hit && {
      key: 'hit',
      icon: CheckCheck,
      label: 'Ziel erreicht',
      title: formatMoney(hit.totalCents),
      text: `${nameOf(hit.item)} auf ${hit.marketName}`,
      tone: 'good',
      item: hit.item,
      leadsTo: 'item',
    },
    net && {
      key: 'plan',
      icon: Scale,
      label: 'Dein Tauschplan',
      title: net.cents ? formatMoney(net.cents) : 'Geht auf',
      text: net.cents ? net.label : 'Verkauf und Kauf sind gleich viel wert',
      item: plan!.steps.find(({ side }) => side === 'buy')?.item ?? plan!.steps[0]!.item,
      leadsTo: 'plan',
    },
    deal && {
      key: 'deal',
      icon: Tag,
      label: deal.wanted ? 'Von deiner Kaufliste' : 'Schnäppchen',
      title: `${savedPercent(deal)} % günstiger`,
      text: `${nameOf(deal.item)} für ${formatMoney(deal.offer.totalCents)}`,
      tone: 'good',
      item: deal.item,
      leadsTo: deal.wanted ? 'item' : 'bargains',
    },
    lock && {
      key: 'lock',
      icon: LockKeyholeOpen,
      label: lock.pieces === 1 ? 'Wird frei' : `${lock.pieces} Skins werden frei`,
      title: openingText(lock, now).split(',')[0]!,
      text: `${lock.pieces === 1 ? nameOf(lock.items[0]!.item) : 'Handelssperre endet'}${lock.valueCents ? `, ${formatPayout(lock.valueCents)}` : ''}`,
      item: lock.items[0]!.item,
      leadsTo: 'locks',
    },
    up[0] && {
      key: 'up',
      icon: TrendingUp,
      label: 'Steigt gerade',
      title: formatSignedMoney(up[0].changeCents),
      text: `${nameOf(up[0].item)} diesen Monat`,
      tone: 'good',
      item: up[0].item,
      leadsTo: 'item',
    },
    down[0] && {
      key: 'down',
      icon: TrendingDown,
      label: 'Fällt gerade',
      title: formatSignedMoney(down[0].changeCents),
      text: `${nameOf(down[0].item)} diesen Monat`,
      tone: 'warn',
      item: down[0].item,
      leadsTo: 'item',
    },
  ]
  return found.filter((tip): tip is Tip => !!tip).slice(0, SHOWN)
}

export function ForYou({ openItem, goTo }: Pick<ViewProps, 'openItem' | 'goTo'>) {
  const state = useAppState().data
  return state ? <Tips options={state.settings.planOptions} openItem={openItem} goTo={goTo} /> : null
}

function Tips({ options, openItem, goTo }: Pick<ViewProps, 'openItem' | 'goTo'> & { options: Parameters<typeof usePlan>[0] }) {
  const entries = useEntries().data
  const { data: plan, isLoading: planLoads } = usePlan(options, !!entries?.length)
  const { data: alerts, isLoading: alertsLoad } = useAlerts()
  const { data: bargains, isLoading: bargainsLoad } = useBargains()
  const { data: inventory, isLoading: inventoryLoads } = useStoredInventory()
  const items = inventory?.items
  const names = useMemo(() => tradedNames(items ?? []), [items])
  const { data: insights, isLoading: insightsLoad } = useInsights(names)
  const tips = useMemo(
    () => tipsOf({ alerts: alerts ?? [], bargains: bargains ?? [], items: items ?? [], insights: insights ?? [], plan: entries?.length ? plan : undefined }),
    [alerts, bargains, items, insights, plan, entries],
  )
  const loading = planLoads || alertsLoad || bargainsLoad || inventoryLoads || insightsLoad
  if (!loading && !tips.length) return null
  const open = ({ leadsTo, item }: Tip) => {
    if (leadsTo === 'item') openItem(item!.name)
    else if (leadsTo === 'plan') goTo('plan')
    else goTo('alerts', leadsTo)
  }
  return (
    <section aria-labelledby="for-you-title" className="max-desk:order-2 min-w-0">
      <Heading id="for-you-title" title="Für dich" />
      <ul className="max-md:scroll-row grid gap-3 max-md:-mx-4 max-md:flex max-md:snap-x max-md:scroll-px-4 max-md:px-4 md:grid-cols-2">
        {loading
          ? [1, 2].map((place) => (
              <li key={place} className="max-md:w-[76%] max-md:shrink-0">
                <Skeleton className="h-29 rounded-2xl!" />
              </li>
            ))
          : tips.map((tip, index) => <TipCard key={tip.key} tip={tip} index={index} onOpen={() => open(tip)} />)}
      </ul>
    </section>
  )
}

const TONE = { good: 'text-accent', warn: 'text-warn' }

function TipCard({ tip: { icon: Icon, label, title, text, tone, item, leadsTo }, index, onOpen }: { tip: Tip; index: number; onOpen: () => void }) {
  return (
    <li className="flex max-md:w-[76%] max-md:shrink-0 max-md:snap-start">
      <Rise index={index + 2} className="flex w-full">
        <motion.button
          type="button"
          onClick={onOpen}
          initial="rest"
          whileHover="hover"
          whileTap={{ scale: 0.98 }}
          style={{ color: item?.rarityColor ?? undefined }}
          className="border-line bg-surface hover:border-idle relative isolate flex min-h-29 w-full flex-col justify-between gap-3 overflow-hidden rounded-2xl border p-4 text-left"
        >
          <span aria-hidden className="absolute inset-0 -z-10 opacity-25 [background:radial-gradient(75%_90%_at_100%_100%,currentColor,transparent)] light:opacity-20" />
          <motion.span aria-hidden variants={{ rest: { rotate: -4, scale: 1 }, hover: { rotate: 2, scale: 1.09 } }} className="absolute right-1 bottom-1 -z-10 flex">
            <OwnImage name={leadsTo === 'locks' ? (item?.name ?? null) : null} src={item?.imageUrl ?? null} size="large" className="h-22 w-30 bg-transparent!" />
          </motion.span>
          <span className="text-soft flex items-center gap-1.5 text-xs font-medium">
            <Icon className={cx('size-3.5', tone ? TONE[tone] : 'text-soft')} aria-hidden />
            {label}
          </span>
          <span className="block w-[62%]">
            <span className={cx('money block text-lg leading-6 font-semibold tracking-tight', tone ? TONE[tone] : 'text-ink')}>{title}</span>
            <span className="text-soft money mt-0.5 line-clamp-2 block text-xs leading-4">{text}</span>
          </span>
        </motion.button>
      </Rise>
    </li>
  )
}
