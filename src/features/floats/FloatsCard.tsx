import { CloudOff, KeyRound, SearchX, SlidersHorizontal } from 'lucide-react'
import { useInView } from 'motion/react'
import { type ReactNode, useId, useRef, useState } from 'react'
import type { FloatPiece } from '@/bindings/FloatPiece'
import type { FloatPieces } from '@/bindings/FloatPieces'
import type { MarketStatus } from '@/bindings/MarketStatus'
import { Button } from '@/components/ui/Button'
import { MoneyInput, Segmented, TextInput } from '@/components/ui/Controls'
import { NameTag } from '@/components/ui/Decor'
import { Badge, Card, EmptyState, ItemImage, MarketMark, Skeleton } from '@/components/ui/Display'
import { OrderedRow, Reveal } from '@/components/ui/Motion'
import { KeySection } from '@/features/markets/KeySection'
import { errorCode, errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatAgo, formatPayout } from '@/lib/format'
import { useFloatOffers, useFloatSales } from '@/lib/insights'
import { belongsToOwner, useAppState } from '@/lib/queries'
import { arrange, type Filter, filtersIn, NO_FILTER, ORDERS, parseFloatLimit, parsePattern, rarities } from './model'
import { Deal, exactFloat, FloatBar } from './parts'
import { PieceDialog } from './PieceDialog'

type Place = 'offers' | 'sold'

const PLACES: { value: Place; label: string }[] = [
  { value: 'offers', label: 'Angebote' },
  { value: 'sold', label: 'Zuletzt verkauft' },
]
const PAGE = 8
const MARKET = 'csfloat'
const SOON = { once: true, margin: '300px' } as const

interface Props {
  name: string
  onOpen: (url: string) => void
}

export function FloatsCard(props: Props) {
  const state = useAppState().data
  const market = state?.markets.find(({ info }) => info.id === MARKET)
  return market ? <Pieces {...props} market={market} isOwner={belongsToOwner(state)} /> : null
}

function Pieces({ name, onOpen, market, isOwner }: Props & { market: MarketStatus; isOwner: boolean }) {
  const { hasKey } = market
  const [chosen, setPlace] = useState<Place | null>(null)
  const [filter, setFilter] = useState<Filter>(NO_FILTER)
  const [filtering, setFiltering] = useState(false)
  const [viewing, setViewing] = useState<FloatPiece | null>(null)
  const filterId = useId()
  const card = useRef<HTMLElement>(null)
  const seen = useInView(card, SOON)
  const place = chosen ?? (hasKey ? 'offers' : 'sold')
  const offers = useFloatOffers({ name, ...filter }, seen && place === 'offers' && hasKey)
  const sales = useFloatSales(name, seen && place === 'sold')
  const asked = place === 'offers' ? offers : sales
  const count = filtersIn(filter)
  const patch = (change: Partial<Filter>) => setFilter({ ...filter, ...change })
  return (
    <Card className="min-w-0 p-4">
      <section ref={card} aria-label="Einzelne Exemplare auf CSFloat">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 className="flex flex-1 items-center gap-2 font-semibold whitespace-nowrap">
            <MarketMark id={MARKET} name="CSFloat" /> Einzelne Exemplare
          </h3>
          <div className="border-line rounded-full border">
            <Segmented label="Angebote oder Verkäufe" value={place} options={PLACES} onChange={setPlace} />
          </div>
        </div>
        {place === 'offers' && !hasKey ? (
          <MissingKey market={market} isOwner={isOwner} />
        ) : (
          <>
            <div className="scroll-row mt-3 flex items-center gap-1.5">
              <Button
                aria-expanded={filtering}
                aria-controls={filterId}
                className="px-3!"
                onClick={() => setFiltering(!filtering)}
              >
                <SlidersHorizontal className="size-3.5" aria-hidden /> Filter{count > 0 && ` (${count})`}
              </Button>
              <span className="shrink-0 whitespace-nowrap">
                <Segmented label="Sortierung" value={filter.order} options={ORDERS} onChange={(order) => patch({ order })} />
              </span>
            </div>
            <div id={filterId}>
              <Reveal show={filtering}>
                <div className="grid grid-cols-4 gap-2 pt-3 max-md:grid-cols-2">
                  <NumberFilter label="Float von" hint="0,15" value={filter.minFloat} parse={parseFloatLimit} onCommit={(minFloat) => patch({ minFloat })} />
                  <NumberFilter label="Float bis" hint="0,20" value={filter.maxFloat} parse={parseFloatLimit} onCommit={(maxFloat) => patch({ maxFloat })} />
                  <NumberFilter label="Muster" hint="0 bis 1000" value={filter.paintSeed} parse={parsePattern} onCommit={(paintSeed) => patch({ paintSeed })} />
                  <Labelled label="Höchstens">
                    <MoneyInput label="Höchstpreis" placeholder="Egal" cents={filter.maxPriceCents} onCommit={(maxPriceCents) => patch({ maxPriceCents })} />
                  </Labelled>
                </div>
              </Reveal>
            </div>
            {asked.isError ? (
              <div role="alert">
                <EmptyState icon={errorCode(asked.error) === 'key_refused' ? <KeyRound /> : <CloudOff />} title="CSFloat nicht geladen" text={errorMessage(asked.error)}>
                  <Button onClick={() => void asked.refetch()}>Erneut versuchen</Button>
                </EmptyState>
              </div>
            ) : asked.data ? (
              <Results
                key={`${place}-${JSON.stringify(filter)}`}
                found={asked.data}
                pieces={place === 'sold' ? arrange(asked.data.pieces, filter) : asked.data.pieces}
                place={place}
                busy={asked.isPlaceholderData}
                onView={setViewing}
                onReset={count > 0 ? () => setFilter({ ...NO_FILTER, order: filter.order }) : null}
              />
            ) : (
              <div role="status" aria-label="Exemplare werden geladen" className="mt-3 space-y-2">
                {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-15" />)}
              </div>
            )}
          </>
        )}
      </section>
      <PieceDialog piece={viewing} onOpen={onOpen} onClose={() => setViewing(null)} />
    </Card>
  )
}

function Results({ found, pieces, place, busy, onView, onReset }: {
  found: FloatPieces
  pieces: FloatPiece[]
  place: Place
  busy: boolean
  onView: (piece: FloatPiece) => void
  onReset: (() => void) | null
}) {
  const [limit, setLimit] = useState(PAGE)
  if (!pieces.length) {
    return (
      <EmptyState icon={<SearchX />} title="Nichts gefunden" text={onReset ? 'Kein Exemplar passt zu deinen Filtern.' : place === 'offers' ? 'Gerade bietet das niemand auf CSFloat an.' : 'CSFloat kennt keinen Verkauf davon.'}>
        {onReset && <Button onClick={onReset}>Filter löschen</Button>}
      </EmptyState>
    )
  }
  return (
    <>
      <ul className={cx('divide-line mt-2 divide-y transition-opacity', busy && 'opacity-50')}>
        {pieces.slice(0, limit).map((piece, index) => (
          <Row key={piece.id} piece={piece} index={index % PAGE} sold={place === 'sold'} onView={() => onView(piece)} />
        ))}
      </ul>
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-dim text-[11px]">
          {place === 'sold' && `Die letzten ${found.pieces.length} Verkäufe · `}Stand {formatAgo(found.loadedAt)}
        </p>
        {pieces.length > limit && <Button onClick={() => setLimit(limit + PAGE)}>Mehr zeigen</Button>}
      </div>
    </>
  )
}

function Row({ piece, index, sold, onView }: { piece: FloatPiece; index: number; sold: boolean; onView: () => void }) {
  const { floatValue, paintSeed, imageUrl, priceCents, nameTag, at, auction } = piece
  const ago = at === null ? null : formatAgo(at)
  const since = ago === 'gerade eben' ? 'gerade eingestellt' : `seit ${ago?.replace(/^vor /, '')}`
  const facts = [paintSeed !== null && `Muster ${paintSeed}`, ago && (sold ? `verkauft ${ago}` : since)]
  return (
    <OrderedRow index={index}>
      <button
        type="button"
        onClick={onView}
        aria-label={`Float ${exactFloat(floatValue)}, ${formatPayout(priceCents)}, ansehen`}
        className="hover:bg-raised/60 -mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2 text-left"
      >
        <ItemImage src={imageUrl} decor={piece} className="h-13 w-17" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="money font-mono text-[13px] font-medium">{exactFloat(floatValue)}</span>
            {nameTag && <NameTag text={nameTag} />}
          </span>
          <FloatBar value={floatValue} />
          <span className="text-dim money truncate text-[11px] leading-4">{facts.filter(Boolean).join(' · ')}</span>
          <span className="flex flex-wrap gap-1 empty:hidden">
            {auction && <Badge tone="warn">Auktion</Badge>}
            {rarities(piece).map((text) => <Badge key={text} tone="accent">{text}</Badge>)}
          </span>
        </span>
        <span className="money shrink-0 text-right">
          <span className="block font-semibold">{formatPayout(priceCents)}</span>
          <Deal piece={piece} />
        </span>
      </button>
    </OrderedRow>
  )
}

const MissingKey = ({ market, isOwner }: { market: MarketStatus; isOwner: boolean }) => (
  <EmptyState
    icon={<KeyRound />}
    title="Ein Schlüssel fehlt noch"
    text={
      isOwner
        ? 'CSFloat zeigt einzelne Angebote nur mit einem kostenlosen Schlüssel. Du findest ihn in deinem CSFloat-Profil unter „Developers“.'
        : 'CSFloat zeigt einzelne Angebote nur mit einem Schlüssel. Den kann der Betreiber von Skinwatch eintragen.'
    }
  >
    {isOwner && (
      <div className="border-line w-full max-w-md rounded-2xl border text-left">
        <KeySection market={market} />
      </div>
    )}
  </EmptyState>
)

const Labelled = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block min-w-0">
    <span className="text-dim mb-1 block text-[11px]">{label}</span>
    {children}
  </label>
)

function NumberFilter({ label, hint, value, parse, onCommit }: {
  label: string
  hint: string
  value: number | null
  parse: (text: string) => number | null
  onCommit: (value: number | null) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? value?.toLocaleString('de-DE', { maximumFractionDigits: 6, useGrouping: false }) ?? ''
  const parsed = parse(text)
  const invalid = Number.isNaN(parsed)
  return (
    <Labelled label={label}>
      <TextInput
        aria-invalid={invalid}
        inputMode="decimal"
        placeholder={hint}
        value={text}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        onBlur={() => {
          if (draft === null || invalid) return
          setDraft(null)
          if (parsed !== value) onCommit(parsed)
        }}
        className={cx('money', invalid && 'border-bad!')}
      />
    </Labelled>
  )
}
