import { Bomb, CircleX, Skull, Sparkles, ThumbsUp } from 'lucide-react'
import { motion } from 'motion/react'
import { useId } from 'react'
import type { MatchKill } from '@/bindings/MatchKill'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchRound } from '@/bindings/MatchRound'
import type { MatchSide } from '@/bindings/MatchSide'
import { cx } from '@/lib/cx'
import type { Clip } from '../../highlights'
import { clock, secondOf, SIDE_FILL, sideOf, TICKS } from '../../model'

const WIDE = 1_000
const EDGE = 0.14
const JUMP = { ticks: 2.4 * TICKS, least: 0.05 }

export const chanceAt = ({ chances }: MatchRound, side: MatchSide, tick: number) => {
  const chance = chances.findLast(([at]) => at <= tick)?.[1] ?? chances[0]?.[1] ?? 0.5
  return side === 't' ? chance : 1 - chance
}

export function jumpAt(round: MatchRound, side: MatchSide, tick: number) {
  const index = round.chances.findLastIndex(([at]) => at <= tick)
  if (index < 1 || tick - round.chances[index]![0] > JUMP.ticks || tick >= round.end) return null
  const change = chanceAt(round, side, tick) - chanceAt(round, side, round.chances[index - 1]![0])
  return Math.abs(change) < JUMP.least ? null : change
}

export function Timeline({ from, to, tick, kills, clips, round, focus, report, onSeek, onClip }: {
  from: number
  to: number
  tick: number
  kills: readonly MatchKill[]
  clips: readonly Clip[]
  round: MatchRound
  focus: number
  report: MatchReport
  onSeek: (tick: number) => void
  onClip: (clip: Clip) => void
}) {
  const id = useId()
  const part = (value: number) => Math.min(1, Math.max(0, (value - from) / Math.max(1, to - from)))
  const at = (value: number) => `${part(value) * 100}%`
  const side = sideOf(report, round.number, focus)
  const steps = round.chances.filter(([at]) => at <= round.end).map(([at]): [number, number] => [part(at) * WIDE, (1 - chanceAt(round, side, at)) * 100])
  const line = `M0 ${(1 - chanceAt(round, side, from)) * 100}${steps.map(([x, y]) => `H${x}V${y}`).join('')}H${WIDE}`
  return (
    <div className="isolate flex items-end gap-3">
      <span className="money text-soft w-8 shrink-0 text-xs leading-4">{clock(Math.max(0, Math.floor(secondOf(round, tick))))}</span>
      <div className="relative h-15 min-w-0 flex-1 flat:h-9">
        <svg role="img" aria-label="Siegchance im Lauf der Runde" viewBox={`0 0 ${WIDE} 100`} preserveAspectRatio="none" className="absolute inset-x-0 top-1 h-9 w-full overflow-visible flat:hidden">
          <defs>
            <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="100">
              <stop offset="0.5" stopColor="var(--color-accent)" />
              <stop offset="0.5" stopColor="var(--color-warn)" />
            </linearGradient>
          </defs>
          <path d={`${line}V50H0Z`} fill={`url(#${id})`} opacity={0.2} />
          <path d={`M0 50H${WIDE}`} stroke="currentColor" strokeWidth={1} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" className="text-idle" />
          <path d={line} fill="none" stroke={`url(#${id})`} strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          <rect x={part(tick) * WIDE} width={(1 - part(tick)) * WIDE} height={104} y={-2} fill="var(--color-canvas)" opacity={0.55} />
        </svg>
        <div className="pointer-events-none absolute inset-x-0 top-1 z-10 h-9 flat:top-2.5 flat:h-0">
          {clips.map((clip) => (
            <motion.button
              key={`${clip.tick}-${clip.title}`}
              type="button"
              title={clip.title}
              aria-label={`Zur Szene: ${clip.title}`}
              whileHover={{ scale: 1.2 }}
              onClick={() => onClip(clip)}
              style={{ left: at(clip.tick), top: `${Math.min(1 - EDGE, Math.max(EDGE, 1 - chanceAt(round, side, clip.tick))) * 100}%` }}
              className={cx('border-canvas text-canvas pointer-events-auto absolute -mt-2.5 -ml-2.5 flex size-5 items-center justify-center rounded-full border-2 [&_svg]:size-2.5 [&_svg]:stroke-3', clip.good || clip.fromAi ? 'bg-accent' : 'bg-warn')}
            >
              {clip.fromAi ? <Sparkles aria-hidden /> : clip.good ? <ThumbsUp aria-hidden /> : <CircleX aria-hidden />}
            </motion.button>
          ))}
        </div>
        <div className="absolute inset-x-0 bottom-2 h-1.5 rounded-full bg-white/18">
          <span className="bg-ink absolute inset-y-0 left-0 rounded-full" style={{ width: at(tick) }} />
          {clips.map((clip) => (
            <span
              key={`${clip.tick}-${clip.title}`}
              aria-hidden
              className={cx('absolute -inset-y-px rounded-full', clip.good || clip.fromAi ? 'bg-accent' : 'bg-warn')}
              style={{ left: at(clip.start), right: `calc(100% - ${at(clip.end)})` }}
            />
          ))}
          {kills.map((kill) => (
            <span
              key={`${kill.tick}-${kill.victim}`}
              aria-hidden
              style={{ left: at(kill.tick) }}
              className={cx('absolute -top-1 h-3.5 w-0.75 -translate-x-1/2 rounded-full', kill.killer === null ? 'bg-idle' : SIDE_FILL[sideOf(report, kill.round, kill.killer)])}
            >
              {kill.victim === focus && <Skull className="text-bad absolute -top-3 left-1/2 size-3 -translate-x-1/2" />}
            </span>
          ))}
          {round.planted !== null && <Bomb className="text-bad absolute -top-1 -ml-1.5 size-3.5" style={{ left: at(round.planted) }} aria-hidden />}
          <span aria-hidden className="bg-ink border-canvas absolute -top-1.5 size-4.5 -translate-x-1/2 rounded-full border-3" style={{ left: at(tick) }} />
        </div>
        <input
          type="range"
          aria-label="Stelle in der Runde"
          min={from}
          max={to}
          step={8}
          value={tick}
          onChange={(event) => onSeek(Number(event.target.value))}
          className="absolute inset-0 size-full cursor-pointer appearance-none bg-transparent opacity-0 focus-visible:opacity-100"
        />
      </div>
      <span className="money text-dim w-8 shrink-0 text-right text-xs leading-4">{clock(Math.floor(secondOf(round, to)))}</span>
    </div>
  )
}

export const Rounds = ({ report, round, good, bad, onOpen }: { report: MatchReport; round: number; good: readonly Clip[]; bad: readonly Clip[]; onOpen: (round: number) => void }) => (
  <div role="group" aria-label="Runden" className="scroll-row flex gap-0.5 flat:hidden">
    {report.rounds.map(({ number, winner, sides }, index) => {
      const [strong, weak] = [good, bad].map((clips) => clips.filter((clip) => clip.round === number).length)
      return (
        <button
          key={number}
          type="button"
          aria-label={`Runde ${number}, ${winner === 't' ? 'T' : 'CT'} gewinnt${strong ? ', mit Highlight' : ''}${weak ? ', mit Fehler' : ''}`}
          aria-current={number === round ? 'true' : undefined}
          onClick={() => onOpen(number)}
          className={cx(
            'money relative flex h-7 min-w-8 flex-1 items-center justify-center gap-0.5 rounded-md text-[11px] touch:h-9 [&_svg]:size-2.5 [&_svg]:stroke-3',
            number === round ? 'bg-active text-ink font-semibold' : 'text-dim hover:bg-surface',
            index > 0 && report.rounds[index - 1]!.sides[0] !== sides[0] && 'ml-2',
          )}
        >
          {number}
          {!!strong && <ThumbsUp className="text-accent" aria-hidden />}
          {!!weak && <CircleX className="text-warn" aria-hidden />}
          <span aria-hidden className={cx('absolute inset-x-1 bottom-0.5 h-0.5 rounded-full', SIDE_FILL[winner])} />
        </button>
      )
    })}
  </div>
)
