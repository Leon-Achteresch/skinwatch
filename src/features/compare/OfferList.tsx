import { ArrowUpRight, TriangleAlert, Zap } from 'lucide-react'
import { motion } from 'motion/react'
import type { Comparison } from '@/bindings/Comparison'
import type { Offer } from '@/bindings/Offer'
import type { PriceWarning } from '@/bindings/PriceWarning'
import { Badge, MarketMark } from '@/components/ui/Display'
import { AnimatedMoney, OrderedRow } from '@/components/ui/Motion'
import { HasAccount } from '@/features/markets/Accounts'
import { formatAgo, formatCount, formatMoney, formatPayout, formatSignedMoney } from '@/lib/format'
import { isSerious, WARNING_TEXT, warningTone } from '@/lib/labels'
import { useRegistered } from '@/lib/queries'
import { rankOffers } from './ranking'

export type OfferMode = Extract<keyof Comparison, 'sell' | 'sellNow' | 'buy'>

const TEXTS: Record<OfferMode, { best: string; scale: string; price: string; supply: [one: string, many: string] }> = {
  sell: {
    best: 'Hier bekommst du am meisten',
    scale: 'Balken: so viel weniger bekommst du',
    price: 'Verkaufspreis',
    supply: ['Angebot', 'Angebote'],
  },
  sellNow: {
    best: 'Hier bekommst du sofort am meisten',
    scale: 'Balken: so viel weniger bekommst du',
    price: 'Kaufangebot',
    supply: ['Kaufangebot', 'Kaufangebote'],
  },
  buy: {
    best: 'Hier zahlst du am wenigsten',
    scale: 'Balken: so viel mehr zahlst du',
    price: 'Listenpreis',
    supply: ['Angebot', 'Angebote'],
  },
}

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
      {!realistic && `${price} ${formatMoney(priceCents)}, `}
      {feeCents ? `Gebühr ${formatMoney(feeCents)}` : 'keine Gebühr'} · {count === null ? 'Anzahl unbekannt' : `${formatCount(count)} ${supply[count === 1 ? 0 : 1]}`}
      {!warnings.includes('dayOldBid') && ` · ${formatAgo(fetchedAt)}`}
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
  if (!warnings.length) return null
  return (
    <span className="mt-1.5 flex flex-wrap gap-1">
      {warnings.map((warning) => (
        <Badge key={warning} tone={warningTone(warning)}>
          {isSerious(warning) && <TriangleAlert className="size-3" aria-hidden />}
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

function OfferRow({ offer, mode, onOpen, mine, bestCents, barShare }: OfferProps & { bestCents: number | undefined; barShare?: number }) {
  return (
    <motion.button
      type="button"
      onClick={() => onOpen(offer.url)}
      whileTap={{ scale: 0.985 }}
      className="group hover:bg-raised grid w-full grid-cols-[28px_1fr_auto] gap-x-2.5 px-2 py-2.5 text-left"
    >
      <MarketMark id={offer.marketId} name={offer.marketName} className="row-span-2 size-7" />
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium">{offer.marketName}</span>
        {mine && <HasAccount />}
        <InstantBadge offer={offer} mode={mode} />
        <ArrowUpRight className="text-dim size-3.5 shrink-0 opacity-0 group-hover:opacity-100 touch:opacity-100" aria-hidden />
      </span>
      <span className="money text-right text-[15px] font-semibold">
        <AnimatedMoney cents={offer.totalCents} format={formatPayout} />
      </span>
      <span className="text-dim money col-span-2 col-start-2 text-[11px] leading-4">
        <OfferDetails offer={offer} mode={mode} />
      </span>
      <span className="col-span-2 col-start-2 mt-1 flex items-center gap-2">
        {barShare !== undefined && (
          <motion.span
            aria-hidden
            data-bar
            className="h-1.5 shrink-0 rounded-r-[3px] bg-mute"
            initial={{ width: 'calc((100% - 84px) * 0)' }}
            animate={{ width: `calc((100% - 84px) * ${barShare})` }}
            transition={{ type: 'spring', visualDuration: 0.5, bounce: 0 }}
          />
        )}
        {bestCents !== undefined && (
          <span className="text-soft money text-xs whitespace-nowrap">
            {offer.totalCents === bestCents ? 'gleich gut' : formatSignedMoney(offer.totalCents - bestCents)}
            {offer.totalCents !== bestCents && barShare === undefined && ' zum besten Angebot'}
          </span>
        )}
      </span>
      <span className="col-span-2 col-start-2">
        <Warnings warnings={offer.warnings} />
      </span>
    </motion.button>
  )
}

function headline(offerCount: number, spreadCents: number) {
  if (offerCount === 1) return 'Nur eine Seite hat gerade einen verlässlichen Preis'
  if (spreadCents === 0) return 'Alle Seiten sind gleich gut'
  return `Bis zu ${formatMoney(spreadCents)} Unterschied zwischen den Seiten`
}

export function OfferList({ offers, mode, onOpen }: { offers: Offer[]; mode: OfferMode; onOpen: (url: string) => void }) {
  const registered = useRegistered()
  const { best, others, risky, spreadCents } = rankOffers(offers, mode === 'buy' ? 'buy' : 'sell')
  const isMine = ({ marketId }: Offer) => registered.has(marketId)
  const nextBest = best && !isMine(best) ? others.find(isMine) : undefined
  return (
    <div>
      <h3 className="text-[15px] font-semibold tracking-tight">
        {best ? headline(others.length + 1, spreadCents) : 'Gerade kein verlässliches Angebot'}
      </h3>
      <p className="text-soft mt-0.5 mb-3">Alle Beträge nach Gebühren.</p>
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
        <>
          <p className="label-mono mt-4 mb-1 px-2">{TEXTS[mode].scale}</p>
          <ol aria-label="Weitere Angebote" className="divide-line divide-y">
            {others.map((offer, index) => (
              <OrderedRow key={offerKey(offer)} index={index}>
                <OfferRow
                  offer={offer}
                  mode={mode}
                  onOpen={onOpen}
                  mine={isMine(offer)}
                  bestCents={best.totalCents}
                  barShare={spreadCents ? Math.abs(offer.totalCents - best.totalCents) / spreadCents : 0}
                />
              </OrderedRow>
            ))}
          </ol>
        </>
      )}
      {risky.length > 0 && (
        <>
          <h4 className="mt-4 px-2 font-semibold">Mit Vorsicht</h4>
          <p className="text-soft mb-1 px-2">{best ? 'Zählt oben nicht mit, der Hinweis sagt warum.' : 'Der Hinweis sagt jeweils warum.'}</p>
          <ol aria-label="Angebote mit Vorsicht" className="divide-line divide-y">
            {risky.map((offer, index) => (
              <OrderedRow key={offerKey(offer)} index={index + others.length}>
                <OfferRow offer={offer} mode={mode} onOpen={onOpen} mine={isMine(offer)} bestCents={best?.totalCents} />
              </OrderedRow>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}
