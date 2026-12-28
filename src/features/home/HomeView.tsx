import { ArrowRight, Clock3, Search, Shirt, Sparkles, Store, Tag } from 'lucide-react'
import { motion } from 'motion/react'
import { type ComponentType, type ReactNode, useMemo, useState } from 'react'
import type { ViewProps } from '@/App'
import { Card, ItemImage } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { HappeningRow } from '@/features/alerts/AlertHistory'
import { happeningsOf } from '@/features/alerts/logic'
import { NewsDialog, useNews } from '@/features/news/News'
import { Avatar } from '@/features/profile/Avatar'
import { useMe } from '@/features/profile/useMe'
import { readRecent } from '@/features/search/recent'
import { splitName } from '@/lib/format'
import { useAlerts, useNotices } from '@/lib/queries'
import { DepotCard } from './DepotCard'
import { FirstSteps } from './FirstSteps'
import { ForYou } from './ForYou'
import { greeting } from './greeting'
import { Heading } from './Heading'

const SHOWN_HAPPENINGS = 3
const COLUMN = 'desk:flex desk:min-w-0 desk:flex-col max-desk:contents'

export function HomeView(props: ViewProps) {
  const { goTo, openItem } = props
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 p-5 max-md:gap-5 max-md:p-4">
      <Greeting goTo={goTo} />
      <div className="desk:grid desk:grid-cols-[minmax(0,1fr)_21rem] desk:items-start flex flex-col gap-5">
        <div className={`${COLUMN} desk:gap-6`}>
          <DepotCard goTo={goTo} />
          <Shortcuts {...props} />
          <ForYou openItem={openItem} goTo={goTo} />
          <Recent {...props} />
        </div>
        <div className={`${COLUMN} desk:gap-5`}>
          <FirstSteps {...props} />
          <News />
          <Latest openItem={openItem} goTo={goTo} />
        </div>
      </div>
    </div>
  )
}

const today = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })

function Greeting({ goTo }: Pick<ViewProps, 'goTo'>) {
  const me = useMe()
  return (
    <Rise className="flex items-center gap-4 pt-2 max-md:hidden">
      <motion.button
        type="button"
        aria-label="Dein Profil"
        onClick={() => goTo('profile')}
        whileHover={{ rotate: -6, scale: 1.06 }}
        whileTap={{ scale: 0.94 }}
        className="rounded-full"
      >
        <Avatar name={me.name} picture={me.picture} isSkin={me.isSkin} glow={me.profile?.favorite?.rarityColor} className="size-13" />
      </motion.button>
      <div className="min-w-0">
        <p className="label-mono">{today.format(new Date())}</p>
        <h2 className="truncate text-2xl leading-8 font-semibold tracking-tight">
          {greeting()}, {me.name}
        </h2>
      </div>
    </Rise>
  )
}

function Shortcuts({ openSearch, goTo }: ViewProps) {
  return (
    <ul aria-label="Schnell zu" className="max-desk:order-1 grid grid-cols-4 gap-2 md:hidden">
      <Shortcut icon={Search} label="Suchen" onClick={openSearch} />
      <Shortcut icon={Tag} label="Schnäppchen" onClick={() => goTo('alerts', 'bargains')} />
      <Shortcut icon={Shirt} label="Anprobe" onClick={() => goTo('tryon')} />
      <Shortcut icon={Store} label="Märkte" onClick={() => goTo('markets')} />
    </ul>
  )
}

const Shortcut = ({ icon: Icon, label, onClick }: { icon: ComponentType<{ className?: string }>; label: string; onClick: () => void }) => (
  <li>
    <motion.button type="button" onClick={onClick} whileTap={{ scale: 0.92 }} className="flex w-full flex-col items-center gap-1.5 text-[11px] leading-4 font-medium max-[359px]:text-[10px]">
      <span className="border-line bg-surface flex size-13 items-center justify-center rounded-2xl border">
        <Icon className="text-accent size-5" />
      </span>
      <span className="w-full truncate text-center">{label}</span>
    </motion.button>
  </li>
)

function News() {
  const { fresh } = useNews()
  const [open, setOpen] = useState(false)
  return (
    <>
      {fresh && (
        <Rise index={2} className="max-desk:order-1">
          <motion.button
            type="button"
            onClick={() => setOpen(true)}
            whileHover="hover"
            whileTap={{ scale: 0.98 }}
            className="border-line from-accent/15 to-surface relative flex w-full items-center gap-3 overflow-hidden rounded-2xl border bg-linear-to-r p-3.5 text-left"
          >
            <motion.span
              aria-hidden
              variants={{ hover: { rotate: 18, scale: 1.12 } }}
              className="bg-accent flex size-9 shrink-0 items-center justify-center rounded-xl text-on-accent"
            >
              <Sparkles className="size-4.5" />
            </motion.span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Neu in Skinwatch</span>
              <span className="text-soft block text-xs">Schau, was dazugekommen ist</span>
            </span>
            <ArrowRight className="text-dim size-4" aria-hidden />
          </motion.button>
        </Rise>
      )}
      <NewsDialog open={open} onClose={() => setOpen(false)} />
    </>
  )
}

function Latest({ openItem, goTo }: Pick<ViewProps, 'openItem' | 'goTo'>) {
  const alerts = useAlerts().data
  const notices = useNotices().data
  const happenings = useMemo(() => happeningsOf(alerts ?? [], notices ?? []).slice(0, SHOWN_HAPPENINGS), [alerts, notices])
  if (!happenings.length) return null
  return (
    <Rise index={4} role="region" aria-labelledby="latest-title" className="max-desk:order-3">
      <Heading id="latest-title" title="Zuletzt passiert" action="Alle" onAction={() => goTo('alerts')} />
      <Card className="@container">
        <ul className="divide-line divide-y">
          {happenings.map((happening) => (
            <li key={happening.key} className="hover:bg-raised/60 first:rounded-t-2xl last:rounded-b-2xl">
              <HappeningRow happening={happening} isNew={!happening.seen} openItem={openItem} goTo={goTo} />
            </li>
          ))}
        </ul>
      </Card>
    </Rise>
  )
}

function Recent({ openItem, openSearch, covered }: ViewProps) {
  const items = useMemo(() => readRecent(), [covered])
  if (!items.length) return null
  return (
    <Rise index={5} role="region" aria-labelledby="recent-title" className="max-desk:order-4 min-w-0">
      <Heading id="recent-title" title="Zuletzt angesehen" action="Suchen" onAction={openSearch} />
      <ul className="scroll-row -mx-4 flex gap-2.5 px-4 md:mx-0 md:px-0">
        {items.map((item) => (
          <li key={item.name} className="w-32 shrink-0">
            <motion.button
              type="button"
              title={item.name}
              onClick={() => openItem(item.name)}
              whileTap={{ scale: 0.96 }}
              className="border-line bg-surface hover:border-idle block w-full overflow-hidden rounded-2xl border text-left"
            >
              <ItemImage src={item.imageUrl} glow={item.rarityColor} className="h-20 w-full rounded-none!" />
              <RecentName>{splitName(item.name)}</RecentName>
            </motion.button>
          </li>
        ))}
      </ul>
    </Rise>
  )
}

const RecentName = ({ children: { title, subtitle, wear } }: { children: ReturnType<typeof splitName> }): ReactNode => (
  <span className="block px-2.5 py-2">
    <span className="block truncate text-xs font-medium">{title}</span>
    <span className="text-dim flex items-center gap-1 text-[11px] leading-4">
      <Clock3 className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{[subtitle, wear].filter(Boolean).join(' ')}</span>
    </span>
  </span>
)
