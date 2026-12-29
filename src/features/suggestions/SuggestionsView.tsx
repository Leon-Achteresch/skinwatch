import { Bot, CircleAlert, Crosshair, Hand, PackageCheck, Send, Sparkles, Trash2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import type { ViewProps } from '@/App'
import type { Look } from '@/bindings/Look'
import type { LookPiece } from '@/bindings/LookPiece'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { EmptyState, ItemImage, Skeleton } from '@/components/ui/Display'
import { Burst } from '@/components/ui/Effects'
import { ActivePill, AnimatedMoney, Rise, Swap } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { OneSiteDialog } from '@/features/onesite/OneSiteDialog'
import { SkinStage, type StageHandle } from '@/features/skin/SkinStage'
import type { Look as View } from '@/features/tryon/model'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatAgo } from '@/lib/format'
import { useCommand, useLooks } from '@/lib/queries'
import { AskAi, AskAiDialog } from './AskAi'
import { answerOf, chosenIn, type Draft, draftVerdicts, NO_DRAFT, type Place, placesOf, sceneFor, shortName, slotsOf, type Verdict, wornWith } from './model'
import { MAX_COMMENT, PlaceChoices, Thumbs } from './PlaceChoices'

const VIEWS: { value: View; label: string }[] = [
  { value: 'hand', label: 'Hand' },
  { value: 'agent', label: 'Agent' },
  { value: 'alone', label: 'Einzeln' },
]

export function SuggestionsView(props: ViewProps) {
  const looks = useLooks()
  const [chosenId, setChosenId] = useState(props.look ?? null)
  const [visit, setVisit] = useState(props.visit)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [asking, setAsking] = useState(false)
  if (visit !== props.visit) {
    setVisit(props.visit)
    setChosenId(props.look ?? chosenId)
  }
  if (!looks.data) {
    if (!looks.isError) return <Loading />
    return (
      <EmptyState icon={<CircleAlert />} title="Vorschläge nicht geladen" text={errorMessage(looks.error)}>
        <Button variant="primary" onClick={() => void looks.refetch()}>
          Nochmal versuchen
        </Button>
      </EmptyState>
    )
  }
  const list = looks.data
  const look = list.find(({ id }) => id === chosenId) ?? list.find(({ answeredAt }) => answeredAt === null) ?? list[0]
  if (!look) return <Welcome goTo={props.goTo} />
  if (look.id !== chosenId) setChosenId(look.id)
  const draft = drafts[look.id] ?? NO_DRAFT
  return (
    <>
      <Fitting
        key={look.id}
        draft={draft}
        onDraft={(change) => setDrafts((all) => ({ ...all, [look.id]: { ...(all[look.id] ?? NO_DRAFT), ...change } }))}
        onSent={() => setDrafts((all) => (all[look.id] === draft ? { ...all, [look.id]: { ...NO_DRAFT, worn: draft.worn } } : all))}
        looks={list}
        onChoose={setChosenId}
        onAsk={() => setAsking(true)}
        {...props}
        look={look}
      />
      <AskAiDialog open={asking} onClose={() => setAsking(false)} goTo={props.goTo} />
    </>
  )
}

interface FittingProps extends Omit<ViewProps, 'look'> {
  look: Look
  looks: Look[]
  draft: Draft
  onDraft: (change: Partial<Draft>) => void
  onSent: () => void
  onChoose: (id: number) => void
  onAsk: () => void
}

function Fitting({ look, looks, draft, onDraft, onSent, onChoose, onAsk, goTo, covered }: FittingProps) {
  const places = useMemo(() => placesOf(look), [look])
  const verdicts = draftVerdicts(look, draft)
  const whole = draft.whole ?? { liked: look.liked, comment: look.comment ?? '' }
  const { worn } = draft
  const [heldId, setHeldId] = useState<string | null>(null)
  const held = places.find(({ id }) => id === heldId) ?? places[0]!
  const [buying, setBuying] = useState(false)
  const toast = useToast()
  const answer = useCommand('answer_look')
  const remove = useCommand('remove_look')
  const save = useCommand('save_loadout')
  const failed = (error: unknown) => toast({ tone: 'error', text: errorMessage(error) })

  const choose = (place: Place) => chosenIn(place, verdicts, worn)
  const chosen = places.map(choose)
  const missing = chosen.filter(({ owned }) => !owned)
  const keep = useMemo(() => new Set(look.pieces.map(({ item }) => item.name)), [look])
  const prices = missing.flatMap(({ buy }) => buy?.lowCents ?? [])
  const author = look.author ?? 'deine KI'
  const show = (place: Place, piece: LookPiece) => {
    onDraft({ worn: { ...worn, [place.id]: piece.item.name } })
    if (place.held) setHeldId(place.id)
  }
  const judge = (place: Place, name: string, verdict: Verdict) => {
    const { [place.id]: current, ...others } = worn
    const isNew = verdicts[name]?.liked !== verdict.liked
    const next = isNew && verdict.liked ? name : isNew && verdict.liked === false && current === name ? undefined : current
    onDraft({ verdicts: { ...draft.verdicts, [name]: verdict }, worn: next ? { ...others, [place.id]: next } : others })
  }
  const judgeWhole = (verdict: Verdict) => onDraft({ whole: verdict })
  const send = () => void answer.mutateAsync({ answer: answerOf(look, verdicts, whole) }).then(onSent, failed)
  const isSent = look.answeredAt !== null && !draft.whole && !Object.keys(draft.verdicts).some((name) => name in verdicts)
  const adopt = () =>
    save.mutate(
      { loadout: { id: null, name: look.name.slice(0, 40), budgetCents: null, slots: slotsOf(chosen) } },
      { onSuccess: () => toast({ tone: 'info', text: `${look.name} ist jetzt ein Loadout`, action: { label: 'Ansehen', run: () => goTo('loadout') } }), onError: failed },
    )
  return (
    <div className="desk:h-full desk:flex-row flex flex-col">
      <section aria-label="Vorschau" className="max-desk:contents desk:min-h-0 flex min-w-0 flex-1 flex-col">
        <Stage look={look} places={places} held={held} choose={choose} covered={covered} onHold={setHeldId} />
        <div className="border-line flex flex-wrap items-center gap-x-6 gap-y-3 border-t p-4 max-desk:order-last">
          <div>
            <p className="text-soft text-xs">{missing.length ? `Dir fehlen noch ${missing.length} ${missing.length === 1 ? 'Skin' : 'Skins'}` : 'Du hast schon alles davon'}</p>
            <p className="money text-2xl leading-8 font-semibold tracking-tight">
              {prices.length ? <AnimatedMoney cents={prices.reduce((total, cents) => total + cents)} /> : missing.length ? '–' : '0 €'}
            </p>
          </div>
          <div className="ml-auto flex flex-wrap gap-2 max-md:ml-0 max-md:w-full">
            <Button variant="primary" className="max-md:flex-1" disabled={!missing.length} onClick={() => setBuying(true)}>
              <PackageCheck className="size-4" aria-hidden /> Alles auf einer Seite
            </Button>
            <Button className="max-md:flex-1" busy={save.isPending} onClick={adopt}>
              <Crosshair className="size-4" aria-hidden /> Als Loadout
            </Button>
            <IconButton label="Vorschlag löschen" className="size-8!" disabled={remove.isPending} onClick={() => remove.mutate({ id: look.id }, { onError: failed })}>
              <Trash2 />
            </IconButton>
          </div>
        </div>
      </section>
      <aside aria-label="Bewertung" className="border-line desk:w-[400px] desk:shrink-0 desk:border-l flex min-h-0 flex-col max-desk:border-t">
        <div className="border-line flex items-center gap-1 border-b p-2 pl-3">
          <div role="radiogroup" aria-label="Vorschlag" className="scroll-row flex min-w-0 flex-1 gap-1">
            {looks.map((entry) => (
              <LookTab key={entry.id} look={entry} active={entry.id === look.id} onClick={() => onChoose(entry.id)} />
            ))}
          </div>
          <IconButton label="Neue Idee holen" className="size-8!" onClick={onAsk}>
            <Sparkles />
          </IconButton>
        </div>
        <div className="desk:min-h-0 desk:flex-1 desk:overflow-y-auto space-y-4 p-4">
          <Rise className="flex gap-2.5">
            <span className="bg-accent text-on-accent flex size-8 shrink-0 items-center justify-center rounded-xl">
              <Bot className="size-4.5" aria-hidden />
            </span>
            <div className="bg-raised min-w-0 rounded-2xl rounded-tl-md px-3.5 py-2.5">
              <p className="flex items-baseline gap-2">
                <span className="font-semibold">{look.author ?? 'Deine KI'}</span>
                <span className="text-dim text-[11px]">{formatAgo(look.updatedAt)}</span>
              </p>
              <p className="text-soft mt-0.5 whitespace-pre-line select-text">{look.note ?? 'Wie gefällt dir das?'}</p>
            </div>
          </Rise>
          {places.map((place, index) => (
            <PlaceChoices
              key={place.id}
              place={place}
              index={index + 1}
              shown={choose(place)}
              verdicts={verdicts}
              onShow={(piece) => show(place, piece)}
              onJudge={(name, verdict) => judge(place, name, verdict)}
            />
          ))}
        </div>
        <div className="border-line bg-canvas space-y-2.5 border-t p-4">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-semibold">Der ganze Look</span>
            <Thumbs name="Der ganze Look" verdict={whole} onJudge={judgeWhole} />
          </div>
          <textarea
            aria-label="Was soll anders werden?"
            placeholder="Was soll besser werden?"
            rows={2}
            maxLength={MAX_COMMENT}
            value={whole.comment}
            onChange={(event) => judgeWhole({ ...whole, comment: event.target.value })}
            className="border-line bg-surface placeholder:text-dim focus:border-dim block w-full resize-none rounded-xl border px-3 py-2 text-[13px] outline-none touch:text-base"
          />
          <div className="relative">
            <Button variant={isSent ? 'secondary' : 'accent'} className="w-full" busy={answer.isPending} disabled={isSent} onClick={send}>
              <Swap value={String(isSent)}>
                <span className="flex items-center gap-1.5">
                  {!isSent && <Send className="size-3.5" aria-hidden />} {isSent ? `Bei ${author} angekommen` : `An ${author} schicken`}
                </span>
              </Swap>
            </Button>
            <AnimatePresence>
              {isSent && answer.isSuccess && (
                <span className="pointer-events-none absolute top-1/2 left-1/2">
                  <Burst colors={chosen.flatMap(({ item }) => item.rarityColor ?? [])} />
                </span>
              )}
            </AnimatePresence>
          </div>
        </div>
      </aside>
      <OneSiteDialog open={buying} title={`${look.name} auf einer Seite`} buy={missing.map(({ item }) => item)} keep={keep} onClose={() => setBuying(false)} />
    </div>
  )
}

function Stage({ look, places, held, choose, covered, onHold }: {
  look: Look
  places: Place[]
  held: Place
  choose: (place: Place) => LookPiece
  covered?: boolean
  onHold: (id: string) => void
}) {
  const viewer = useRef<StageHandle>(null)
  const [view, setView] = useState<View>('hand')
  const [live, setLive] = useState(false)
  const main = choose(held)
  const { name, options } = sceneFor(held.held ? view : 'alone', places, main, choose)
  const beside = (held.held ? wornWith(places, main) : places.filter((place) => place !== held)).map(choose)
  const picture = (
    <div className="absolute inset-0 flex items-center justify-center gap-4 p-8 max-md:p-4">
      {[main, ...beside].map(({ item, stickers }, index) => (
        <ItemImage key={item.name} src={item.imageUrl} size="full" decor={{ stickers }} className={cx('min-w-0 bg-transparent! max-md:[--decor-bottom:2.5rem]', index ? 'h-2/5 flex-1' : 'h-4/5 flex-[2]')} />
      ))}
    </div>
  )
  return (
    <div className="desk:min-h-0 desk:flex-1 bg-sidebar max-desk:sticky max-desk:top-0 max-desk:z-20 max-desk:aspect-[3/2] max-desk:max-h-[46vh] relative">
      <div className="absolute inset-0">
        {covered ? picture : <SkinStage ref={viewer} name={name} options={options} label={`${shortName(main)} in 3D`} picture={picture} className="size-full" onReady={setLive} />}
      </div>
      <div className="pointer-events-none absolute inset-x-4 top-4 flex items-start justify-between gap-3 max-md:top-3">
        <div className="min-w-0">
          <h2 className="truncate text-xl leading-7 font-semibold tracking-tight max-md:text-base">{look.name}</h2>
          <p className="text-soft truncate max-md:text-xs">{[main, ...beside].map(shortName).join(' + ')}</p>
        </div>
        {live && held.held && (
          <div className="pointer-events-auto shrink-0">
            <Segmented label="Ansicht" value={view} options={VIEWS} onChange={setView} />
          </div>
        )}
      </div>
      {places.length > 1 && (
        <div role="radiogroup" aria-label="In der Hand" className="scroll-row absolute inset-x-4 bottom-4 flex gap-1.5 max-md:inset-x-3 max-md:bottom-3">
          {places.map((place) => {
            const { item } = choose(place)
            const active = place.id === held.id
            return (
              <motion.button
                key={place.id}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${place.id}: ${item.name}`}
                title={item.name}
                onClick={() => onHold(place.id)}
                whileTap={{ scale: 0.94 }}
                className={cx('border-line bg-canvas/80 relative flex h-14 w-20 shrink-0 items-center justify-center rounded-xl border max-md:h-11 max-md:w-16', !active && 'hover:border-idle')}
              >
                {active && <ActivePill id="held" value={place.id} radius={11} />}
                <ItemImage src={item.imageUrl} size="large" className="relative h-10 w-16 bg-transparent! max-md:h-8 max-md:w-12" />
              </motion.button>
            )
          })}
        </div>
      )}
      {live && view === 'hand' && held.held && (
        <Button className="absolute! right-4 bottom-20 px-3! max-md:bottom-16" onClick={() => viewer.current?.inspect()}>
          <Hand className="size-3.5" aria-hidden /> Inspizieren
        </Button>
      )}
    </div>
  )
}

function LookTab({ look, active, onClick }: { look: Look; active: boolean; onClick: () => void }) {
  const face = look.pieces.toSorted((a, b) => (b.buy?.lowCents ?? 0) - (a.buy?.lowCents ?? 0))[0]
  return (
    <motion.button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      whileTap={{ scale: 0.96 }}
      className={cx('relative flex h-8 max-w-48 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium touch:h-10', active ? 'text-ink' : 'text-soft hover:text-ink')}
    >
      {active && <ActivePill id="looks" value={String(look.id)} />}
      <ItemImage src={face?.item.imageUrl ?? null} className="relative -ml-1 h-5 w-7 bg-transparent! [&_img]:p-0" />
      <span className="relative truncate">{look.name}</span>
      {look.answeredAt === null && <span role="img" aria-label="Noch nicht bewertet" className="bg-accent relative size-1.5 shrink-0 rounded-full" />}
    </motion.button>
  )
}

function Welcome({ goTo }: Pick<ViewProps, 'goTo'>) {
  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center p-5 text-center max-md:p-4">
      <motion.span
        aria-hidden
        initial={{ scale: 0.4, rotate: -20, opacity: 0 }}
        animate={{ scale: 1, rotate: 0, opacity: 1 }}
        transition={{ type: 'spring', visualDuration: 0.5, bounce: 0.5 }}
        className="bg-accent text-on-accent flex size-14 items-center justify-center rounded-2xl"
      >
        <Bot className="size-7" />
      </motion.span>
      <h2 className="mt-4 text-2xl font-semibold tracking-tight">Deine KI zieht dir Looks an</h2>
      <p className="text-soft mt-1.5 mb-6 max-w-md">Sie probiert Handschuhe, Messer und Waffen zusammen aus. Du sagst hier, was besser und was schlechter ist.</p>
      <AskAi goTo={goTo} />
    </div>
  )
}

const Loading = () => (
  <div role="status" aria-label="Vorschläge werden geladen" className="desk:grid-cols-[minmax(0,1fr)_400px] grid h-full">
    <Skeleton className="m-4 rounded-2xl!" />
    <div className="border-line space-y-2 border-l p-4">
      {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-18 rounded-2xl!" />)}
    </div>
  </div>
)
