import { ArrowUpRight, Check, CircleHelp, CloudOff, Plus, Radar } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import type { Bargain } from '@/bindings/Bargain'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Card, EmptyState, ItemImage, ItemName, MarketMark, MarketName, Skeleton } from '@/components/ui/Display'
import { Burst } from '@/components/ui/Effects'
import { Rise } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { InfoPopup } from '@/components/ui/Popup'
import { errorMessage } from '@/lib/api'
import { formatAgo, formatCount, formatMoney } from '@/lib/format'
import { useBargains } from '@/lib/insights'
import { useCommand } from '@/lib/queries'
import { BUDGETS, type Budget, resaleGain, savedCents, savedPercent, splitBargains } from './bargains'
import { ROW_BUTTON } from './logic'

const PAGE = 24
const SWING = { type: 'spring', visualDuration: 0.4, bounce: 0.6 } as const
const SPARKS = ['#b8f03c', '#ffffff']

export function BargainList({ openItem }: { openItem: (name: string) => void }) {
  const bargains = useBargains()
  const [budget, setBudget] = useState<Budget>('all')
  const [limit, setLimit] = useState(PAGE)
  const add = useCommand('add_entry')
  const openUrl = useCommand('open_url')
  const toast = useToast()
  const showError = (error: unknown) => toast({ tone: 'error', text: errorMessage(error) })
  if (bargains.isError && !bargains.data) {
    return (
      <EmptyState icon={<CloudOff />} title="Schnäppchen nicht geladen" text={errorMessage(bargains.error)}>
        <Button variant="primary" busy={bargains.isFetching} onClick={() => void bargains.refetch()}>
          Erneut versuchen
        </Button>
      </EmptyState>
    )
  }
  if (!bargains.data) return <LoadingDeals />
  const { wanted, others, doubtful } = splitBargains(bargains.data, budget)
  const shown = others.slice(0, limit)
  const card = (bargain: Bargain, index: number) => (
    <Deal
      key={`${bargain.item.name}${bargain.offer.marketId}`}
      bargain={bargain}
      index={index}
      openItem={openItem}
      onOffer={() => openUrl.mutate({ url: bargain.offer.url }, { onError: showError })}
      onAdd={(done) =>
        void add.mutateAsync({ entry: { side: 'buy', name: bargain.item.name, quantity: 1, targetCents: null } }).then(done, showError)
      }
    />
  )
  return (
    <div className="flex flex-col gap-6">
      <div className="relative z-20 flex flex-wrap items-center gap-x-4 gap-y-3">
        <h2 className="flex flex-1 items-center gap-2 text-sm font-semibold whitespace-nowrap">
          Gerade günstig
          <InfoPopup label="Was ist ein Schnäppchen?">Mindestens 5 % unter dem üblichen Preis. Schau dir den Float vor dem Kauf an.</InfoPopup>
        </h2>
        <span className="scroll-row max-w-full">
          <Segmented label="Budget" value={budget} onChange={setBudget} options={BUDGETS.map(({ value, label }) => ({ value, label }))} />
        </span>
      </div>
      {!wanted.length && !others.length && (
        <Card>
          <EmptyState
            icon={<Radar />}
            title="Gerade kein Schnäppchen"
            text="Skinwatch vergleicht bei jedem Preisabruf alle Seiten. Schau später nochmal rein."
          />
        </Card>
      )}
      {wanted.length > 0 && <Deals title="Von deiner Kaufliste">{wanted.map(card)}</Deals>}
      {shown.length > 0 && <Deals title={wanted.length ? 'Alle anderen' : null}>{shown.map(card)}</Deals>}
      {others.length > limit && (
        <Button className="self-center" onClick={() => setLimit(limit + PAGE)}>
          Mehr anzeigen
        </Button>
      )}
      {doubtful.length > 0 && <Doubtful bargains={doubtful} openItem={openItem} />}
    </div>
  )
}

const Deals = ({ title, children }: { title: string | null; children: ReactNode }) => (
  <section aria-label={title ?? 'Schnäppchen'}>
    {title && <h3 className="label-mono mb-2.5">{title}</h3>}
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(15.5rem,1fr))] gap-3">
      <AnimatePresence initial={false}>{children}</AnimatePresence>
    </ul>
  </section>
)

function Deal({ bargain, index, openItem, onOffer, onAdd }: {
  bargain: Bargain
  index: number
  openItem: (name: string) => void
  onOffer: () => void
  onAdd: (done: () => void) => void
}) {
  const { item, offer, referenceCents, weekSales, wanted } = bargain
  const [added, setAdded] = useState(false)
  const gain = resaleGain(bargain)
  return (
    <motion.li
      layout="position"
      initial="hidden"
      animate="rest"
      exit={{ opacity: 0, scale: 0.94 }}
      whileHover="hover"
      variants={{ hidden: { opacity: 0, y: 12 }, rest: { opacity: 1, y: 0, transition: { delay: Math.min(index, 10) * 0.03 } } }}
      className="border-line bg-surface relative flex flex-col rounded-2xl border p-3 hover:border-idle"
    >
      <div className="relative h-28">
        <motion.span variants={{ rest: { scale: 1, y: 0 }, hover: { scale: 1.08, y: -3 } }} className="absolute inset-0 flex">
          <ItemImage src={item.imageUrl} size="large" className="size-full bg-transparent!" />
        </motion.span>
        <motion.span
          variants={{ hidden: { rotate: 20, scale: 0.4 }, rest: { rotate: -6, scale: 1 }, hover: { rotate: 5, scale: 1.08 } }}
          transition={SWING}
          className="bg-accent money absolute top-0 left-0 rounded-lg px-2 py-0.5 text-sm font-bold text-on-accent"
        >
          −{savedPercent(bargain)} %
        </motion.span>
        <span className="absolute top-0 right-0 z-10">
          {added && <Burst colors={SPARKS} reach={48} />}
          {wanted ? (
            <span title="Steht auf deiner Kaufliste" className="bg-accent/10 text-accent flex size-7 items-center justify-center rounded-full">
              <Check className="size-4" aria-label="Steht auf deiner Kaufliste" />
            </span>
          ) : (
            <IconButton label={`${item.name} auf die Kaufliste`} className="bg-raised" onClick={() => onAdd(() => setAdded(true))}>
              <Plus />
            </IconButton>
          )}
        </span>
      </div>
      <div className="mt-2">
        <button type="button" className={ROW_BUTTON} onClick={() => openItem(item.name)}>
          <ItemName item={item} />
        </button>
      </div>
      <div className="mt-2.5 flex items-end gap-2">
        <p className="money min-w-0 flex-1">
          <span className="text-lg leading-6 font-semibold">{formatMoney(offer.totalCents)}</span>{' '}
          <s className="text-dim text-xs">
            <span className="sr-only">statt </span>
            {formatMoney(referenceCents)}
          </s>
          <span className="text-soft block text-xs leading-4">spart {formatMoney(savedCents(bargain))}</span>
        </p>
        <Button className="relative z-10 px-3!" aria-label={`${item.name} bei ${offer.marketName} öffnen`} onClick={onOffer}>
          <MarketMark id={offer.marketId} name={offer.marketName} className="size-4!" />
          <ArrowUpRight className="size-3.5" aria-hidden />
        </Button>
      </div>
      <p className="text-dim money mt-1.5 text-[11px] leading-4">
        {formatCount(weekSales)} Verkäufe pro Woche · Preis {formatAgo(offer.fetchedAt)}
        {gain !== null && <span className="block">Weiterverkauf nach 7 Tagen: +{formatMoney(gain)}</span>}
      </p>
    </motion.li>
  )
}

const Doubtful = ({ bargains, openItem }: { bargains: Bargain[]; openItem: (name: string) => void }) => (
  <Rise role="region" aria-label="Bitte prüfen">
    <h3 className="mb-1 flex items-center gap-1.5 font-semibold">
      <CircleHelp className="text-warn size-4" aria-hidden /> Bitte prüfen
    </h3>
    <p className="text-dim mb-2.5 text-xs">Diese Preise sind so niedrig, dass oft etwas nicht stimmt.</p>
    <Card>
      <ul className="divide-line divide-y">
        {bargains.slice(0, PAGE).map(({ item, offer, referenceCents }) => (
          <li key={item.name} className="hover:bg-raised/60 relative flex items-center gap-3 px-4 py-2 first:rounded-t-2xl last:rounded-b-2xl">
            <ItemImage src={item.imageUrl} glow={item.rarityColor} className="h-10 w-13" />
            <span className="min-w-0 flex-1">
              <button type="button" className={ROW_BUTTON} onClick={() => openItem(item.name)}>
                <ItemName item={item} />
              </button>
            </span>
            <span className="money text-right">
              <span className="block font-medium">{formatMoney(offer.totalCents)}</span>
              <span className="text-dim flex items-center gap-1 text-[11px] leading-4">
                <MarketName id={offer.marketId} name={offer.marketName} />, sonst {formatMoney(referenceCents)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  </Rise>
)

const LoadingDeals = () => (
  <div role="status" aria-label="Schnäppchen werden gesucht" className="grid grid-cols-[repeat(auto-fill,minmax(15.5rem,1fr))] gap-3">
    {Array.from({ length: 6 }, (_, index) => (
      <Skeleton key={index} className="h-60 rounded-2xl" />
    ))}
  </div>
)
