import { Bomb, ChevronLeft, ChevronRight, CircleHelp, CircleX, Crosshair, Eye, Focus, Lightbulb, Move3d, Pause, Play, Shield, SkipForward, Sparkles, ThumbsUp, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import type { MatchDetails } from '@/bindings/MatchDetails'
import type { MatchKill } from '@/bindings/MatchKill'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { ErrorText, Spinner } from '@/components/ui/Motion'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { usePlatform } from '@/lib/platform'
import { useReplay } from '@/lib/queries'
import { useMapPicture, useMapPlaces, useWalls } from '../maps'
import { clock, type Scene, scenesOf, secondOf, SIDE_FILL, SIDE_TEXT, sideOf, TICKS } from '../model'
import { Arena, type CameraMode } from './arena'
import { decode, type Pose, type Recording } from './decode'
import { Question } from './Question'

const SPEEDS = ['0.25', '0.5', '1', '2', '4'] as const
type Speed = (typeof SPEEDS)[number]
const HUD_EVERY_MS = 90
const LEAD_TICKS = 5 * TICKS
const ASK_TICKS = 1.5 * TICKS
const KILL_SHOWN_TICKS = 6 * TICKS
const SCENE_SHOWN_TICKS = 3.5 * TICKS
const NEAR_BLIND = 0.4

export interface Start {
  round: number
  tick?: number
  player?: number
  quiz?: boolean
}

interface Hud {
  tick: number
  poses: (Pose | null)[]
}

export function ReplayView({ details, start, onClose }: { details: MatchDetails; start: Start; onClose: () => void }) {
  const { report } = details
  const { data: encoded, error } = useReplay(details.card.id)
  const [recording, setRecording] = useState<Recording | null>(null)
  const [broken, setBroken] = useState<string | null>(null)
  const players = report.players.length
  useEffect(() => {
    if (!encoded) return
    let isCurrent = true
    decode(encoded, players).then(
      (read) => isCurrent && setRecording(read),
      () => isCurrent && setBroken('Dein Browser kann diese Aufzeichnung nicht öffnen. Aktualisiere ihn oder nimm einen anderen.'),
    )
    return () => {
      isCurrent = false
    }
  }, [encoded, players])
  const problem = broken ?? (error ? errorMessage(error) : null)
  return (
    <motion.section
      role="dialog"
      aria-modal
      aria-label="3D-Ansicht"
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      data-theme="dark"
      className="bg-canvas text-ink fixed inset-0 z-40 flex flex-col pt-[env(safe-area-inset-top)]"
    >
      {recording ? (
        <Player details={details} recording={recording} start={start} onClose={onClose} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
          {problem ? <ErrorText className="text-warn max-w-sm text-center">{problem}</ErrorText> : <Spinner className="text-accent size-6" />}
          <Button onClick={onClose}>Zurück</Button>
        </div>
      )}
    </motion.section>
  )
}

function Player({ details, recording, start, onClose }: { details: MatchDetails; recording: Recording; start: Start; onClose: () => void }) {
  const { report, card } = details
  const { device } = usePlatform()
  const canvas = useRef<HTMLCanvasElement>(null)
  const arena = useRef<Arena | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const [round, setRound] = useState(start.round)
  const live = report.rounds[round - 1]!.live
  const clockRef = useRef(start.tick === undefined ? live : start.tick - LEAD_TICKS)
  const [hud, setHud] = useState<Hud>({ tick: clockRef.current, poses: [] })
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState<Speed>('1')
  const [mode, setMode] = useState<CameraMode>(start.player === undefined ? 'free' : 'follow')
  const [focus, setFocus] = useState<number | null>(start.player ?? card.me)
  const [quiz, setQuiz] = useState(!!start.quiz)
  const [answered, setAnswered] = useState<ReadonlySet<Scene>>(new Set())
  const [asked, setAsked] = useState<Scene | null>(null)
  const [failed, setFailed] = useState(false)
  const places = useMapPlaces()
  const walls = useWalls(report.map)
  const top = useMapPicture(report.map)
  const place = places.data?.[report.map]
  const lower = useMapPicture(`${report.map}${place?.below == null ? '' : '_lower'}`)
  const isGroundKnown = [places, walls, top, lower].every(({ isPending }) => !isPending)
  const scenes = useMemo(() => scenesOf(details, focus), [details, focus])
  const own = useMemo(() => scenes.filter((scene) => scene.round === round), [scenes, round])
  const questions = useMemo(() => (quiz ? scenes.filter(({ good, wrong, fromAi }) => !good && !fromAi && wrong.length > 0) : []), [quiz, scenes])
  const { from, to } = recording.rounds[round - 1]!

  useEffect(() => {
    let next: Arena
    try {
      next = new Arena(canvas.current!, recording, report, card.me)
    } catch {
      setFailed(true)
      return
    }
    arena.current = next
    return () => {
      arena.current = null
      next.dispose()
    }
  }, [recording, report, card.me])

  useEffect(() => {
    if (!isGroundKnown) return
    const pictures = [top.data, place?.below == null ? undefined : lower.data].filter((picture) => picture !== undefined)
    void arena.current?.setGround({ walls: walls.data ?? null, place, pictures }).catch(() => undefined)
  }, [isGroundKnown, recording, report, card.me])

  const latest = useRef({ round, playing, speed, mode, focus, questions, answered, to })
  latest.current = { round, playing, speed, mode, focus, questions, answered, to }
  useEffect(() => {
    let request = 0
    let last = performance.now()
    let shown = 0
    const step = (now: number) => {
      request = requestAnimationFrame(step)
      const current = latest.current
      const passed = Math.min(now - last, 100)
      last = now
      if (current.playing) {
        const before = clockRef.current
        clockRef.current = Math.min(before + (passed / 1_000) * TICKS * Number(current.speed), current.to)
        const due = current.questions.find((scene) => scene.round === current.round && !current.answered.has(scene) && scene.tick - ASK_TICKS > before && scene.tick - ASK_TICKS <= clockRef.current)
        if (due) {
          setAsked(due)
          setPlaying(false)
        } else if (clockRef.current >= current.to) setPlaying(false)
      }
      const poses = arena.current?.show(current.round - 1, clockRef.current, current.mode, current.focus) ?? []
      if (now - shown < HUD_EVERY_MS) return
      shown = now
      setHud({ tick: clockRef.current, poses })
    }
    request = requestAnimationFrame(step)
    return () => cancelAnimationFrame(request)
  }, [])


  const seek = (tick: number) => {
    clockRef.current = Math.min(Math.max(tick, from), to)
    setHud((current) => ({ ...current, tick: clockRef.current }))
  }
  const openRound = (number: number, tick?: number) => {
    const next = report.rounds[number - 1]
    if (!next) return
    setRound(number)
    setAsked(null)
    clockRef.current = tick ?? next.live
    setPlaying(true)
  }
  const openScene = (scene: Scene) => {
    setFocus(scene.player)
    openRound(scene.round, scene.tick - LEAD_TICKS)
  }
  const choose = (player: number) => {
    setFocus(player)
    if (mode === 'free') setMode('follow')
  }
  const continueAfter = (scene: Scene) => {
    setAnswered((known) => new Set(known).add(scene))
    const same = questions.find((other) => other !== scene && !answered.has(other) && other.round === scene.round && other.tick >= scene.tick && other.tick - ASK_TICKS <= clockRef.current)
    setAsked(same ?? null)
    setPlaying(!same)
  }
  const nextQuestion = () => {
    const left = questions.filter((scene) => !answered.has(scene) && (scene.round > round || (scene.round === round && scene.tick > clockRef.current + ASK_TICKS)))
    const next = left[0] ?? questions.find((scene) => !answered.has(scene))
    if (next) openRound(next.round, next.tick - LEAD_TICKS)
  }
  const isFirst = useRef(true)
  useEffect(() => {
    if (!isFirst.current) return
    isFirst.current = false
    frame.current?.focus()
    if (start.quiz) nextQuestion()
  })
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || asked) return
    const isControl = (event.target as HTMLElement).closest('button, input')
    if (event.key === ' ' && !isControl) setPlaying((value) => !value)
    else if (event.key === 'ArrowLeft') seek(clockRef.current - 3 * TICKS)
    else if (event.key === 'ArrowRight') seek(clockRef.current + 3 * TICKS)
    else if (event.key === 'n') openRound(round + 1)
    else if (event.key === 'p') openRound(round - 1)
    else if (event.key === 'Escape') onClose()
    else return
    event.preventDefault()
  }

  const { tick, poses } = hud
  const shown = report.rounds[round - 1]!
  const chance = [...shown.chances].reverse().find(([at]) => at <= tick)?.[1] ?? shown.chances[0]?.[1] ?? 0.5
  const feed = report.kills.filter((kill) => kill.round === round && kill.tick <= tick && kill.tick > tick - KILL_SHOWN_TICKS)
  const scene = asked ? undefined : own.find((each) => tick >= each.tick - TICKS && tick <= each.tick + SCENE_SHOWN_TICKS)
  const blind = mode === 'eyes' && focus !== null ? blindness(recording, focus, tick) : 0
  const seconds = secondOf(shown, tick)
  const teams = [0, 1] as const
  const score = report.rounds[round - 2]?.score ?? [0, 0]

  return (
    <div ref={frame} tabIndex={-1} onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col outline-none">
      <header data-tauri-drag-region className={cx('border-line flex h-14 shrink-0 items-center gap-3 border-b px-3', device === 'mac' && 'pl-22')}>
        <IconButton label="3D-Ansicht schließen" onClick={onClose}>
          <X />
        </IconButton>
        <div className="money mx-auto flex items-center gap-3 text-sm font-semibold">
          <span className={SIDE_TEXT[shown.sides[0]]}>{score[0]}</span>
          <span className="flex flex-col items-center">
            <span className="text-lg leading-5">{clock(Math.max(0, seconds))}</span>
            <span className="text-dim text-[11px] leading-4 font-normal">
              Runde {round} von {report.rounds.length}
            </span>
          </span>
          <span className={SIDE_TEXT[shown.sides[1]]}>{score[1]}</span>
        </div>
        <Button variant={quiz ? 'accent' : 'secondary'} aria-pressed={quiz} onClick={() => setQuiz(!quiz)}>
          <CircleHelp className="size-4" aria-hidden /> <span className="max-md:sr-only">Übungsmodus</span>
        </Button>
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <canvas ref={canvas} aria-label="Match in 3D" className="absolute inset-0 size-full touch-none" />
        {failed && <ErrorText className="text-warn absolute inset-x-0 top-1/3 text-center">Dieses Gerät kann kein 3D anzeigen.</ErrorText>}
        {blind > 0 && <div aria-hidden className="pointer-events-none absolute inset-0 bg-white" style={{ opacity: blind }} />}
        {mode === 'eyes' && <Crosshair className="text-accent pointer-events-none absolute inset-0 m-auto size-5" aria-hidden />}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3">
          {teams.map((team) => (
            <ul key={team} className={cx('pointer-events-auto w-46 space-y-1 max-md:w-24', team === 1 && 'order-3')}>
              {report.players.map((player, index) =>
                player.team === team ? (
                  <PlayerRow
                    key={player.steamId}
                    name={player.name}
                    pose={poses[index] ?? null}
                    side={shown.sides[team]}
                    isMe={index === card.me}
                    isFocused={index === focus}
                    onClick={() => choose(index)}
                  />
                ) : null,
              )}
            </ul>
          ))}
          <div className="order-2 flex min-w-0 flex-1 flex-col items-center gap-2">
            <Chance value={chance} />
            <ul className="flex flex-col items-center gap-1">
              <AnimatePresence initial={false}>
                {feed.map((kill) => (
                  <Kill key={`${kill.tick}-${kill.victim}`} kill={kill} details={details} />
                ))}
              </AnimatePresence>
            </ul>
          </div>
        </div>
        <AnimatePresence>
          {scene && (
            <motion.aside
              key={`${scene.round}-${scene.tick}-${scene.title}`}
              initial={{ opacity: 0, y: 24, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12 }}
              className="border-line bg-surface/95 absolute bottom-3 left-1/2 w-[min(30rem,calc(100%-1.5rem))] -translate-x-1/2 rounded-2xl border p-3.5"
            >
              <h2 className="flex items-center gap-2 font-semibold">
                {scene.fromAi ? <Sparkles className="text-accent size-4" aria-hidden /> : scene.good ? <ThumbsUp className="text-accent size-4" aria-hidden /> : <CircleX className="text-warn size-4" aria-hidden />}
                {scene.title}
              </h2>
              <p className="text-soft mt-1">{scene.text}</p>
              {scene.better && (
                <p className="mt-1.5 flex gap-2">
                  <Lightbulb className="text-accent mt-0.5 size-4 shrink-0" aria-hidden />
                  {scene.better}
                </p>
              )}
            </motion.aside>
          )}
          {asked && <Question key={`${asked.round}-${asked.tick}-${asked.title}`} scene={asked} count={answered.size} all={questions.length} onDone={() => continueAfter(asked)} />}
        </AnimatePresence>
      </div>
      <footer className="border-line shrink-0 space-y-2 border-t px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Timeline from={from} to={to} tick={tick} kills={report.kills.filter((kill) => kill.round === round)} scenes={own} planted={shown.planted} details={details} onSeek={seek} onScene={openScene} />
        <div className="scroll-row flex items-center gap-2">
          <IconButton label="Vorige Runde" disabled={round === 1} onClick={() => openRound(round - 1)}>
            <ChevronLeft />
          </IconButton>
          <Button variant="accent" aria-label={playing ? 'Anhalten' : 'Abspielen'} className="w-11 px-0!" onClick={() => (tick >= to ? openRound(round) : setPlaying(!playing))}>
            {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
          </Button>
          <IconButton label="Nächste Runde" disabled={round === report.rounds.length} onClick={() => openRound(round + 1)}>
            <ChevronRight />
          </IconButton>
          <span className="border-line inline-flex shrink-0 rounded-full border">
            <Segmented label="Tempo" value={speed} onChange={setSpeed} options={SPEEDS.map((value) => ({ value, label: `${value.replace('.', ',')}×` }))} />
          </span>
          <span className="border-line inline-flex shrink-0 rounded-full border">
            <Segmented
              label="Kamera"
              value={mode}
              onChange={(value) => {
                setMode(value)
                arena.current?.recenter()
              }}
              options={[
                { value: 'free', label: <CameraLabel icon={<Move3d />} text="Frei" /> },
                { value: 'follow', label: <CameraLabel icon={<Focus />} text="Folgen" /> },
                { value: 'eyes', label: <CameraLabel icon={<Eye />} text="Aus den Augen" /> },
              ]}
            />
          </span>
          {quiz && (
            <Button onClick={nextQuestion} disabled={answered.size >= questions.length}>
              <SkipForward className="size-4" aria-hidden /> Nächste Frage
            </Button>
          )}
          <div className="ml-auto flex shrink-0 gap-1" aria-label="Runden">
            {report.rounds.map((each) => (
              <button
                key={each.number}
                type="button"
                aria-label={`Runde ${each.number}, ${each.winner === 't' ? 'T' : 'CT'} gewinnt`}
                aria-current={each.number === round ? 'true' : undefined}
                onClick={() => openRound(each.number)}
                className={cx('money touch:h-9 touch:w-8 relative h-7 w-6 rounded-md text-[11px]', each.number === round ? 'bg-active text-ink font-semibold' : 'text-dim hover:bg-surface')}
              >
                {each.number}
                <span aria-hidden className={cx('absolute inset-x-1 bottom-0.5 h-0.5 rounded-full', SIDE_FILL[each.winner])} />
              </button>
            ))}
          </div>
        </div>
      </footer>
    </div>
  )
}

const CameraLabel = ({ icon, text }: { icon: React.ReactNode; text: string }) => (
  <span className="flex items-center gap-1.5 [&_svg]:size-3.5">
    {icon} {text}
  </span>
)

function blindness({ blinds }: Recording, player: number, tick: number) {
  const active = blinds.filter(([at, ticks, victim]) => victim === player && tick >= at && tick < at + ticks)
  return Math.max(0, ...active.map(([at, ticks]) => Math.min(1, (at + ticks - tick) / (ticks * NEAR_BLIND))))
}

function PlayerRow({ name, pose, side, isMe, isFocused, onClick }: { name: string; pose: Pose | null; side: 't' | 'ct'; isMe: boolean; isFocused: boolean; onClick: () => void }) {
  const alive = !!pose?.alive
  return (
    <li>
      <button
        type="button"
        aria-pressed={isFocused}
        onClick={onClick}
        className={cx('bg-surface/85 hover:bg-raised relative w-full overflow-hidden rounded-lg border px-2 py-1 text-left', isFocused ? 'border-accent' : 'border-line', !alive && 'opacity-45')}
      >
        <span aria-hidden className={cx('absolute inset-y-0 left-0 origin-left opacity-20', SIDE_FILL[side])} style={{ width: `${alive ? pose.health : 0}%` }} />
        <span className="relative flex items-center gap-1.5">
          <span className={cx('min-w-0 flex-1 truncate font-medium', isMe && 'text-accent')}>{name}</span>
          {pose?.bomb && alive && <Bomb className="text-warn size-3 shrink-0" aria-label="hat die Bombe" />}
          {alive && pose.armor > 0 && <Shield className="text-dim size-3 shrink-0 max-md:hidden" aria-label="Weste" />}
          <span className="money text-[11px]">{alive ? pose.health : '✕'}</span>
        </span>
        <span className="money text-dim relative flex justify-between text-[10px] leading-3.5 max-md:hidden">
          <span className="truncate">{alive ? pose.weapon : 'ausgeschaltet'}</span>
          <span>{pose ? `${pose.money} $` : ''}</span>
        </span>
      </button>
    </li>
  )
}

const Chance = ({ value }: { value: number }) => (
  <div role="img" aria-label={`Siegchance T ${Math.round(value * 100)} Prozent`} className="w-full max-w-56">
    <div className="bg-info flex h-1.5 overflow-hidden rounded-full">
      <motion.span className="bg-warn block h-full" animate={{ width: `${value * 100}%` }} />
    </div>
    <p className="money mt-0.5 flex justify-between text-[10px]">
      <span className="text-warn">{Math.round(value * 100)} %</span>
      <span className="text-info">{Math.round((1 - value) * 100)} %</span>
    </p>
  </div>
)

function Kill({ kill, details: { report } }: { kill: MatchKill; details: MatchDetails }) {
  const nameOf = (player: number) => <span className={cx('max-w-28 truncate font-medium', SIDE_TEXT[sideOf(report, kill.round, player)])}>{report.players[player]!.name}</span>
  return (
    <motion.li layout initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="bg-surface/90 flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs">
      {kill.killer !== null && nameOf(kill.killer)}
      <span className="text-soft">{kill.weapon}</span>
      {kill.headshot && <Crosshair className="text-bad size-3" aria-label="Kopftreffer" />}
      {nameOf(kill.victim)}
    </motion.li>
  )
}

function Timeline({ from, to, tick, kills, scenes, planted, details: { report }, onSeek, onScene }: {
  from: number
  to: number
  tick: number
  kills: MatchKill[]
  scenes: Scene[]
  planted: number | null
  details: MatchDetails
  onSeek: (tick: number) => void
  onScene: (scene: Scene) => void
}) {
  const at = (value: number) => `${Math.min(100, Math.max(0, ((value - from) / Math.max(1, to - from)) * 100))}%`
  return (
    <div className="relative h-9">
      <div className="absolute inset-x-0 top-0 h-4">
        {scenes.map((scene) => (
          <motion.button
            key={`${scene.tick}-${scene.title}`}
            type="button"
            title={scene.title}
            aria-label={`Zur Szene: ${scene.title}`}
            whileHover={{ scale: 1.4 }}
            onClick={() => onScene(scene)}
            style={{ left: at(scene.tick) }}
            className={cx('absolute top-0 -ml-2 flex size-4 items-center justify-center rounded-full [&_svg]:size-3', scene.good || scene.fromAi ? 'text-accent' : 'text-warn')}
          >
            {scene.fromAi ? <Sparkles /> : scene.good ? <ThumbsUp /> : <CircleX />}
          </motion.button>
        ))}
      </div>
      <div className="bg-raised absolute inset-x-0 top-5.5 h-1.5 rounded-full">
        <span className="bg-soft absolute inset-y-0 left-0 rounded-full" style={{ width: at(tick) }} />
        {kills.map((kill) => (
          <span
            key={`${kill.tick}-${kill.victim}`}
            aria-hidden
            style={{ left: at(kill.tick) }}
            className={cx('absolute -top-1 h-3.5 w-0.5', kill.killer === null ? 'bg-idle' : SIDE_FILL[sideOf(report, kill.round, kill.killer)])}
          />
        ))}
        {planted !== null && <Bomb className="text-bad absolute -top-1 -ml-1.5 size-3.5" style={{ left: at(planted) }} aria-hidden />}
      </div>
      <input
        type="range"
        aria-label="Stelle in der Runde"
        min={from}
        max={to}
        step={8}
        value={tick}
        onChange={(event) => onSeek(Number(event.target.value))}
        className="accent-accent absolute inset-x-0 top-4 h-5 w-full cursor-pointer appearance-none bg-transparent"
      />
    </div>
  )
}

