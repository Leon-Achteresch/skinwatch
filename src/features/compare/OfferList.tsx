import { ArrowUpRight, TriangleAlert, Zap } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import type { Comparison } from '@/bindings/Comparison'
import type { Offer } from '@/bindings/Offer'
import type { PriceWarning } from '@/bindings/PriceWarning'
import { Button } from '@/components/ui/Button'
import { Fold } from '@/components/ui/Details'
import { Badge, MarketMark } from '@/components/ui/Display'
import { AnimatedMoney, OrderedRow } from '@/components/ui/Motion'
import { HasAccount } from '@/features/markets/Accounts'
import { formatAgo, formatCount, formatMoney, formatPayout, formatSignedMoney } from '@/lib/format'
import { isSerious, WARNING_TEXT, warningTone } from '@/lib/labels'
import { useRegistered } from '@/lib/queries'
import { rankOffers } from './ranking'

export type OfferMode = Extract<keyof Comparison, 'sell' | 'sellNow' | 'buy'>

const TEXTS: Record<OfferMode, { best: string; price: string; supply: [one: string, many: string] }> = {
  sell: {
    best: 'Hier bekommst du am meisten',
    price: 'Verkaufspreis',
    supply: ['Angebot', 'Angebote'],
  },
  sellNow: {
    best: 'Hier bekommst du sofort am meisten',
    price: 'Kaufangebot',
    supply: ['Kaufangebot', 'Kaufangebote'],
  },
  buy: {
    best: 'Hier zahlst du am wenigsten',
    price: 'Listenpreis',
    supply: ['Angebot', 'Angebote'],
  },
}

const DATED_MS = 60 * 60_000
const isDated = (at: number) => Date.now() - at > DATED_MS

const offerKey = (offer: Offer) => `${offer.marketId}:${offer.instant}`

function OfferDetails({ offer, mode }: { offer: Offer; mode: OfferMode }) {
  const { askCents, priceCents, feeCents, count, fetchedAt, warnings } = offer
  const { price, supply } = TEXTS[mode]
  const realistic = mode === 'sell' && askCents !== null && askCents - priceCents > Math.max(1, askCents / 100)
  return (
    <>
      {realistic && (
        <span className="text-soft block">
          Günstigstes Angebot {formatMoney(askCents)}, realistisch {formatMoney(priceCents)}
        </span>
      )}
      {!realistic && <span className="sr-only">{`${price} ${formatMoney(priceCents)}, `}</span>}
      {feeCents ? `Gebühr ${formatMoney(feeCents)}` : 'keine Gebühr'} · {count === null ? 'Anzahl unbekannt' : `${formatCount(count)} ${supply[count === 1 ? 0 : 1]}`}
      {warnings.filter((warning) => !isSerious(warning)).map((warning) => ` · ${WARNING_TEXT[warning]}`)}
      {!warnings.includes('dayOldBid') && isDated(fetchedAt) && ` · ${formatAgo(fetchedAt)}`}
    </>
  )
}

function InstantBadge({ offer, mode }: { offer: Offer; mode: OfferMode }) {
  if (!offer.instant || mode === 'sellNow') return null
  return (
    <Badge>
      <Zap className="size-3" aria-hidden />
      {mode === 'buy' ? 'Sofortkauf' : 'Sofortverkauf'}
    </Badge>
  )
}

function Warnings({ warnings }: { warnings: PriceWarning[] }) {
  const serious = warnings.filter(isSerious)
  if (!serious.length) return null
  return (
    <span className="mt-1.5 flex flex-wrap gap-1">
      {serious.map((warning) => (
        <Badge key={warning} tone={warningTone(warning)}>
          <TriangleAlert className="size-3" aria-hidden />
          {WARNING_TEXT[warning]}
        </Badge>
      ))}
    </span>
  )
}

interface OfferProps {
  offer: Offer
  mode: OfferMode
  onOpen: (url: string) => void
  mine: boolean
}

function BestOffer({ offer, mode, onOpen, mine }: OfferProps) {
  return (
    <motion.button
      key={offerKey(offer)}
      type="button"
      onClick={() => onOpen(offer.url)}
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      whileTap={{ scale: 0.985 }}
      className="group border-line bg-raised hover:bg-active block w-full rounded-2xl border p-4 text-left"
    >
      <span className="text-accent block text-xs font-medium">{TEXTS[mode].best}</span>
      <span className="mt-2 flex items-center gap-2">
        <MarketMark id={offer.marketId} name={offer.marketName} className="size-7" />
        <span className="truncate text-sm font-semibold">{offer.marketName}</span>
        {mine && <HasAccount />}
        <InstantBadge offer={offer} mode={mode} />
      </span>
      <span className="mt-1 flex items-end justify-between gap-3 max-md:flex-wrap">
        <span className="text-[28px] leading-9 money font-semibold tracking-tight">
          <AnimatedMoney cents={offer.totalCents} format={formatPayout} />
        </span>
        <span className="mb-0.5 inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-primary pr-3 pl-4 font-medium text-on-primary group-hover:bg-primary-hover touch:h-11 max-md:mb-1 max-md:w-full max-md:justify-center">
          Seite öffnen
          <ArrowUpRight className="size-4" aria-hidden />
        </span>
      </span>
      <span className="text-dim money mt-1 block text-[11px] leading-4">
        <OfferDetails offer={offer} mode={mode} />
      </span>
      <Warnings warnings={offer.warnings} />
    </motion.button>
  )
}

function OfferRow({ offer, mode, onOpen, mine, bestCents }: OfferProps & { bestCents: number | undefined }) {
  const behind = bestCents === undefined ? null : offer.totalCents - bestCents
  return (
    <motion.button
      type="button"
      onClick={() => onOpen(offer.url)}
      whileTap={{ scale: 0.985 }}
      className="group hover:bg-raised grid w-full grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-xl px-2 py-2.5 text-left"
    >
      <MarketMark id={offer.marketId} name={offer.marketName} className="size-8! transition-transform group-hover:scale-108" />
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium">{offer.marketName}</span>
          {mine && <HasAccount />}
          {offer.instant && mode !== 'sellNow' && <Zap className="text-dim size-3 shrink-0" aria-label={mode === 'buy' ? 'Sofortkauf' : 'Sofortverkauf'} />}
          <ArrowUpRight className="text-dim size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 touch:opacity-100" aria-hidden />
        </span>
        <span className="text-dim money block text-[11px] leading-4">
          <OfferDetails offer={offer} mode={mode} />
        </span>
        <Warnings warnings={offer.warnings} />
      </span>
      <span className="money self-start text-right">
        <span className="block text-[15px] leading-5 font-semibold">
          <AnimatedMoney cents={offer.totalCents} format={formatPayout} />
        </span>
        {behind !== null && <span className="text-dim block text-[11px] leading-4">{behind === 0 ? 'gleich gut' : formatSignedMoney(behind)}</span>}
      </span>
    </motion.button>
  )
}

function headline(offerCount: number, spreadCents: number) {
  if (offerCount === 1) return 'Nur eine Seite hat gerade einen verlässlichen Preis'
  if (spreadCents === 0) return 'Alle Seiten sind gleich gut'
  return `Bis zu ${formatMoney(spreadCents)} Unterschied zwischen den Seiten`
}

const SHOWN = 5

export function OfferList({ offers, mode, onOpen }: { offers: Offer[]; mode: OfferMode; onOpen: (url: string) => void }) {
  const [showsAll, setShowsAll] = useState(false)
  const registered = useRegistered()
  const { best, others, risky, spreadCents } = rankOffers(offers, mode === 'buy' ? 'buy' : 'sell')
  const isMine = ({ marketId }: Offer) => registered.has(marketId)
  const nextBest = best && !isMine(best) ? others.find(isMine) : undefined
  const hidden = showsAll || others.length <= SHOWN + 1 ? 0 : others.length - SHOWN
  return (
    <div>
      <h3 className="text-[15px] font-semibold tracking-tight">
        {best ? headline(others.length + 1, spreadCents) : 'Gerade kein verlässliches Angebot'}
      </h3>
      <p className="text-dim mt-0.5 mb-3 text-xs">Alle Beträge nach Gebühren.</p>
      {best && <BestOffer offer={best} mode={mode} onOpen={onOpen} mine={isMine(best)} />}
      {best && nextBest && (
        <motion.button
          type="button"
          onClick={() => onOpen(nextBest.url)}
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          whileTap={{ scale: 0.985 }}
          className="border-accent/40 bg-accent/5 hover:border-accent mt-2 flex w-full items-center gap-2.5 rounded-2xl border p-3 text-left"
        >
          <MarketMark id={nextBest.marketId} name={nextBest.marketName} className="size-7" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate font-medium">{nextBest.marketName}</span>
              <HasAccount />
            </span>
            <span className="text-soft money block text-xs">
              {nextBest.totalCents === best.totalCents
                ? 'Genauso gut, und du bist schon angemeldet'
                : `Ohne neues Konto, ${formatMoney(Math.abs(nextBest.totalCents - best.totalCents))} ${mode === 'buy' ? 'teurer' : 'weniger'}`}
            </span>
          </span>
          <span className="money text-[15px] font-semibold">{formatPayout(nextBest.totalCents)}</span>
          <ArrowUpRight className="text-dim size-4 shrink-0" aria-hidden />
        </motion.button>
      )}
      {best && others.length > 0 && (
        <ol aria-label="Weitere Angebote" className="mt-2 -mx-2">
          {others.slice(0, others.length - hidden).map((offer, index) => (
            <OrderedRow key={offerKey(offer)} index={index < SHOWN ? index : index - SHOWN}>
              <OfferRow offer={offer} mode={mode} onOpen={onOpen} mine={isMine(offer)} bestCents={best.totalCents} />
            </OrderedRow>
          ))}
        </ol>
      )}
      {hidden > 0 && (
        <Button variant="ghost" className="mt-1 w-full" onClick={() => setShowsAll(true)}>
          {hidden} weitere zeigen
        </Button>
      )}
      {risky.length > 0 && (
        <Fold
          key={`${mode}-${!best}`}
          open={!best}
          className="border-line -mx-2 mt-2 border-t pt-2"
          label={
            <>
              <TriangleAlert className="text-warn size-4" aria-hidden /> Mit Vorsicht <span className="text-dim money">{risky.length}</span>
            </>
          }
        >
          <ol aria-label="Angebote mit Vorsicht">
            {risky.map((offer, index) => (
              <OrderedRow key={offerKey(offer)} index={index}>
                <OfferRow offer={offer} mode={mode} onOpen={onOpen} mine={isMine(offer)} bestCents={best?.totalCents} />
              </OrderedRow>
            ))}
          </ol>
        </Fold>
      )}
    </div>
  )
}
