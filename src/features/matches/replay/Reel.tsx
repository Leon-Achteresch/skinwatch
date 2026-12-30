import { ChevronLeft, ChevronRight, CircleX, Clapperboard, Lightbulb, Play, RotateCcw, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useEffect, useEffectEvent } from 'react'
import type { MatchReport } from '@/bindings/MatchReport'
import { Button } from '@/components/ui/Button'
import { cx } from '@/lib/cx'
import { type Clip, percent } from '../highlights'
import { Panel, WeaponIcon } from './hud/Hud'

export interface Playlist {
  kind: 'good' | 'bad'
  clips: readonly Clip[]
  at: number
}

export type Phase = 'title' | 'run' | 'outro' | 'free' | 'done'

export const KINDS = {
  good: { one: 'Highlight', many: 'Highlights', text: 'text-accent', fill: 'bg-accent' },
  bad: { one: 'Fehler', many: 'Fehler', text: 'text-warn', fill: 'bg-warn' },
} as const
const HOLD = { title: 1_600, good: 2_200, bad: 4_800 } as const
const SWIPE = 40

export function Reel({ list, phase, isReady, report, me, onTurn, onStep, onLeave }: {
  list: Playlist
  phase: Phase
  isReady: boolean
  report: MatchReport
  me: number | null
  onTurn: () => void
  onStep: (way: 1 | -1) => void
  onLeave: () => void
}) {
  const clip = list.clips[list.at]!
  const kind = KINDS[list.kind]
  const hold = !isReady ? null : phase === 'title' ? HOLD.title : phase === 'outro' ? HOLD[list.kind] : null
  const turn = useEffectEvent(onTurn)
  useEffect(() => {
    if (hold === null) return
    const timer = setTimeout(turn, hold)
    return () => clearTimeout(timer)
  }, [hold, clip])
  const who = clip.player === me ? null : report.players[clip.player]!.name
  return (
    <div className="flex w-full flex-col items-center gap-2.5 px-3">
      <AnimatePresence mode="wait" initial={false}>
        {isReady && phase === 'title' && <Title key={`title-${list.at}`} clip={clip} who={who} kicker={`${kind.one} ${list.at + 1} von ${list.clips.length}`} tone={kind} />}
        {isReady && phase === 'outro' && <Outro key={`outro-${list.at}`} clip={clip} hold={HOLD[list.kind]} onNext={onTurn} isLast={list.at === list.clips.length - 1} />}
      </AnimatePresence>
      <motion.div
        role="group"
        aria-label={kind.many}
        onPanEnd={(_, { offset }) => Math.abs(offset.x) > SWIPE && onStep(offset.x < 0 ? 1 : -1)}
        className="bg-canvas/78 pointer-events-auto flex h-10 max-w-full touch-pan-y items-center gap-1 rounded-2xl border border-white/8 px-1 max-md:h-11"
      >
        <Step label="Vorige Szene (,)" disabled={list.at === 0} onClick={() => onStep(-1)}>
          <ChevronLeft />
        </Step>
        <span aria-hidden className={cx('size-2 shrink-0 rounded-full', kind.fill)} />
        <span className="min-w-0 truncate px-0.5 font-semibold">{who ? `${who}: ${clip.title}` : clip.title}</span>
        <span className="money text-dim shrink-0 text-xs" aria-label={`Szene ${list.at + 1} von ${list.clips.length}`}>
          {list.at + 1} / {list.clips.length}
        </span>
        <Step label="Nächste Szene (.)" disabled={list.at === list.clips.length - 1} onClick={() => onStep(1)}>
          <ChevronRight />
        </Step>
        <Step label="Ganzes Match zeigen (Esc)" onClick={onLeave}>
          <X />
        </Step>
      </motion.div>
    </div>
  )
}

const Step = ({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="text-dim hover:text-ink flex size-8 shrink-0 items-center justify-center disabled:opacity-35 [&_svg]:size-4 max-md:size-11">
    {children}
  </button>
)

const MOVES = { initial: { opacity: 0, y: 26, scale: 0.96 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: -10, transition: { duration: 0.15 } } }

const Title = ({ clip, who, kicker, tone }: { clip: Clip; who: string | null; kicker: string; tone: (typeof KINDS)['good' | 'bad'] }) => (
  <motion.div {...MOVES} role="status" className="w-full max-w-130">
    <Panel className="flex items-stretch gap-4 p-4">
      <motion.span aria-hidden initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ delay: 0.1 }} className={cx('w-1.5 shrink-0 rounded-full', tone.fill)} />
      <div className="min-w-0 flex-1">
        <p className={cx('money text-xs font-medium', tone.text)}>
          {kicker}, Runde {clip.round}
        </p>
        <h2 className="mt-0.5 text-3xl leading-9 font-semibold tracking-tight max-md:text-2xl max-md:leading-8">{clip.title}</h2>
        <p className="text-soft mt-0.5">{[who, clip.fact].filter(Boolean).join(', ')}</p>
      </div>
      {clip.weapon && (
        <span className="flex items-center max-sm:hidden">
          <WeaponIcon weapon={clip.weapon} className="h-7 w-auto max-w-32" />
        </span>
      )}
    </Panel>
  </motion.div>
)

function Outro({ clip, hold, isLast, onNext }: { clip: Clip; hold: number; isLast: boolean; onNext: () => void }) {
  const next = (
    <button type="button" onClick={onNext} className="bg-ink text-canvas pointer-events-auto relative inline-flex h-8 shrink-0 items-center gap-1.5 overflow-hidden rounded-full px-4 font-medium touch:h-11">
      <motion.span aria-hidden initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: hold / 1_000, ease: 'linear' }} className="absolute inset-0 origin-left bg-black/18" />
      <span className="relative">{isLast ? 'Fertig' : 'Weiter'}</span>
      <ChevronRight className="relative size-4" aria-hidden />
    </button>
  )
  if (clip.good) {
    return (
      <motion.div {...MOVES} role="status">
        <Panel className="flex items-center gap-4 py-3 pr-3 pl-5">
          <p>
            {clip.change === null ? (
              <b className="text-accent block text-xl leading-6 font-semibold">{clip.title}</b>
            ) : (
              <b className="money text-accent block text-2xl leading-7 font-semibold tracking-tight">{percent(clip.change)}</b>
            )}
            <span className="text-soft text-xs">
              {clip.change === null ? clip.text ?? clip.fact : 'Siegchance'}, Runde {clip.isWon ? 'gewonnen' : 'verloren'}
            </span>
          </p>
          {next}
        </Panel>
      </motion.div>
    )
  }
  return (
    <motion.div {...MOVES} role="status" className="w-full max-w-130">
      <Panel className="space-y-2 p-4">
        <div className="flex items-start gap-3">
          <h2 className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold">
            <CircleX className="text-warn size-4.5 shrink-0" aria-hidden /> {clip.title}
          </h2>
          {clip.change !== null && <span className="money text-warn text-base font-semibold">{percent(clip.change, false)}</span>}
        </div>
        {clip.text && <p className="text-soft">{clip.text}</p>}
        <div className="flex items-end gap-3">
          <p className="flex min-w-0 flex-1 gap-2">
            {clip.better && (
              <>
                <Lightbulb className="text-accent mt-0.5 size-4 shrink-0" aria-hidden /> {clip.better}
              </>
            )}
          </p>
          {next}
        </div>
      </Panel>
    </motion.div>
  )
}

export const ReelEnd = ({ list, other, onAgain, onOther, onLeave }: { list: Playlist; other: number; onAgain: () => void; onOther: () => void; onLeave: () => void }) => {
  const count = list.clips.length
  const [kind, next] = list.kind === 'good' ? [KINDS.good, KINDS.bad] : [KINDS.bad, KINDS.good]
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="bg-canvas/60 absolute inset-0 flex items-center justify-center p-4">
      <motion.div {...MOVES} role="group" aria-label="Ende" className="border-line bg-surface w-full max-w-100 rounded-2xl border p-6 text-center">
        <Clapperboard className={cx('mx-auto size-8', kind.text)} aria-hidden />
        <h2 className="mt-3 text-xl font-semibold tracking-tight">
          {count === 1 ? `Das war ${list.kind === 'good' ? 'dein Highlight' : 'die Szene'}` : `Das waren ${count} ${kind.many}`}
        </h2>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {other > 0 && (
            <Button variant="accent" onClick={onOther}>
              <Play className="size-4" aria-hidden /> {next.many} ansehen
            </Button>
          )}
          <Button onClick={onAgain}>
            <RotateCcw className="size-4" aria-hidden /> Nochmal
          </Button>
          <Button onClick={onLeave}>Ganzes Match</Button>
        </div>
      </motion.div>
    </motion.div>
  )
}
