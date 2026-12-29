import { ArrowUpRight, Ban, Check, CloudOff, Maximize2, Rotate3d, SearchX, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import type { Side } from '@/bindings/Side'
import type { SkinVariant } from '@/bindings/SkinVariant'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Badge, Card, EmptyState, ItemImage, MarketMark, MarketName, PriceRange, Skeleton } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { isCase } from '@/features/cases/model'
import { OfferList, type OfferMode } from '@/features/compare/OfferList'
import { PriceHistory } from '@/features/compare/PriceHistory'
import { marketsByRelevance, rangeOf } from '@/features/compare/ranking'
import { rarityName } from '@/features/compare/rarity'
import { ContractDialog } from '@/features/contract/ContractDialog'
import { FloatsCard } from '@/features/floats/FloatsCard'
import { rememberItem } from '@/features/search/recent'
import { ownPiece, type Piece, pieceOf } from '@/features/tryon/model'
import { call, errorCode, errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { splitName } from '@/lib/format'
import { useCases, useInsight } from '@/lib/insights'
import { openLayer } from '@/lib/navigation'
import { belongsToOwner, useAppState, useCommand, useComparison, useEntries, useSkin, useStoredInventory } from '@/lib/queries'
import { ImageViewer } from './ImageViewer'
import { CaseCard } from './CaseCard'
import { EditionPicker, PhasePicker, WearPicker } from './Pickers'
import { SavingTips } from './SavingTips'
import { ShareButton } from './ShareButton'
import { SignalCard } from './SignalCard'
import { OriginCard, OwnedCard, WearCard } from './SkinFacts'
import { useWorthMore } from './specimen'
import { isBuildable } from './tips'

const SIDES = {
  buy: { title: 'Kaufen', best: 'Am günstigsten auf', add: 'Ich will das kaufen', listed: 'Du willst das kaufen', remove: 'Nicht mehr kaufen' },
  sell: { title: 'Verkaufen', best: 'Am meisten auf', add: 'Ich verkaufe das', listed: 'Du verkaufst das', remove: 'Nicht mehr verkaufen' },
}

interface Notice {
  text: string
  undo?: WatchEntry
}

export function SkinPage({ name: opened, onClose }: { name: string; onClose: () => void }) {
  const [opener] = useState(() => document.activeElement)
  const [name, setName] = useState(opened)
  const [chosen, setChosen] = useState<Side | null>(null)
  const [chosenMode, setSellMode] = useState<Exclude<OfferMode, 'buy'> | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [viewing, setViewing] = useState<Piece | null>(null)
  const [building, setBuilding] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const skin = useSkin(name)
  const comparison = useComparison(name)
  const insight = useInsight(name)
  const caseValue = useCases(isCase(name)).data?.find(({ item }) => item.name === name)
  const entries = useEntries()
  const state = useAppState()
  const inventory = useStoredInventory()
  const add = useCommand('add_entry')
  const remove = useCommand('remove_entry')
  const refresh = useCommand('refresh_prices')
  const openUrl = useCommand('open_url')

  useEffect(() => void call('open_item', { name }).catch(() => {}), [name])
  const latestClose = useRef(onClose)
  useEffect(() => {
    latestClose.current = onClose
  })
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('dialog')) return
      latestClose.current()
    }
    window.addEventListener('keydown', onKeyDown)
    const closeLayer = openLayer(() => latestClose.current())
    return () => {
      closeLayer()
      window.removeEventListener('keydown', onKeyDown)
      if (document.activeElement === document.body && opener instanceof HTMLElement) opener.focus({ preventScroll: true })
    }
  }, [opener])

  const { data } = comparison
  const variants = skin.data?.variants ?? []
  const found = variants.find((variant) => variant.item.name === name)
  const ownedHere = inventory.data?.items.filter(({ item }) => item.name === name) ?? []
  const ownedAll = inventory.data?.items.filter(({ item }) => variants.some((variant) => variant.item.name === item.name)) ?? []
  const owned = ownedAll.length ? ownedAll : ownedHere
  const ownCopy = ownedHere.find(({ floatValue }) => floatValue !== null)
  const isSpecial = useWorthMore(ownCopy)
  const item = found?.item ?? data?.item ?? ownedHere[0]?.item ?? { name, imageUrl: null, category: null, rarityColor: null }
  useEffect(() => {
    if (item.imageUrl) rememberItem(item)
  }, [item.name, item.imageUrl])
  const current: SkinVariant = found ?? { item, wear: null, edition: 'normal', phase: null, buy: null }
  const siblings = variants.filter(({ edition, phase }) => edition === current.edition && phase === current.phase)
  const solid = Boolean(skin.data?.details) || item.category === 'Messer'

  const entryFor = (side: Side) => entries.data?.find((entry) => entry.side === side && entry.item.name === name)
  const side = chosen ?? (entryFor('sell') && !entryFor('buy') ? 'sell' : 'buy')
  const ranges = data && { buy: rangeOf(data, 'buy'), sell: rangeOf(data, 'sell') }
  const sellMode = chosenMode ?? (ranges?.sell && data?.sellNow.includes(ranges.sell.best) ? 'sellNow' : 'sell')
  const mode = side === 'buy' ? 'buy' : sellMode
  const entry = entryFor(side)
  const showError = (error: unknown) => setNotice({ text: errorMessage(error) })
  const select = (next: string) => {
    setNotice(null)
    setName(next)
  }
  const view = (piece: Piece) => {
    setViewing(piece)
    if (piece.name !== name) select(piece.name)
  }
  const addEntry = (target: Side, quantity = 1, targetCents: number | null = null) => {
    setNotice(null)
    setChosen(target)
    add.mutate({ entry: { side: target, name, quantity, targetCents } }, { onError: showError })
  }
  const removeEntry = (listed: WatchEntry) => {
    setNotice(null)
    remove.mutate({ id: listed.id }, { onSuccess: () => setNotice({ text: 'Von deiner Liste entfernt.', undo: listed }), onError: showError })
  }
  const take = (next: string) => {
    const listed = entryFor('buy')
    if (!listed) return
    const entry = { side: 'buy' as const, name: next, quantity: listed.quantity, targetCents: null }
    const onSuccess = () => {
      remove.mutate({ id: listed.id }, { onError: showError })
      setName(next)
      setNotice({ text: 'Auf deiner Liste ausgetauscht.' })
    }
    setNotice(null)
    add.mutate({ entry }, { onSuccess, onError: showError })
  }
  const open = (url: string) => {
    setNotice(null)
    openUrl.mutate({ url }, { onError: showError })
  }

  const unsellable = data
    ? ![data.sell, data.sellNow, data.buy, data.links].some((list) => list.length)
    : errorCode(comparison.error) === 'not_found' && !ownedHere.some(({ marketable }) => marketable)
  const { title, subtitle } = splitName(name)
  const finish = current.phase ? title.replace(` ${current.phase}`, '') : title
  const rarity = rarityName(item)
  const nameOf = (id: string) => state.data?.markets.find(({ info }) => info.id === id)?.info.name ?? id
  const loading = comparison.isPending && !data

  return (
    <motion.section
      layoutScroll
      aria-label={`Skin ${name}`}
      initial={{ opacity: 0, x: 32 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 32 }}
      className="bg-canvas @container absolute inset-0 z-10 overflow-y-auto"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-4 p-5 max-md:p-4">
        <div className="grid gap-5 @2xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] @4xl:gap-7">
          <motion.button
            type="button"
            aria-label={solid ? 'In 3D drehen' : 'Bild groß ansehen'}
            onClick={() => view(ownCopy ? ownPiece(ownCopy) : pieceOf(name))}
            whileHover="hover"
            whileTap={{ scale: 0.99 }}
            className="border-line bg-surface relative aspect-[4/3] w-full self-start overflow-hidden rounded-2xl border max-md:aspect-[3/2]"
          >
            <AnimatePresence initial={false}>
              <motion.span
                key={item.imageUrl}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                variants={{ hover: { scale: 1.04 } }}
                className="absolute inset-0 flex"
              >
                {skin.isPending && comparison.isPending ? (
                  <Skeleton className="size-full rounded-none!" />
                ) : (
                  <ItemImage src={item.imageUrl} size="full" decor={ownCopy} className="size-full rounded-none! bg-transparent! [&>img]:p-5" />
                )}
              </motion.span>
            </AnimatePresence>
            {item.rarityColor && (
              <motion.span
                aria-hidden
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ type: 'spring', visualDuration: 0.5, bounce: 0, delay: 0.15 }}
                className="absolute inset-x-0 bottom-0 h-0.5"
                style={{ backgroundColor: item.rarityColor }}
              />
            )}
            <span
              aria-hidden
              className="bg-raised text-soft absolute right-3 bottom-3 flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-full text-xs font-medium has-[:nth-child(2)]:px-3"
            >
              {solid ? <><Rotate3d className="size-4" /> <span>3D</span></> : <Maximize2 className="size-3.5" />}
            </span>
          </motion.button>

          <div className="flex min-w-0 flex-col gap-4">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-soft">{subtitle ?? item.category}</p>
                  <h2
                    ref={heading}
                    tabIndex={-1}
                    title={name}
                    className="text-[26px] leading-8 font-semibold tracking-tight outline-none select-text max-md:text-[22px] max-md:leading-7"
                  >
                    {finish}
                  </h2>
                </div>
                <ShareButton name={name} />
              </div>
              <p className="mt-2 flex flex-wrap gap-1.5">
                {rarity && (
                  <Badge>
                    <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: item.rarityColor ?? undefined }} />
                    {rarity}
                  </Badge>
                )}
                {subtitle && item.category && <Badge>{item.category}</Badge>}
                {owned.length > 0 && <Badge tone="accent">In deinem Inventar</Badge>}
              </p>
            </div>
            {variants.length > 1 && (
              <div className="space-y-3">
                <EditionPicker variants={variants} current={current} onSelect={select} />
                <PhasePicker variants={variants} current={current} onSelect={select} />
                <WearPicker variants={variants} current={current} onSelect={select} />
              </div>
            )}
            {!unsellable && (
              <>
                <div role="radiogroup" aria-label="Was hast du vor?" className="grid grid-cols-2 gap-2 max-[359px]:grid-cols-1">
                  {(['buy', 'sell'] as const).map((target) => {
                    const range = ranges?.[target]
                    const active = target === side
                    return (
                      <motion.button
                        key={target}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setChosen(target)}
                        whileTap={{ scale: 0.98 }}
                        className={cx(
                          'flex min-w-0 flex-col items-start rounded-2xl border p-3 text-left',
                          active ? 'border-accent/60 bg-accent/5' : 'border-line bg-surface hover:bg-raised',
                        )}
                      >
                        <span className={cx('flex w-full items-center text-xs font-medium', active ? 'text-accent' : 'text-soft')}>
                          <span className="flex-1">{SIDES[target].title}</span>
                          {entryFor(target) && <Check className="size-3.5" aria-label="steht auf deiner Liste" />}
                        </span>
                        {loading ? (
                          <Skeleton className="mt-1.5 h-10 w-full" />
                        ) : range ? (
                          <>
                            <span className="money mt-1 text-[15px] leading-5 font-semibold">
                              <PriceRange lowCents={range.lowCents} highCents={range.highCents} />
                            </span>
                            <span className="text-dim mt-0.5 flex max-w-full flex-wrap items-center gap-x-1 text-[11px] leading-4">
                              {SIDES[target].best} <MarketName id={range.best.marketId} name={range.best.marketName} />
                            </span>
                          </>
                        ) : (
                          <span className="text-dim mt-1">Kein Preis bekannt</span>
                        )}
                      </motion.button>
                    )
                  })}
                </div>
                {insight.data && (
                  <Rise>
                    <SignalCard signal={insight.data.signal} side={side} isSpecial={isSpecial} />
                  </Rise>
                )}
                {entry ? (
                  <Rise key={entry.id} className="bg-accent/10 text-accent flex h-10 items-center gap-2 rounded-full pr-1 pl-4 font-medium touch:h-12">
                    <Check className="size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{SIDES[side].listed}</span>
                    <IconButton label={SIDES[side].remove} disabled={remove.isPending} onClick={() => removeEntry(entry)}>
                      <X />
                    </IconButton>
                  </Rise>
                ) : (
                  <Button
                    variant="primary"
                    className="h-10! w-full touch:h-12!"
                    busy={add.isPending}
                    disabled={!entries.data || comparison.isPending}
                    onClick={() => addEntry(side)}
                  >
                    {SIDES[side].add}
                  </Button>
                )}
              </>
            )}
            {entries.isError && (
              <p role="alert" className="text-soft flex items-center gap-2">
                <span className="min-w-0 flex-1">Deine Liste wurde nicht geladen.</span>
                <Button variant="ghost" onClick={() => void entries.refetch()}>
                  Erneut versuchen
                </Button>
              </p>
            )}
            <div role="status" className="empty:hidden">
              {notice && (
                <Rise key={notice.text} className="text-soft flex min-h-8 items-center gap-2">
                  <span className="min-w-0 flex-1">{notice.text}</span>
                  {notice.undo && (
                    <Button variant="ghost" onClick={() => notice.undo && addEntry(notice.undo.side, notice.undo.quantity, notice.undo.targetCents)}>
                      Rückgängig
                    </Button>
                  )}
                </Rise>
              )}
            </div>
          </div>
        </div>

        <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex min-w-0 flex-col gap-4">
            {caseValue && <CaseCard value={caseValue} />}
            {side === 'buy' && !unsellable && (
              <SavingTips
                insight={insight.data}
                name={name}
                buildable={isBuildable(name, skin.isPlaceholderData ? null : skin.data?.details)}
                onSelect={select}
                onTake={entryFor('buy') ? take : null}
                onOpen={open}
                onBuild={() => setBuilding(true)}
              />
            )}
            <Card className="min-w-0 p-4">
              {unsellable ? (
                <EmptyState icon={<Ban />} title="Nicht verkaufbar" text="Für diesen Gegenstand gibt es keinen Markt." />
              ) : (
                <section aria-label="Angebote">
                  {side === 'sell' && (
                    <Rise className="border-line mb-4 inline-flex rounded-full border">
                      <Segmented
                        label="Wie schnell verkaufen?"
                        value={sellMode}
                        onChange={setSellMode}
                        options={[
                          { value: 'sell', label: 'Warten' },
                          { value: 'sellNow', label: 'Sofort verkaufen' },
                        ]}
                      />
                    </Rise>
                  )}
                  {data ? (
                    data[mode].length > 0 ? (
                      <OfferList offers={data[mode]} mode={mode} onOpen={open} />
                    ) : mode === 'sellNow' ? (
                      <EmptyState
                        icon={<SearchX />}
                        title="Keine Kaufangebote bekannt"
                        text="Skinwatch kennt gerade niemanden, der diesen Skin sofort kauft."
                      >
                        <Button onClick={() => setSellMode('sell')}>Preise mit Warten zeigen</Button>
                      </EmptyState>
                    ) : (
                      <EmptyState
                        icon={<SearchX />}
                        title={side === 'sell' ? 'Kein Verkaufspreis bekannt' : 'Kein Kaufpreis bekannt'}
                        text="Keine deiner Seiten hat gerade einen Preis für diesen Skin."
                      >
                        {belongsToOwner(state.data) && (
                          <Button busy={refresh.isPending || state.data?.refreshing} onClick={() => refresh.mutate(undefined, { onError: showError })}>
                            Preise neu laden
                          </Button>
                        )}
                      </EmptyState>
                    )
                  ) : comparison.isError ? (
                    <div role="alert">
                      <EmptyState icon={<CloudOff />} title="Vergleich nicht geladen" text={errorMessage(comparison.error)}>
                        <Button onClick={() => void comparison.refetch()}>Erneut versuchen</Button>
                      </EmptyState>
                    </div>
                  ) : (
                    <OffersSkeleton />
                  )}
                </section>
              )}
            </Card>
            {solid && !unsellable && <FloatsCard key={name} name={name} onOpen={open} />}
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            {owned.length > 0 && <OwnedCard owned={owned} onView={solid ? view : null} onOpen={open} />}
            {skin.data?.details && <WearCard details={skin.data.details} current={current} title={title} owned={owned} />}
            {data && !unsellable && (
              <Card className="p-4">
                <PriceHistory key={name} name={name} relevance={marketsByRelevance(data)} nameOf={nameOf} />
              </Card>
            )}
            {skin.data?.details && <OriginCard details={skin.data.details} />}
            {data && data.links.length > 0 && (
              <Card className="p-4">
                <section aria-label="Selbst nachsehen">
                  <h3 className="font-semibold">Selbst nachsehen</h3>
                  <p className="text-soft mb-2.5">Von diesen Seiten kennt Skinwatch keine Preise.</p>
                  <ul className="flex flex-wrap gap-1.5">
                    {data.links.map((link) => (
                      <li key={link.marketId}>
                        <Button className="px-2.5!" onClick={() => open(link.url)}>
                          <MarketMark id={link.marketId} name={link.marketName} className="size-4!" />
                          {link.marketName}
                          <ArrowUpRight className="text-dim size-3.5" aria-hidden />
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              </Card>
            )}
          </div>
        </div>
      </div>
      <ContractDialog open={building} goal={name} onClose={() => setBuilding(false)} />
      <ImageViewer
        piece={viewing}
        title={title}
        skin={skin.data}
        current={current}
        siblings={siblings}
        solid={solid}
        own={ownedHere.some(({ floatValue, paintSeed }) => floatValue !== null && floatValue === viewing?.float && paintSeed === viewing.seed)}
        onChange={view}
        onClose={() => setViewing(null)}
      />
    </motion.section>
  )
}

function OffersSkeleton() {
  return (
    <div role="status" aria-label="Preise werden geladen">
      <Skeleton className="h-5 w-72" />
      <Skeleton className="mt-2 mb-3 h-4 w-40" />
      <Skeleton className="h-36 rounded-2xl" />
      <Skeleton className="mt-4 mb-2 h-4 w-56" />
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} className="mt-2 h-18" />
      ))}
    </div>
  )
}
