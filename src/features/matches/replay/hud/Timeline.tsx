import { Bomb, CircleX, Skull, Sparkles, ThumbsUp } from 'lucide-react'
import { motion } from 'motion/react'
import type { MatchKill } from '@/bindings/MatchKill'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchRound } from '@/bindings/MatchRound'
import { cx } from '@/lib/cx'
import type { Clip } from '../../highlights'
import { clock, secondOf, SIDE_FILL, sideOf } from '../../model'

export function Timeline({ from, to, tick, kills, clips, round, focus, report, onSeek, onClip }: {
  from: number
  to: number
  tick: number
  kills: readonly MatchKill[]
  clips: readonly Clip[]
  round: MatchRound
  focus: number | null
  report: MatchReport
  onSeek: (tick: number) => void
  onClip: (clip: Clip) => void
}) {
  const at = (value: number) => `${Math.min(100, Math.max(0, ((value - from) / Math.max(1, to - from)) * 100))}%`
  return (
    <div className="isolate flex items-end gap-3">
      <span className="money text-soft w-8 shrink-0 text-xs leading-4">{clock(Math.max(0, Math.floor(secondOf(round, tick))))}</span>
      <div className="relative h-9 min-w-0 flex-1">
        <div className="absolute inset-x-0 top-0 h-4">
          {clips.map((clip) => (
            <motion.button
              key={`${clip.tick}-${clip.title}`}
              type="button"
              title={clip.title}
              aria-label={`Zur Szene: ${clip.title}`}
              whileHover={{ scale: 1.4 }}
              onClick={() => onClip(clip)}
              style={{ left: at(clip.tick) }}
              className={cx('absolute top-0 z-10 -ml-2 flex size-4 items-center justify-center rounded-full [&_svg]:size-3', clip.good || clip.fromAi ? 'text-accent' : 'text-warn')}
            >
              {clip.fromAi ? <Sparkles /> : clip.good ? <ThumbsUp /> : <CircleX />}
            </motion.button>
          ))}
        </div>
        <div className="absolute inset-x-0 top-5.5 h-1.5 rounded-full bg-white/18">
          <span className="bg-ink absolute inset-y-0 left-0 rounded-full" style={{ width: at(tick) }} />
          {clips.map((clip) => (
            <span
              key={`${clip.tick}-${clip.title}`}
              aria-hidden
              className={cx('absolute inset-y-0 rounded-full opacity-75', clip.good ? 'bg-accent' : 'bg-warn')}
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
          <span aria-hidden className="bg-accent absolute -top-1 size-3.5 -translate-x-1/2 rounded-full" style={{ left: at(tick) }} />
        </div>
        <input
          type="range"
          aria-label="Stelle in der Runde"
          min={from}
          max={to}
          step={8}
          value={tick}
          onChange={(event) => onSeek(Number(event.target.value))}
          className="absolute inset-x-0 top-3 h-7 w-full cursor-pointer appearance-none bg-transparent opacity-0 focus-visible:opacity-100"
        />
      </div>
      <span className="money text-dim w-8 shrink-0 text-right text-xs leading-4">{clock(Math.floor(secondOf(round, to)))}</span>
    </div>
  )
}
