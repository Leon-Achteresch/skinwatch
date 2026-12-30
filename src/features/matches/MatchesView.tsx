import { CircleAlert, CircleCheck, Download, FileUp, Film, Radar as RadarIcon, Sparkles, Trophy, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type DragEvent, useRef, useState } from 'react'
import type { ViewProps } from '@/App'
import type { MatchCard } from '@/bindings/MatchCard'
import { Button, buttonClass, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/Display'
import { Dots } from '@/components/ui/Effects'
import { ErrorText, ListRow, OrderedRow, Rise, Spinner } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { dayLabel, ROW_BUTTON } from '@/features/alerts/logic'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { usePlatform } from '@/lib/platform'
import { useCommand, useGames, useMatchLoading, useSteamGames, useSteamProgress } from '@/lib/queries'
import { AutoLoad } from './AutoLoad'
import { Grades } from './Grades'
import { mapName } from './maps'
import { MatchPage } from './MatchPage'
import { best, decimal, outcomeOf, overall, toneOf } from './model'
import { ProsPanel } from './ProsPanel'
import { MapThumb } from './Radar'
import type { Start } from './replay/ReplayView'
import { OUTCOMES, Score } from './Score'
import { TrainingPanel } from './TrainingPanel'
import { DEMO_FILES, STEPS, type Upload, useUpload } from './useUpload'

type Tab = 'matches' | 'training' | 'pros'

export function MatchesView({ goTo }: ViewProps) {
  const { data, error, refetch } = useGames()
  const { desktop } = usePlatform()
  const [tab, setTab] = useState<Tab>('matches')
  const [open, setOpen] = useState<{ id: string; start?: Start } | null>(null)
  const [dragging, setDragging] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const asReference = useRef(false)
  const toast = useToast()
  const steam = useCommand('load_steam_matches')
  const server = useMatchLoading()
  const automatic = useSteamGames(server.isFetched && !(server.data?.active && !server.data.problem))
  const progress = useSteamProgress()
  const loading = automatic.isFetching || steam.isPending || progress !== null
  const { uploads, add, dismiss } = useUpload((card) => setOpen({ id: card.id }))
  const pick = (reference: boolean) => {
    asReference.current = reference
    file.current?.click()
  }
  const fromSteam = () =>
    steam.mutate({ ask: true }, {
      onSuccess: ({ found, loaded, failed }) =>
        toast({
          tone: failed ? 'error' : 'info',
          text: loaded ? `${loaded} neue Matches geladen${failed ? `, ${failed} gingen nicht` : ''}.` : failed ? `${failed} Matches ließen sich nicht laden. Versuch es später noch einmal.` : found ? 'Du hast alle Matches, die Steam noch anbietet.' : 'Steam zeigt gerade keine Matches mit Demo.',
        }),
      onError: (problem) => toast({ tone: 'error', text: errorMessage(problem) }),
    })
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files.length) add(event.dataTransfer.files, false)
  }
  const buttons = (
    <div className="flex flex-wrap gap-2">
      {desktop && (
        <Button variant={tab === 'matches' ? 'accent' : 'secondary'} busy={loading} onClick={fromSteam}>
          <Download className="size-4" aria-hidden /> {loading ? 'Lädt von Steam' : 'Von Steam holen'}
        </Button>
      )}
      <Button variant={desktop || tab !== 'matches' ? 'secondary' : 'accent'} onClick={() => pick(false)}>
        <FileUp className="size-4" aria-hidden /> Demo öffnen
      </Button>
    </div>
  )
  const input = (
    <input
      ref={file}
      type="file"
      accept={DEMO_FILES}
      multiple
      hidden
      aria-label="Demo auswählen"
      onChange={(event) => {
        add(event.target.files ?? [], asReference.current)
        event.target.value = ''
      }}
    />
  )
  if (open) return <MatchPage key={open.id} id={open.id} start={open.start} onClose={() => setOpen(null)} goTo={goTo} />
  return (
    <div
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => event.currentTarget.contains(event.relatedTarget as Node | null) || setDragging(false)}
      onDrop={onDrop}
      className="relative mx-auto flex min-h-full max-w-7xl flex-col gap-5 p-5 max-md:p-4"
    >
      {input}
      <AnimatePresence>
        {dragging && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="border-accent bg-canvas/90 pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-3xl border-2 border-dashed">
            <motion.p animate={{ y: [0, -8, 0] }} transition={{ repeat: Infinity, duration: 1.4 }} className="flex items-center gap-2 text-lg font-semibold">
              <FileUp className="text-accent size-6" aria-hidden /> Demo hier loslassen
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="border-line inline-flex rounded-full border">
          <Segmented
            label="Bereich"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'matches', label: 'Matches' },
              { value: 'training', label: 'Training' },
              { value: 'pros', label: 'Profis' },
            ]}
          />
        </span>
        {data && data.length > 0 && buttons}
      </div>
      {progress && (
        <div className="border-line bg-surface flex items-center gap-3 rounded-2xl border p-3">
          <Spinner className="text-accent size-5" />
          <div className="min-w-0 flex-1">
            <p role="status" className="font-medium">
              {progress.ready} von {progress.total} Matches geladen
            </p>
            <p className="text-dim text-xs">Fertige Matches kannst du schon öffnen.</p>
            <Bar part={progress.ready / progress.total} />
          </div>
        </div>
      )}
      {!desktop && tab === 'matches' && <AutoLoad />}
      <ul aria-label="Demos in Arbeit" className="empty:hidden">
        <AnimatePresence initial={false}>
          {uploads.map((upload) => (
            <ListRow key={upload.id}>
              <Progress upload={upload} onDismiss={() => dismiss(upload.id)} />
            </ListRow>
          ))}
        </AnimatePresence>
      </ul>
      {error && !data ? (
        <ErrorText className="text-warn flex items-center gap-2">
          <CircleAlert className="size-4" aria-hidden /> {errorMessage(error)} <Button onClick={() => void refetch()}>Nochmal versuchen</Button>
        </ErrorText>
      ) : tab === 'training' ? (
        <TrainingPanel cards={data ?? []} onOpen={(id, start) => setOpen({ id, start })} goTo={goTo} />
      ) : tab === 'pros' ? (
        <ProsPanel cards={data ?? []} onUpload={() => pick(true)} onOpen={(id) => setOpen({ id })} />
      ) : !data ? (
        <div role="status" aria-label="Matches werden geladen" className="space-y-3">
          {[1, 2, 3].map((row) => (
            <Skeleton key={row} className="h-20 rounded-2xl!" />
          ))}
        </div>
      ) : data.length === 0 ? (
        <EmptyState
          icon={<Film />}
          title="Schau dir dein letztes Match in 3D an"
          text={desktop ? 'Melde dich einmal bei Steam an. Danach kommen neue Matches von selbst, sobald du diese Seite öffnest. CS2 muss dafür nicht auf diesem Computer laufen.' : `${server.data?.available ? 'Schalte oben das Laden ein, dann kommen neue Matches von selbst.' : 'Die Mac-App lädt deine Matches direkt von Steam, danach siehst du sie auch hier.'} Oder zieh eine Demo hierher, in CS2 lädst du sie unter Ansehen, Deine Matches herunter.`}
        >
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {!desktop && (
              <a href="https://github.com/Leon-Achteresch/skinwatch/releases/latest" target="_blank" rel="noopener" className={buttonClass('secondary')}>
                <Download className="size-4" aria-hidden /> Mac-App laden
              </a>
            )}
            {buttons}
          </div>
        </EmptyState>
      ) : (
        <MatchList cards={data} onOpen={(id) => setOpen({ id })} />
      )}
    </div>
  )
}

function Progress({ upload: { name, step, error }, onDismiss }: { upload: Upload; onDismiss: () => void }) {
  const order = ['waiting', 'open', 'read', 'save', 'done']
  return (
    <div className="border-line bg-surface mb-2 flex items-center gap-3 rounded-2xl border p-3">
      {step === 'failed' ? <CircleAlert className="text-warn size-5" aria-hidden /> : step === 'done' ? <CircleCheck className="text-accent size-5" aria-hidden /> : <Spinner className="text-accent size-5" />}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{name}</p>
        <p role="status" className={cx('text-xs', step === 'failed' ? 'text-warn' : 'text-dim')}>
          {error ?? STEPS[step]}
        </p>
        {step !== 'failed' && (
          <Bar part={order.indexOf(step) / 4} />
        )}
      </div>
      {step === 'failed' && (
        <IconButton label="Ausblenden" onClick={onDismiss}>
          <X />
        </IconButton>
      )}
    </div>
  )
}

function Bar({ part }: { part: number }) {
  return (
    <span aria-hidden className="bg-raised mt-1.5 block h-1 overflow-hidden rounded-full">
      <motion.span className="bg-accent block h-full rounded-full" animate={{ width: `${part * 100}%` }} />
    </span>
  )
}

function MatchList({ cards, onOpen }: { cards: MatchCard[]; onOpen: (id: string) => void }) {
  const own = cards.filter(({ reference }) => !reference)
  const latest = own[0]
  const records = [
    { label: 'Meiste Kills', card: best(cards, ({ kills }) => kills), of: (card: MatchCard) => String(card.stats!.kills) },
    { label: 'Bester Schaden', card: best(cards, ({ adr }) => adr), of: (card: MatchCard) => decimal(card.stats!.adr) },
    { label: 'Größte Wirkung', card: best(cards, ({ impact }) => impact), of: (card: MatchCard) => `${card.stats!.impact > 0 ? '+' : ''}${decimal(card.stats!.impact)}` },
  ].filter(({ card }) => card)
  const decided = own.map(outcomeOf).filter((outcome) => outcome !== null)
  return (
    <>
      {latest?.stats && (
        <Rise>
          <Card className="relative isolate grid gap-5 overflow-hidden p-5 md:grid-cols-[1fr_auto] md:items-center">
            <Dots className="text-accent -z-10 opacity-30 [mask-image:radial-gradient(60%_140%_at_100%_0%,#000,transparent)]" />
            <div className="flex min-w-0 items-center gap-4">
              <motion.span initial={{ rotate: -8, scale: 0.9 }} animate={{ rotate: -3, scale: 1 }} transition={{ type: 'spring', bounce: 0.5 }}>
                <MapThumb map={latest.map} className="size-20" />
              </motion.span>
              <div className="min-w-0">
                <p className="label-mono">Letztes Match</p>
                <h2 className="mt-1 text-xl leading-7 font-semibold tracking-tight">
                  {mapName(latest.map)} <Score card={latest} />
                </h2>
                <p className="text-soft money">
                  {latest.stats.kills} Kills, {latest.stats.deaths} Tode, {decimal(latest.stats.adr)} Schaden pro Runde
                </p>
                <Button variant="accent" className="mt-3" onClick={() => onOpen(latest.id)}>
                  Auswertung öffnen
                </Button>
              </div>
            </div>
            <Grades areas={latest.areas} className="md:w-96" />
          </Card>
        </Rise>
      )}
      {records.length > 0 && own.length > 1 && (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <li className="border-line bg-surface rounded-2xl border p-3.5">
            <p className="text-dim text-[11px]">Siege</p>
            <p className="money text-xl font-semibold">
              {decided.filter((outcome) => outcome === 'won').length} <span className="text-dim text-sm font-normal">von {decided.length}</span>
            </p>
          </li>
          {records.map(({ label, card, of }) => (
            <li key={label} className="border-line bg-surface hover:border-idle relative rounded-2xl border p-3.5">
              <p className="text-dim flex items-center gap-1 text-[11px]">
                <Trophy className="text-accent size-3" aria-hidden /> {label}
              </p>
              <p className="money text-xl font-semibold">{of(card!)}</p>
              <button type="button" onClick={() => onOpen(card!.id)} className={cx(ROW_BUTTON, 'text-soft text-xs')}>
                {mapName(card!.map)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className="space-y-2" aria-label="Deine Matches">
        {cards.map((card, index) => (
          <OrderedRow key={card.id} index={index}>
            <Row card={card} onOpen={() => onOpen(card.id)} />
          </OrderedRow>
        ))}
      </ul>
    </>
  )
}

function Row({ card, onOpen }: { card: MatchCard; onOpen: () => void }) {
  const outcome = outcomeOf(card)
  const grade = overall(card.areas)
  return (
    <motion.article whileHover="hover" className="border-line bg-surface hover:border-idle relative flex items-center gap-4 overflow-hidden rounded-2xl border p-3 max-md:gap-3">
      <span aria-hidden className={cx('absolute inset-y-3 left-0 w-0.5 rounded-full', outcome ? OUTCOMES[outcome].bar : 'bg-idle')} />
      <motion.span variants={{ hover: { rotate: -5, scale: 1.06 } }}>
        <MapThumb map={card.map} className="size-13" />
      </motion.span>
      <div className="min-w-0 flex-1">
        <h3 className="flex items-center gap-2 font-semibold">
          <button type="button" onClick={onOpen} className={cx(ROW_BUTTON, 'truncate')}>
            {card.title ?? mapName(card.map)}
          </button>
          <Score card={card} />
          {card.reference && <Badge>Vergleich</Badge>}
          {card.reviewed && (
            <Badge tone="accent">
              <Sparkles className="size-3" aria-hidden /> KI
            </Badge>
          )}
        </h3>
        <p className="text-dim truncate text-xs">
          {dayLabel(card.playedAt)}
          {outcome && `, ${OUTCOMES[outcome].text}`}
          {card.me === null && !card.reference && ', wähle noch aus, wer du bist'}
        </p>
      </div>
      {card.stats && (
        <dl className="money flex gap-6 text-right max-md:hidden">
          <Fact label="K / T / A" value={`${card.stats.kills} / ${card.stats.deaths} / ${card.stats.assists}`} />
          <Fact label="Schaden" value={decimal(card.stats.adr)} />
          <Fact label="Beitrag" value={`${Math.round(card.stats.kast)} %`} />
        </dl>
      )}
      {!card.hasReplay && <RadarIcon className="text-idle size-4 max-md:hidden" aria-label="ohne 3D-Aufzeichnung" />}
      {grade !== null && (
        <span className={cx('money w-9 text-right text-xl font-semibold', toneOf(grade))} title="Durchschnitt deiner Noten">
          {Math.round(grade)}
        </span>
      )}
    </motion.article>
  )
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="flex flex-col-reverse">
    <dt className="text-dim text-[11px] leading-4">{label}</dt>
    <dd className="font-medium">{value}</dd>
  </div>
)
