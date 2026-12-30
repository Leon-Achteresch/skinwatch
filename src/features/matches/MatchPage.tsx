import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Bot, CircleHelp, Clapperboard, Play, Trash2, UserRoundCheck } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ViewProps } from '@/App'
import type { MatchDetails } from '@/bindings/MatchDetails'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Card, Skeleton } from '@/components/ui/Display'
import { ErrorText, Rise, Spinner } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { dayLabel } from '@/features/alerts/logic'
import { errorMessage } from '@/lib/api'
import { useCommand, useGame } from '@/lib/queries'
import { Assistant } from './Assistant'
import { highlightsOf } from './highlights'
import { MapTab } from './MapTab'
import { fetchMap, mapName } from './maps'
import { Overview, type PlayClips } from './Overview'
import { PlayerPicker } from './PlayerPicker'
import { MapThumb } from './Radar'
import type { Start } from './replay/ReplayView'
import { Rounds } from './Rounds'
import { Score } from './Score'

const LOOKS_AROUND_MS = 1_000
const loadReplay = () => import('./replay/ReplayView')
const ReplayView = lazy(() => loadReplay().then((module) => ({ default: module.ReplayView })))

type Tab = 'overview' | 'rounds' | 'map'

export function MatchPage({ id, start, onClose, goTo }: { id: string; start?: Start; onClose: () => void } & Pick<ViewProps, 'goTo'>) {
  const { data, error } = useGame(id)
  if (data) return <Match details={data} start={start} onClose={onClose} goTo={goTo} />
  return (
    <div className="mx-auto max-w-7xl space-y-4 p-5 max-md:p-4">
      <Button variant="ghost" className="-ml-2 px-2!" onClick={onClose}>
        <ArrowLeft className="size-4" aria-hidden /> Alle Matches
      </Button>
      {error ? <ErrorText className="text-warn">{errorMessage(error)}</ErrorText> : <Skeleton className="h-72 rounded-2xl!" />}
    </div>
  )
}

function Match({ details, start, onClose, goTo }: { details: MatchDetails; start?: Start; onClose: () => void } & Pick<ViewProps, 'goTo'>) {
  const { card, report } = details
  const [tab, setTab] = useState<Tab>('overview')
  const [replay, setReplay] = useState<Start | null>(start ?? null)
  const [open, setOpen] = useState<'assistant' | 'remove' | null>(null)
  const [player, setPlayer] = useState<number | null | undefined>(undefined)
  const toast = useToast()
  const client = useQueryClient()
  const remove = useCommand('remove_match')
  useEffect(() => {
    if (!card.hasReplay || matchMedia('(pointer: coarse)').matches) return
    const timer = setTimeout(() => void Promise.allSettled([loadReplay(), fetchMap(client, card.map)]), LOOKS_AROUND_MS)
    return () => clearTimeout(timer)
  }, [client, card.hasReplay, card.map])
  const shown = player === undefined ? card.me : player
  const highlights = useMemo(() => highlightsOf(report, shown), [report, shown])
  const watch = (at: Start) => (card.hasReplay ? setReplay(at) : toast({ tone: 'info', text: 'Für dieses Match gibt es keine 3D-Aufzeichnung mehr. Öffne die Demo noch einmal.' }))
  const play: PlayClips = (kind, clips, at = 0) => watch({ round: clips[at]!.round, player: clips[at]!.player, list: { kind, clips, at } })
  const close = () => setOpen(null)
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5 p-5 max-md:p-4">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <IconButton label="Alle Matches" className="-ml-2" onClick={onClose}>
          <ArrowLeft />
        </IconButton>
        <MapThumb map={card.map} className="size-14" />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl leading-7 font-semibold tracking-tight">
            {card.title ?? mapName(card.map)} <Score card={card} />
          </h2>
          <p className="text-dim text-xs">
            {dayLabel(card.playedAt)}, {Math.round(card.seconds / 60)} Minuten
            {card.rank !== null && `, Rang ${card.rank}${card.rankChange ? ` (${card.rankChange > 0 ? '+' : ''}${card.rankChange})` : ''}`}
          </p>
        </div>
        <div className="scroll-row flex items-center gap-2 max-lg:-mx-5 max-lg:basis-[calc(100%+2.5rem)] max-lg:px-5 max-md:-mx-4 max-md:basis-[calc(100%+2rem)] max-md:px-4">
          {highlights.length > 0 && (
            <Button variant="accent" disabled={!card.hasReplay} onClick={() => play('good', highlights)}>
              <Clapperboard className="size-4" aria-hidden /> Highlights ansehen
            </Button>
          )}
          <Button variant={highlights.length ? 'secondary' : 'accent'} disabled={!card.hasReplay} onClick={() => watch({ round: 1, player: shown ?? undefined })}>
            <Play className="size-4" aria-hidden /> In 3D
          </Button>
          <Button disabled={!card.hasReplay || card.me === null} onClick={() => watch({ round: 1, player: card.me ?? undefined, quiz: true })}>
            <CircleHelp className="size-4" aria-hidden /> Üben
          </Button>
          <Button onClick={() => setOpen('assistant')}>
            <Bot className="size-4" aria-hidden /> KI-Trainer
          </Button>
          <IconButton label="Match löschen" onClick={() => setOpen('remove')}>
            <Trash2 />
          </IconButton>
        </div>
      </header>
      {card.me === null && !card.reference && <WhoAmI details={details} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="border-line inline-flex rounded-full border">
          <Segmented
            label="Ansicht"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'overview', label: 'Überblick' },
              { value: 'rounds', label: 'Runden' },
              { value: 'map', label: 'Karte' },
            ]}
          />
        </span>
        <PlayerPicker details={details} value={shown} onChange={setPlayer} all />
      </div>
      {tab === 'overview' && <Overview details={details} shown={shown} highlights={highlights} onShow={setPlayer} onPlay={play} />}
      {tab === 'rounds' && <Rounds details={details} player={shown} onWatch={(round) => watch({ round, player: shown ?? undefined })} />}
      {tab === 'map' && <MapTab details={details} player={shown} onWatch={watch} />}
      {createPortal(
        <Suspense
          fallback={
            <div className="bg-canvas fixed inset-0 z-40 flex items-center justify-center">
              <Spinner className="text-accent size-6" />
            </div>
          }
        >
          <AnimatePresence>{replay && <ReplayView details={details} start={replay} onClose={() => setReplay(null)} />}</AnimatePresence>
        </Suspense>,
        document.body,
      )}
      <Assistant card={card} open={open === 'assistant'} onClose={close} goTo={goTo} />
      <Dialog open={open === 'remove'} onClose={close} label="Match löschen" className="w-[420px]">
        <DialogHeader title="Match löschen?" onClose={close} />
        <div className="space-y-4 p-4">
          <p className="text-soft">Auswertung, Notizen und 3D-Aufzeichnung sind dann weg. Mit der Demo kannst du das Match neu laden.</p>
          <div className="flex justify-end gap-2">
            <Button onClick={close}>Behalten</Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              onClick={() => remove.mutate({ id: card.id }, { onSuccess: onClose, onError: (problem) => toast({ tone: 'error', text: errorMessage(problem) }) })}
            >
              Löschen
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

function WhoAmI({ details: { card, report } }: { details: MatchDetails }) {
  const choose = useCommand('set_match_player')
  return (
    <Rise>
      <Card className="border-accent/40! p-4">
        <h3 className="flex items-center gap-2 font-semibold">
          <UserRoundCheck className="text-accent size-4" aria-hidden /> Wer bist du?
        </h3>
        <ul className="mt-3 flex flex-wrap gap-2">
          {report.players.map(({ name, steamId }, index) => (
            <li key={steamId}>
              <Button disabled={choose.isPending} onClick={() => choose.mutate({ id: card.id, player: index })}>
                {name}
              </Button>
            </li>
          ))}
        </ul>
      </Card>
    </Rise>
  )
}
