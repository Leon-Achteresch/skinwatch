import { Bell, CalendarDays, ChevronRight, LifeBuoy, LogOut, type LucideIcon, Pencil, Settings2, Shirt, Sparkles, Store } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useMemo, useState } from 'react'
import type { ViewProps } from '@/App'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { Button } from '@/components/ui/Button'
import { Card, ItemImage, MarketMark, Skeleton } from '@/components/ui/Display'
import { Dots, useTilt } from '@/components/ui/Effects'
import { AnimatedMoney, Rise } from '@/components/ui/Motion'
import { Heading } from '@/features/home/Heading'
import { OwnImage } from '@/features/inventory/OwnImage'
import { balanceOf } from '@/features/inventory/depot'
import { countPieces, stackValue } from '@/features/inventory/model'
import { NewsDialog, useNews } from '@/features/news/News'
import { SignOutDialog } from '@/features/settings/SignOutDialog'
import { cx } from '@/lib/cx'
import { formatCount, formatMoney, formatRoundMoney, formatSignedMoney, splitName } from '@/lib/format'
import { useAppState, useEntries, useInventory } from '@/lib/queries'
import { Avatar } from './Avatar'
import { BadgeGem } from './BadgeGem'
import { BADGES } from './badges'
import { ProfileEditor } from './ProfileEditor'
import { useKnown } from './useEarnBadges'
import { type Me, useMe } from './useMe'

const SHOWN_SKINS = 5
const monthFormat = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' })

const showcaseOf = (items: InventoryItem[]) => {
  const best = items.filter(({ item, bestSellCents }) => item.rarityColor && bestSellCents !== null).toSorted((a, b) => b.bestSellCents! - a.bestSellCents!)
  return [...new Map(best.map((owned) => [owned.item.name, owned])).values()].slice(0, SHOWN_SKINS)
}

export function ProfileView({ openItem, goTo }: ViewProps) {
  const me = useMe()
  const [editing, setEditing] = useState(false)
  const connected = !!useAppState().data?.account
  const items = useInventory(connected).data?.items
  const showcase = useMemo(() => showcaseOf(items ?? []), [items])
  if (!me.profile) {
    return (
      <div role="status" aria-label="Dein Profil wird geladen" className="mx-auto max-w-5xl space-y-5 p-5 max-md:p-4">
        <Skeleton className="h-64 rounded-2xl!" />
        <Skeleton className="h-20 rounded-2xl!" />
      </div>
    )
  }
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-7 p-5 max-md:gap-6 max-md:p-4">
      <Rise>
        <Card className="overflow-hidden">
          <Cover item={me.profile.favorite ?? showcase[0]?.item ?? null} onOpen={openItem} />
          <Person me={me} onEdit={() => setEditing(true)} />
          <Numbers items={items} />
        </Card>
      </Rise>
      <More goTo={goTo} />
      {showcase.length > 0 && <Showcase skins={showcase} openItem={openItem} onAll={() => goTo('inventory')} />}
      <Badges />
      <ProfileEditor open={editing} onClose={() => setEditing(false)} />
    </div>
  )
}

function Cover({ item, onOpen }: { item: CatalogItem | null; onOpen: (name: string) => void }) {
  const tilt = useTilt(9)
  return (
    <div className="bg-raised relative isolate h-44 overflow-hidden max-md:h-36" style={{ color: item?.rarityColor ?? 'var(--color-accent)' }}>
      <span aria-hidden className="absolute inset-0 -z-10 opacity-70 [background:radial-gradient(90%_140%_at_78%_20%,currentColor,transparent_70%)] light:opacity-50" />
      <Dots className="-z-10 opacity-40 [mask-image:linear-gradient(100deg,transparent_20%,#000)]" />
      {item && (
        <motion.button
          type="button"
          aria-label={`${item.name} ansehen`}
          onClick={() => onOpen(item.name)}
          {...tilt}
          initial={{ opacity: 0, x: 40, rotate: 6 }}
          animate={{ opacity: 1, x: 0, rotate: -5 }}
          transition={{ type: 'spring', visualDuration: 0.6, bounce: 0.25 }}
          whileTap={{ scale: 0.97 }}
          className="absolute top-1/2 right-[6%] -mt-22 h-44 w-60 max-md:-right-2 max-md:-mt-17 max-md:h-34 max-md:w-48"
        >
          <OwnImage name={item.name} src={item.imageUrl} size="large" className="size-full bg-transparent! drop-shadow-[0_14px_18px_rgb(0_0_0/0.45)]" />
        </motion.button>
      )}
    </div>
  )
}

function Person({ me, onEdit }: { me: Me; onEdit: () => void }) {
  const steam = useAppState().data?.account
  return (
    <div className="relative flex items-end gap-4 px-5 pb-4 max-md:px-4">
      <motion.button type="button" aria-label="Bild ändern" onClick={onEdit} whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.95 }} className="group relative -mt-12 shrink-0 rounded-full">
        <Avatar name={me.name} picture={me.picture} isSkin={me.isSkin} glow={me.profile?.favorite?.rarityColor} className="ring-surface size-26 text-xl ring-4 max-md:size-22" />
        <span aria-hidden className="bg-raised border-surface absolute right-0 bottom-0 flex size-8 items-center justify-center rounded-full border-[3px]">
          <Pencil className="size-3.5" />
        </span>
      </motion.button>
      <div className="min-w-0 flex-1 pt-3">
        <h2 className="truncate text-2xl leading-8 font-semibold tracking-tight max-md:text-xl max-md:leading-7">{me.name}</h2>
        <p className="text-soft flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
          <span className="flex items-center gap-1.5">
            <CalendarDays className="size-3.5" aria-hidden />
            Dabei seit {monthFormat.format(me.profile!.since)}
          </span>
          {steam && (
            <span className="flex min-w-0 items-center gap-1.5">
              <MarketMark id="steam" name="Steam" className="size-3.5! rounded-[3px]!" />
              <span className="truncate">{steam.name}</span>
            </span>
          )}
        </p>
      </div>
      <Button onClick={onEdit} className="max-md:hidden">
        <Pencil className="size-3.5" aria-hidden />
        Bearbeiten
      </Button>
    </div>
  )
}

function Numbers({ items }: { items: InventoryItem[] | undefined }) {
  const goals = useEntries().data?.filter(({ targetCents }) => targetCents !== null).length
  const { gainCents } = useMemo(() => balanceOf(items ?? []), [items])
  const totalCents = (items ?? []).reduce((sum, owned) => sum + (stackValue(owned) ?? 0), 0)
  const pieces = items && countPieces(items)
  return (
    <dl className="border-line divide-line grid grid-cols-4 divide-x border-t max-md:grid-cols-2 max-md:[&>*:nth-child(-n+2)]:border-b max-md:[&>*:nth-child(2)]:border-r-0">
      <Figure label="Depotwert" tone="own-money">{totalCents ? <AnimatedMoney cents={totalCents} format={formatRoundMoney} /> : 'offen'}</Figure>
      <Figure label={pieces === 1 ? 'Skin' : 'Skins'}>{pieces === undefined ? 'offen' : formatCount(pieces)}</Figure>
      <Figure label="Gewinn" tone={gainCents === null ? undefined : cx('own-money', gainCents < 0 ? 'text-warn' : 'text-accent')}>
        {gainCents === null ? 'offen' : formatSignedMoney(gainCents)}
      </Figure>
      <Figure label={goals === 1 ? 'Ziel gesetzt' : 'Ziele gesetzt'}>{goals === undefined ? 'offen' : formatCount(goals)}</Figure>
    </dl>
  )
}

const Figure = ({ label, tone, children }: { label: string; tone?: string; children: ReactNode }) => (
  <div className="border-line flex min-w-0 flex-col-reverse px-5 py-3 max-md:px-4">
    <dt className="text-dim truncate text-[11px] leading-4">{label}</dt>
    <dd className={cx('money truncate text-lg leading-6 font-semibold tracking-tight', tone)}>{children}</dd>
  </div>
)

function Showcase({ skins, openItem, onAll }: { skins: InventoryItem[]; openItem: (name: string) => void; onAll: () => void }) {
  return (
    <section aria-labelledby="showcase-title">
      <Heading id="showcase-title" title="Deine Vitrine" action="Inventar" onAction={onAll} />
      <ul className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
        {skins.map((owned, index) => (
          <Showpiece key={owned.assetId} owned={owned} index={index} onOpen={() => openItem(owned.item.name)} />
        ))}
      </ul>
    </section>
  )
}

function Showpiece({ owned, index, onOpen }: { owned: InventoryItem; index: number; onOpen: () => void }) {
  const { item, bestSellCents } = owned
  const tilt = useTilt(index ? 8 : 5)
  const { title, subtitle, wear } = splitName(item.name)
  return (
    <motion.li
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0, transition: { delay: index * 0.05 } }}
      className={cx('flex', !index && 'col-span-2 md:row-span-2')}
    >
      <motion.button
        type="button"
        {...tilt}
        title={item.name}
        onClick={onOpen}
        whileTap={{ scale: 0.98 }}
        style={{ ...tilt.style, color: item.rarityColor ?? undefined }}
        className="border-line bg-surface hover:border-idle relative isolate flex w-full flex-col overflow-hidden rounded-2xl border p-3 text-left"
      >
        <span aria-hidden className="absolute inset-0 -z-10 opacity-20 [background:radial-gradient(80%_70%_at_50%_100%,currentColor,transparent)]" />
        <ItemImage src={item.imageUrl} size="large" decor={owned} className={cx('w-full bg-transparent!', index ? 'h-24' : 'h-24 md:h-auto md:min-h-52 md:flex-1')} />
        <span className={cx('text-ink block truncate font-semibold', !index && 'md:text-base')}>{title}</span>
        <span className="flex items-baseline gap-2 text-xs">
          <span className="text-dim min-w-0 flex-1 truncate">{[subtitle, wear].filter(Boolean).join(' ')}</span>
          <span className="text-ink money font-medium">{formatMoney(bestSellCents!)}</span>
        </span>
      </motion.button>
    </motion.li>
  )
}

function Badges() {
  const known = useKnown()
  const earned = useMe().profile?.badges ?? {}
  const sorted = BADGES.toSorted((a, b) => Number(b.id in earned) - Number(a.id in earned))
  const count = BADGES.filter(({ id }) => id in earned).length
  return (
    <section aria-labelledby="badges-title" className="min-w-0">
      <Heading id="badges-title" title={`Abzeichen, ${count} von ${BADGES.length}`} />
      <ul className="max-md:scroll-row grid grid-cols-4 gap-3 max-md:-mx-4 max-md:flex max-md:snap-x max-md:scroll-px-4 max-md:px-4">
        {sorted.map((badge) => (
          <BadgeGem key={badge.id} badge={badge} earnedAt={earned[badge.id]} reached={badge.reach(known)} />
        ))}
      </ul>
    </section>
  )
}

function More({ goTo }: Pick<ViewProps, 'goTo'>) {
  const { fresh } = useNews()
  const [showing, setShowing] = useState<'news' | 'signOut' | null>(null)
  const close = () => setShowing(null)
  return (
    <nav aria-label="Mehr" className="flex flex-col gap-3 md:hidden">
      <Card className="divide-line divide-y overflow-hidden">
        <MoreRow icon={Bell} onClick={() => goTo('alerts')}>
          Alarme
        </MoreRow>
        <MoreRow icon={Shirt} onClick={() => goTo('tryon')}>
          Anprobe
        </MoreRow>
        <MoreRow icon={Store} onClick={() => goTo('markets')}>
          Marktplätze
        </MoreRow>
      </Card>
      <Card className="divide-line divide-y overflow-hidden">
        <MoreRow icon={Settings2} onClick={() => goTo('settings')}>
          Einstellungen
        </MoreRow>
        <MoreRow icon={Sparkles} onClick={() => setShowing('news')} fresh={fresh}>
          Neuigkeiten
        </MoreRow>
        <MoreRow icon={LifeBuoy} onClick={() => goTo('settings', 'help')}>
          Hilfe
        </MoreRow>
      </Card>
      <Card className="overflow-hidden">
        <MoreRow icon={LogOut} danger onClick={() => setShowing('signOut')}>
          Abmelden
        </MoreRow>
      </Card>
      <NewsDialog open={showing === 'news'} onClose={close} />
      <SignOutDialog open={showing === 'signOut'} onClose={close} />
    </nav>
  )
}

const MoreRow = ({ icon: Icon, danger, fresh, onClick, children }: {
  icon: LucideIcon
  danger?: boolean
  fresh?: boolean
  onClick: () => void
  children: string
}) => (
  <button type="button" onClick={onClick} className={cx('active:bg-raised flex h-13 w-full items-center gap-3 px-3.5 text-left font-medium', danger && 'text-alarm')}>
    <span className={cx('flex size-8 items-center justify-center rounded-lg', danger ? 'bg-bad/15' : 'bg-raised')}>
      <Icon className="size-4" aria-hidden />
    </span>
    <span className="flex-1">{children}</span>
    {fresh && <span className="bg-accent size-2 rounded-full" aria-label="neu" />}
    {!danger && <ChevronRight className="text-dim size-4" aria-hidden />}
  </button>
)
