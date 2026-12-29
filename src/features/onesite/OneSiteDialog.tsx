import { ArrowUpRight, Check, ChevronDown, CircleMinus, PackageCheck } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { SiteDeal } from '@/bindings/SiteDeal'
import type { SiteWish } from '@/bindings/SiteWish'
import { Button } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Controls'
import { EmptyState, ItemImage, MarketMark, Skeleton } from '@/components/ui/Display'
import { AnimatedMoney, ErrorText, OrderedRow, Reveal } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { skinParts } from '@/features/loadout/slots'
import { AccountsButton, HasAccount } from '@/features/markets/Accounts'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatMoney, formatPayout } from '@/lib/format'
import { useCommand, useSiteDeals, useStoredInventory } from '@/lib/queries'
import { canSell, factsOf, REASONS, wishesOf } from './model'

const SHOWN = 4

interface OneSiteProps {
  title: string
  buy: CatalogItem[]
  keep?: ReadonlySet<string>
  onClose: () => void
}

export const OneSiteDialog = ({ open, ...props }: OneSiteProps & { open: boolean }) => (
  <Dialog open={open} onClose={props.onClose} label={props.title} className="flex w-[860px] flex-col overflow-hidden!">
    <OneSite {...props} />
  </Dialog>
)

function OneSite({ title, buy, keep, onClose }: OneSiteProps) {
  const inventory = useStoredInventory()
  const [selling, setSelling] = useState<ReadonlySet<string>>(new Set())
  const [instantOnly, setInstantOnly] = useState(false)
  const [all, setAll] = useState(false)
  const sellable = useMemo(
    () => (inventory.data?.items ?? []).filter((owned) => canSell(owned) && !keep?.has(owned.item.name)).sort((a, b) => b.bestSellCents! - a.bestSellCents!),
    [inventory.data, keep],
  )
  const wanted = useMemo((): SiteWish[] => buy.map(({ name }) => ({ name, quantity: 1 })), [buy])
  const given = useMemo(() => wishesOf(sellable.filter(({ assetId }) => selling.has(assetId))), [sellable, selling])
  const deals = useSiteDeals(wanted, given, instantOnly, true)
  const toggle = (assetId: string) => {
    const next = new Set(selling)
    if (!next.delete(assetId)) next.add(assetId)
    setSelling(next)
  }
  const found = deals.data ?? []
  return (
    <>
      <DialogHeader title={title} onClose={onClose}>
        <AccountsButton short />
      </DialogHeader>
      <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[300px_minmax(0,1fr)] md:overflow-hidden">
        <div className="border-line space-y-5 p-4 md:overflow-y-auto md:border-r">
          {buy.length > 0 && (
            <section aria-label="Das willst du haben">
              <h3 className="label-mono mb-2">Das willst du haben</h3>
              <ul className="space-y-1">
                {buy.map((item) => (
                  <li key={item.name} className="flex items-center gap-2.5" title={item.name}>
                    <ItemImage src={item.imageUrl} glow={item.rarityColor} className="h-9 w-12" />
                    <SkinLine name={item.name} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-label="Das gibst du ab">
            <h3 className="label-mono mb-2">Das gibst du ab</h3>
            {sellable.length ? (
              <ul className="grid grid-cols-3 gap-1.5 max-md:grid-cols-4">
                {sellable.map((owned) => (
                  <Offered key={owned.assetId} owned={owned} active={selling.has(owned.assetId)} onClick={() => toggle(owned.assetId)} />
                ))}
              </ul>
            ) : (
              <p className="text-dim text-xs">Nichts Verkäufliches im Inventar.</p>
            )}
          </section>
          <label className="text-soft flex items-center gap-2 touch:min-h-11">
            <Toggle label="Nur sofort verkaufen" checked={instantOnly} onChange={setInstantOnly} />
            Nur sofort verkaufen
          </label>
        </div>
        <div className="p-4 md:overflow-y-auto">
          {deals.isError ? (
            <ErrorText className="text-alarm">{errorMessage(deals.error)}</ErrorText>
          ) : !wanted.length && !given.length ? (
            <EmptyState icon={<PackageCheck />} title="Tipp an, was weg soll" text="Dann siehst du, welche Seite dir am meisten bringt." />
          ) : deals.isPending ? (
            <div role="status" aria-label="Seiten werden verglichen" className="space-y-2">
              {Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-24 rounded-2xl!" />)}
            </div>
          ) : found.length ? (
            <>
              <ol aria-label="Seiten im Vergleich" className={cx('space-y-2', deals.isPlaceholderData && 'opacity-60')}>
                {found.slice(0, all ? undefined : SHOWN).map((deal, index) => (
                  <OrderedRow key={deal.marketId} index={index}>
                    <SiteCard deal={deal} best={index === 0} selling={given.length > 0} buying={wanted.length > 0} />
                  </OrderedRow>
                ))}
              </ol>
              {!all && found.length > SHOWN && (
                <Button className="mx-auto mt-3 flex!" onClick={() => setAll(true)}>
                  {found.length - SHOWN} weitere Seiten
                </Button>
              )}
            </>
          ) : (
            <EmptyState icon={<CircleMinus />} title="Keine Seite gefunden" text="Gerade hat keine Seite verlässliche Preise dafür." />
          )}
        </div>
      </div>
    </>
  )
}

function SkinLine({ name }: { name: string }) {
  const { title, subtitle, wear } = skinParts(name)
  return (
    <span className="min-w-0">
      <span className="block truncate font-medium">{title}</span>
      <span className="text-dim block truncate text-[11px] leading-4">{[subtitle, wear].filter(Boolean).join(' · ')}</span>
    </span>
  )
}

const Offered = ({ owned: { item, bestSellCents, stickers, nameTag }, active, onClick }: { owned: InventoryItem; active: boolean; onClick: () => void }) => (
  <li>
    <motion.button
      type="button"
      aria-pressed={active}
      aria-label={`${item.name} abgeben`}
      title={item.name}
      onClick={onClick}
      whileTap={{ scale: 0.94 }}
      className={cx('relative flex w-full flex-col items-center rounded-xl border p-1.5', active ? 'border-accent bg-accent/5' : 'border-line bg-canvas hover:border-idle')}
    >
      <ItemImage src={item.imageUrl} decor={{ stickers, nameTag }} className="h-10 w-full bg-transparent!" />
      <span className="money mt-1 text-[11px] leading-4">{formatPayout(bestSellCents!)}</span>
      <AnimatePresence>
        {active && (
          <motion.span
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0 }}
            className="bg-accent text-on-accent absolute -top-1 -right-1 flex size-4.5 items-center justify-center rounded-full"
          >
            <Check className="size-3" strokeWidth={3} aria-hidden />
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  </li>
)

function SiteCard({ deal, best, selling, buying }: { deal: SiteDeal; best: boolean; selling: boolean; buying: boolean }) {
  const [open, setOpen] = useState(best)
  const toast = useToast()
  const browse = useCommand('open_url')
  const { plan, marketId, marketName, registered } = deal
  const gets = plan.netCents >= 0
  return (
    <section aria-label={marketName} className={cx('rounded-2xl border', best ? 'border-accent/50 bg-accent/[0.03]' : 'border-line bg-canvas')}>
      <motion.button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full p-3.5 text-left">
        <span className="flex items-center gap-2.5">
          <MarketMark id={marketId} name={marketName} className="size-8" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold">{marketName}</span>
              {registered && <HasAccount />}
            </span>
            <span className="text-dim block text-[11px] leading-4">{gets ? (selling ? 'Du bekommst raus' : 'Kostet nichts') : selling ? 'Du zahlst noch dazu' : 'Du zahlst'}</span>
          </span>
          <span className={cx('money text-xl font-semibold tracking-tight', gets && selling && 'text-good')}>
            <AnimatedMoney cents={Math.abs(plan.netCents)} />
          </span>
          <motion.span aria-hidden animate={{ rotate: open ? 180 : 0 }} className="text-dim flex">
            <ChevronDown className="size-4" />
          </motion.span>
        </span>
        <span className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {factsOf(deal, selling, buying).map(({ good, text }) => (
            <span key={text} className={cx('flex items-center gap-1', good ? 'text-soft' : 'text-warn')}>
              {good ? <Check className="text-good size-3.5" aria-hidden /> : <CircleMinus className="size-3.5" aria-hidden />} {text}
            </span>
          ))}
        </span>
      </motion.button>
      <Reveal show={open}>
        <ul className="border-line mx-3.5 space-y-1 border-t py-2.5">
          {plan.steps.map((step) => (
            <li key={`${step.entryId}-${step.offer.instant}-${step.offer.priceCents}`} className="flex items-center gap-2.5">
              <ItemImage src={step.item.imageUrl} glow={step.item.rarityColor} className="h-8 w-11" />
              <SkinLine name={step.item.name} />
              <span className="ml-auto shrink-0 text-right">
                <span className="text-dim block text-[11px] leading-4">
                  {step.side === 'buy' ? 'Kaufen' : step.offer.instant ? 'Sofort verkaufen' : 'Einstellen'}
                </span>
                <span className="money block font-medium">
                  {step.side === 'buy' ? '−' : '+'}
                  {formatMoney(step.amountCents)}
                </span>
              </span>
              <motion.button
                type="button"
                aria-label={`${step.item.name} bei ${marketName} öffnen`}
                title="Seite öffnen"
                whileTap={{ scale: 0.86 }}
                onClick={() => browse.mutate({ url: step.offer.url }, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) })}
                className="bg-raised hover:bg-active flex size-8 shrink-0 items-center justify-center rounded-full touch:size-11"
              >
                <ArrowUpRight className="size-4" aria-hidden />
              </motion.button>
            </li>
          ))}
          {plan.unplaced.map(({ entryId, item, reason }) => (
            <li key={entryId} className="flex items-center gap-2.5 opacity-60">
              <ItemImage src={item.imageUrl} className="h-8 w-11 grayscale" />
              <SkinLine name={item.name} />
              <span className="text-warn ml-auto shrink-0 text-xs">{REASONS[reason]}</span>
            </li>
          ))}
        </ul>
        <p className="text-dim money px-3.5 pb-3 text-[11px] leading-4">
          Gebühren zusammen {formatMoney(plan.feesCents)}
          {plan.stuckCents > 0 && ` · ${formatMoney(plan.stuckCents)} bleiben als Guthaben dort`}
        </p>
      </Reveal>
    </section>
  )
}
