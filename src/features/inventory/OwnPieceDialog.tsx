import { ArrowRight, ChevronLeft, ChevronRight, Lock, ReceiptText, Tag, TriangleAlert } from 'lucide-react'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { type ReactNode, useCallback, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { NameTag } from '@/components/ui/Decor'
import { Badge, ItemImage, MarketName } from '@/components/ui/Display'
import { Burst } from '@/components/ui/Effects'
import { Landing } from '@/components/ui/Flight'
import { AnimatedMoney, Reveal, Rise, Tick } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { patternOf } from '@/features/skin/pattern'
import { SkinStage } from '@/features/skin/SkinStage'
import { useWorthMore } from '@/features/skin/specimen'
import { SpecimenReceipt } from '@/features/skin/SpecimenReceipt'
import { WearScale } from '@/features/skin/WearScale'
import { decorOptions } from '@/features/tryon/model'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatCount, formatPayout, splitName } from '@/lib/format'
import { useAppState, useCommand, useEntries, useMarketIds, useSkin } from '@/lib/queries'
import { wearNamed } from '@/lib/skins'
import { gainOf } from './depot'
import { holdText, isAllListed, marketWarnings } from './model'
import { Gain, PaidInput } from './PaidInput'
import { useAddToSell } from './useAddToSell'

const EVERY_FLOAT = { minFloat: 0, maxFloat: 1 }
const STAGE_DELAY_MS = 650
const exact = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 4, maximumFractionDigits: 8 })

const SLIDE = {
  from: (step: number) => ({ opacity: 0, x: step * 90 }),
  here: { opacity: 1, x: 0 },
  gone: (step: number) => ({ opacity: 0, x: step * -90, transition: { duration: 0.16 } }),
}

interface PieceProps {
  items: InventoryItem[]
  stock: InventoryItem[]
  assetId: string | null
  onChange: (assetId: string | null) => void
  openItem: (name: string) => void
  onShowPlan: () => void
}

export function OwnPieceDialog({ items, assetId, onChange, ...props }: PieceProps) {
  const owned = items.find((candidate) => candidate.assetId === assetId)
  const missing = assetId !== null && !owned
  useEffect(() => {
    if (missing) onChange(null)
  }, [missing, onChange])
  return (
    <Dialog open={!!owned} onClose={() => onChange(null)} label={`Dein ${owned?.item.name ?? 'Skin'}`} className="w-[min(1040px,94vw)] md:overflow-hidden">
      {owned && <Details owned={owned} items={items} onChange={onChange} {...props} />}
    </Dialog>
  )
}

function Details({ owned, items, stock, onChange, openItem, onShowPlan }: Omit<PieceProps, 'assetId'> & { owned: InventoryItem }) {
  const { item, assetId } = owned
  const [step, setStep] = useState(0)
  const at = items.indexOf(owned)
  const go = (by: number) => {
    const next = items[at + by]
    if (!next) return
    setStep(by)
    onChange(next.assetId)
  }
  const isPresent = useIsPresent()
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!isPresent || event.defaultPrevented || event.target instanceof HTMLInputElement) return
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!by) return
    event.preventDefault()
    go(by)
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  const close = () => onChange(null)
  return (
    <div className="flex flex-col md:max-h-[88vh]">
      <DialogHeader title={<PieceTitle name={item.name} />} onClose={close}>
        {items.length > 1 && (
          <span className="flex items-center">
            <IconButton label="Vorheriger Skin" disabled={at <= 0} onClick={() => go(-1)}>
              <ChevronLeft />
            </IconButton>
            <span className="text-dim money text-[11px] max-md:hidden">
              {formatCount(at + 1)} / {formatCount(items.length)}
            </span>
            <IconButton label="Nächster Skin" disabled={at >= items.length - 1} onClick={() => go(1)}>
              <ChevronRight />
            </IconButton>
          </span>
        )}
      </DialogHeader>
      <div className="grid min-h-0 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Exhibit owned={owned} step={step} />
        <AnimatePresence initial={false} custom={step}>
          <motion.div key={assetId} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} className="border-line flex min-h-0 flex-col [grid-area:2/1] max-md:border-t md:h-[min(70vh,560px)] md:border-l md:[grid-area:1/2]">
            <Facts owned={owned} />
            <Actions
              owned={owned}
              stock={stock}
              onShowPlan={onShowPlan}
              onCompare={() => {
                close()
                openItem(item.name)
              }}
            />
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  )
}

function PieceTitle({ name }: { name: string }) {
  const { title, subtitle } = splitName(name)
  return (
    <>
      <span className="sr-only">{name}</span>
      <span aria-hidden>
        {title} <span className="text-dim ml-1 font-normal">{subtitle}</span>
      </span>
    </>
  )
}

type View = 'solid' | 'photo'
const VIEWS: { value: View; label: string }[] = [
  { value: 'solid', label: '3D' },
  { value: 'photo', label: 'Bild' },
]

function Exhibit({ owned, step }: { owned: InventoryItem; step: number }) {
  const { item, assetId, floatValue, paintSeed } = owned
  const [view, setView] = useState<View>('solid')
  const [failed, setFailed] = useState<string | null>(null)
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const wait = setTimeout(() => setSettled(true), STAGE_DELAY_MS)
    return () => clearTimeout(wait)
  }, [])
  const homeOf = useRef(assetId)
  useEffect(() => {
    homeOf.current = assetId
  })
  const home = useCallback(() => [...document.querySelectorAll(`[data-piece="${CSS.escape(homeOf.current)}"]`)].at(-1), [])
  const isSolid = floatValue !== null && failed !== item.name
  const picture = <ItemImage src={item.imageUrl} size="full" decor={owned} className="mx-auto size-full max-w-3xl bg-transparent! [&>img]:p-8 max-md:[&>img]:p-4" />
  return (
    <div className="bg-canvas relative isolate h-[34vh] min-h-56 overflow-hidden md:h-[min(70vh,560px)]">
      <motion.span
        key={item.rarityColor}
        aria-hidden
        initial={{ opacity: 0 }}
        animate={{ opacity: 0.2 }}
        transition={{ duration: 0.6 }}
        style={{ color: item.rarityColor ?? undefined }}
        className="absolute inset-0 -z-10 [background:radial-gradient(70%_60%_at_50%_65%,currentColor,transparent)]"
      />
      <Landing home={home} className="size-full">
        <AnimatePresence initial={false} custom={step}>
          <motion.div key={assetId} custom={step} variants={SLIDE} initial="from" animate="here" exit="gone" className="absolute inset-0">
            {isSolid && settled && view === 'solid' ? (
              <SkinStage
                name={item.name}
                options={{ float: String(floatValue), seed: String(paintSeed ?? 1), ...decorOptions(owned) }}
                label={`${item.name} in 3D, drehen mit A und D`}
                picture={picture}
                onError={() => setFailed(item.name)}
                className="size-full"
              />
            ) : (
              picture
            )}
          </motion.div>
        </AnimatePresence>
      </Landing>
      {isSolid && settled && (
        <Rise className="absolute top-3 right-3">
          <Segmented label="Ansicht des Skins" value={view} options={VIEWS} onChange={setView} />
        </Rise>
      )}
    </div>
  )
}

const Block = ({ index, label, aside, children }: { index: number; label: string; aside?: ReactNode; children: ReactNode }) => (
  <Rise index={index * 2 + 3} role="group" aria-label={label} className="px-5 py-3.5 max-md:px-4">
    <p className="text-dim mb-1 flex items-center gap-2 text-[11px] leading-4">
      <span className="flex-1">{label}</span>
      {aside}
    </p>
    {children}
  </Rise>
)

function Facts({ owned }: { owned: InventoryItem }) {
  const { item, quantity, marketable, floatValue, paintSeed, stickers, charm, nameTag } = owned
  const { minFloat, maxFloat } = useSkin(item.name).data?.details ?? EVERY_FLOAT
  const { title } = splitName(item.name)
  const wear = wearNamed(item.name.match(/\(([^()]+)\)$/)?.[1] ?? null)
  const hold = holdText(owned)
  return (
    <div className="divide-line min-h-0 flex-1 divide-y overflow-y-auto">
      <Block index={0} label="Bester Verkauf">
        <Worth owned={owned} />
        {hold && (
          <p className="text-warn mt-2 flex items-center gap-1.5 text-xs">
            <Lock className="size-3.5" aria-hidden /> {hold}
          </p>
        )}
      </Block>
      {floatValue !== null && (
        <Block index={1} label="Float" aside={wear?.german}>
          <p className="mb-3 flex flex-wrap items-center gap-2">
            <span className="money text-[15px] font-semibold select-text">{exact.format(floatValue)}</span>
            {paintSeed !== null && <Badge title={patternOf(title).text}>Muster {paintSeed}</Badge>}
            {patternOf(title).matters && <Badge tone="accent">Muster zählt für den Preis</Badge>}
          </p>
          <WearScale limits={{ minFloat, maxFloat }} wear={wear?.name ?? null} marks={[{ id: owned.assetId, value: floatValue }]} />
        </Block>
      )}
      {(stickers.length > 0 || charm || nameTag) && (
        <Block index={2} label="Darauf">
          <Extras owned={owned} />
        </Block>
      )}
      {marketable && (
        <Block index={3} label={quantity > 1 ? 'Bezahlt, je Stück' : 'Bezahlt'}>
          <Paid owned={owned} />
        </Block>
      )}
      {marketable && floatValue !== null && <Check owned={owned} />}
    </div>
  )
}

function Worth({ owned }: { owned: InventoryItem }) {
  const { marketable, bestSellCents, bestSellMarket, patientSellCents, patientSellMarket, instantSellCents, quantity } = owned
  const ids = useMarketIds()
  const warning = marketWarnings(useAppState().data?.markets ?? []).get(bestSellMarket ?? '')
  if (!marketable) return <p className="text-soft text-[15px]">Nicht verkaufbar</p>
  if (bestSellCents === null) return <p className="text-soft text-[15px]">Preis unbekannt</p>
  const others = [
    { label: 'Mit Geduld', cents: patientSellCents, market: patientSellMarket },
    { label: 'Sofort', cents: instantSellCents, market: null },
  ].flatMap(({ cents, ...rest }) => (cents ? [{ ...rest, cents }] : []))
  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-2.5">
        <span className="money text-3xl leading-9 font-semibold tracking-tight">{bestSellCents ? <AnimatedMoney cents={bestSellCents} rolls /> : formatPayout(0)}</span>
        {quantity > 1 && <span className="text-dim money text-xs">je Stück, du hast {formatCount(quantity)}</span>}
      </p>
      {bestSellMarket && (
        <p className="text-soft mt-0.5 text-xs">
          <MarketName id={ids.get(bestSellMarket)} name={bestSellMarket} /> <span className="text-dim">nach Gebühren</span>
        </p>
      )}
      {warning && (
        <p className="text-warn mt-1.5 flex items-center gap-1.5 text-xs">
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden /> {warning}
        </p>
      )}
      {others.length > 0 && (
        <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
          {others.map(({ label, cents, market }) => (
            <div key={label}>
              <dt className="text-dim text-[11px] leading-4">{label}</dt>
              <dd className="money font-medium">
                {formatPayout(cents)}
                {market && <span className="text-dim font-normal"> · {market}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}

function Extras({ owned: { stickers, charm, charmImageUrl, nameTag } }: { owned: InventoryItem }) {
  const shown = [
    ...stickers.map(({ name, imageUrl, scraped }) => ({ name, imageUrl, note: scraped ? 'verkratzt' : null })),
    ...(charm ? [{ name: charm, imageUrl: charmImageUrl, note: 'Anhänger' }] : []),
  ]
  return (
    <div className="space-y-2.5">
      {nameTag && <NameTag text={nameTag} className="text-xs! leading-5!" />}
      {shown.length > 0 && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(68px,1fr))] gap-2">
          {shown.map(({ name, imageUrl, note }, index) => (
            <motion.li
              key={index}
              title={name}
              initial={{ opacity: 0, scale: 1.4, rotate: 10 }}
              animate={{ opacity: 1, scale: 1, rotate: 0, transition: { type: 'spring', visualDuration: 0.32, bounce: 0.35, delay: 0.25 + index * 0.06 } }}
              className="min-w-0 text-center"
            >
              <span className="bg-raised flex h-14 items-center justify-center rounded-xl">
                {imageUrl ? <img src={imageUrl} alt="" draggable={false} className="h-12 object-contain" /> : <Tag className="text-dim size-4" aria-hidden />}
              </span>
              <span className="mt-1 block truncate text-[11px] leading-4">{name.replace(/^(Sticker|Charm|Souvenir Charm) \| /, '')}</span>
              {note && <span className="text-dim block text-[10px] leading-3">{note}</span>}
            </motion.li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Paid({ owned }: { owned: InventoryItem }) {
  const gain = gainOf(owned)
  const [before, setBefore] = useState(gain)
  const [cheers, setCheers] = useState(0)
  if (before !== gain) {
    setBefore(gain)
    if (gain !== null && gain > 0) setCheers(cheers + 1)
  }
  return (
    <div className="flex items-center gap-4">
      <div className="w-32">
        <PaidInput owned={owned} />
      </div>
      <span className="relative text-[15px]">
        <Gain owned={owned} />
        {cheers > 0 && <Burst key={cheers} reach={48} />}
      </span>
      {gain === null && <span className="text-dim text-xs">Dann siehst du deinen Gewinn.</span>}
    </div>
  )
}

function Check({ owned }: { owned: InventoryItem }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const isSpecial = useWorthMore(owned)
  const openUrl = useCommand('open_url')
  return (
    <div className="px-5 py-3.5 max-md:px-4">
      <Button variant="ghost" className="-ml-3 px-3!" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <ReceiptText className="size-3.5" aria-hidden /> {open ? 'Zuklappen' : 'Wert prüfen'}
        {isSpecial && !open && <Badge tone="accent">Vermutlich mehr wert</Badge>}
      </Button>
      <Reveal show={open}>
        <div id={id} className="pt-2.5">
          <SpecimenReceipt owned={owned} onOpen={(url) => openUrl.mutate({ url })} />
        </div>
      </Reveal>
    </div>
  )
}

function Actions({ owned, stock, onShowPlan, onCompare }: { owned: InventoryItem; stock: InventoryItem[]; onShowPlan: () => void; onCompare: () => void }) {
  const { assetId, item, quantity, marketable } = owned
  const add = useAddToSell(stock)
  const toast = useToast()
  const entries = useEntries().data ?? []
  const listed = isAllListed(stock, entries, item.name)
  const hasOther = entries.some((entry) => entry.side === 'sell' && entry.inPlan && entry.item.name === item.name)
  const failed = (text: string) => toast({ tone: 'error', text })
  const sell = () =>
    add.mutate(new Map([[assetId, quantity]]), {
      onError: (error) => failed(errorMessage(error)),
      onSuccess: ({ added, failed: refused, reason }) =>
        refused ? failed(reason) : toast({ tone: 'info', text: `${formatCount(added)} Stück im Verkauf`, action: { label: 'Zum Plan', run: onShowPlan } }),
    })
  if (!marketable) return null
  return (
    <div className="border-line bg-surface sticky bottom-0 flex gap-2 border-t p-3 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <Button variant={listed ? 'secondary' : 'primary'} className={cx('relative h-10! flex-1 touch:h-12!', listed && 'text-accent!')} busy={add.isPending} onClick={listed ? onShowPlan : sell}>
        {listed ? (
          <>
            <Tick /> Im Verkauf
          </>
        ) : (
          <>
            <Tag className="size-3.5" aria-hidden /> {hasOther ? 'Auch verkaufen' : 'Verkaufen'}
          </>
        )}
        {add.isSuccess && listed && <Burst reach={70} />}
      </Button>
      <Button className="h-10! flex-1 touch:h-12!" onClick={onCompare}>
        Alle Preise <ArrowRight className="size-3.5" aria-hidden />
      </Button>
    </div>
  )
}
