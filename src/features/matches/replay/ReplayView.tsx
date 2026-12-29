import { ChevronLeft, ChevronRight, CircleHelp, CircleX, Eye, Focus, Lightbulb, Map as MapIcon, Maximize, Minimize, Orbit, Pause, Plane, Play, ScanEye, SkipForward, Sparkles, ThumbsUp, Volume2, VolumeX, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { MatchDetails } from '@/bindings/MatchDetails'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Ring } from '@/components/ui/Effects'
import { ErrorText, Reveal, Spinner } from '@/components/ui/Motion'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { usePlatform } from '@/lib/platform'
import { useReplay } from '@/lib/queries'
import { mapName, useMapPicture, useMapPlaces, useWalls, useWorld } from '../maps'
import { type Scene, scenesOf, SIDE_FILL, sideOf, TICKS } from '../model'
import { decode, type Pose, type Recording } from './decode'
import { Arms, Banner, Chance, Defusing, Feed, NamePlate, PLACES, Scoreboard, Squad, squadOf, Vitals } from './hud/Hud'
import { drawRadar } from './hud/radar'
import { Timeline } from './hud/Timeline'
import { Question } from './Question'
import { Cues } from './stage/cues'
import { Sound } from './stage/sound'
import { type CameraMode, type Progress, Stage } from './stage/stage'
import { Story } from './stage/story'

const SPEEDS = ['0.25', '0.5', '1', '2', '4'] as const
type Speed = (typeof SPEEDS)[number]
const MODES: readonly CameraMode[] = ['eyes', 'follow', 'fly', 'above']
const HUD_EVERY_MS = 90
const LEAD_TICKS = 5 * TICKS
const ASK_TICKS = 1.5 * TICKS
const KILL_SHOWN_TICKS = 6 * TICKS
const SCENE_SHOWN_TICKS = 3.5 * TICKS
const JUMP_TICKS = 3 * TICKS
const DEFUSE_TICKS = { kit: 5 * TICKS, bare: 10 * TICKS } as const
const REST_MS = 3_200
const CALM_MS = 1_200
const SLOW_MS = 250
const TAP = { far: 8, long: 400 } as const
const QUIET_KEY = 'skinwatch.replay.quiet'

const isQuiet = () => {
  try {
    return localStorage.getItem(QUIET_KEY) === '1'
  } catch {
    return false
  }
}

export interface Start {
  round: number
  tick?: number
  player?: number
  quiz?: boolean
}

interface Shown {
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
      className="bg-canvas text-ink fixed inset-0 z-40 flex flex-col"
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

function useImage(source: string | undefined) {
  return useMemo(() => {
    if (!source) return null
    const image = new Image()
    image.src = source
    return image
  }, [source])
}

function Player({ details, recording, start, onClose }: { details: MatchDetails; recording: Recording; start: Start; onClose: () => void }) {
  const { report, card } = details
  const { device } = usePlatform()
  const canvas = useRef<HTMLCanvasElement>(null)
  const radar = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage | null>(null)
  const sound = useRef<Sound | null>(null)
  const story = useMemo(() => new Story(recording, report), [recording, report])
  const [round, setRound] = useState(start.round)
  const shown = report.rounds[round - 1]!
  const clockRef = useRef(start.tick === undefined ? shown.live : start.tick - LEAD_TICKS)
  const [hud, setHud] = useState<Shown>({ tick: clockRef.current, poses: [] })
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState<Speed>('1')
  const [focus, setFocus] = useState<number | null>(start.player ?? card.me)
  const [mode, setMode] = useState<CameraMode>(focus === null ? 'above' : 'eyes')
  const [seesThrough, setSeesThrough] = useState(false)
  const [quiet, setQuiet] = useState(isQuiet)
  const [awake, setAwake] = useState(true)
  const [isFull, setFull] = useState(false)
  const [quiz, setQuiz] = useState(!!start.quiz)
  const [answered, setAnswered] = useState<ReadonlySet<Scene>>(new Set())
  const [asked, setAsked] = useState<Scene | null>(null)
  const [failed, setFailed] = useState(false)
  const [progress, setProgress] = useState<Progress>({ part: 0, isDone: false, hasFailed: false })
  const places = useMapPlaces()
  const walls = useWalls(report.map)
  const world = useWorld(report.map)
  const place = places.data?.[report.map]
  const top = useMapPicture(report.map)
  const lower = useMapPicture(`${report.map}${place?.below == null ? '' : '_lower'}`)
  const pictures = { top: useImage(top.data), lower: useImage(lower.data) }
  const isLoaded = !walls.isPending && !world.isPending
  const isReady = progress.isDone || failed
  const scenes = useMemo(() => scenesOf(details, focus), [details, focus])
  const own = useMemo(() => scenes.filter((scene) => scene.round === round), [scenes, round])
  const questions = useMemo(() => (quiz ? scenes.filter(({ good, wrong, fromAi }) => !good && !fromAi && wrong.length > 0) : []), [quiz, scenes])
  const { from, to } = recording.rounds[round - 1]!

  useEffect(() => {
    const isSmall = matchMedia('(pointer: coarse)').matches
    const voice = new Sound(isSmall)
    voice.turn(!isQuiet())
    voice.prepare(recording.weapons)
    sound.current = voice
    let next: Stage | null = null
    try {
      next = new Stage(canvas.current!, story, card.me, isSmall)
    } catch {
      setFailed(true)
    }
    stage.current = next
    return () => {
      stage.current = null
      sound.current = null
      next?.dispose()
      voice.dispose()
    }
  }, [story, recording.weapons, card.me])

  useEffect(() => {
    if (isLoaded) stage.current?.build(walls.data ?? null, world.data ?? null, setProgress)
  }, [isLoaded, story, card.me])

  const touched = useRef({ at: performance.now(), x: 0, y: 0, down: 0 })
  const cues = useMemo(() => new Cues(story), [story])
  const latest = useRef({ round, playing, speed, mode, focus, seesThrough, questions, answered, to, isReady, place, pictures })
  latest.current = { round, playing, speed, mode, focus, seesThrough, questions, answered, to, isReady, place, pictures }
  useEffect(() => {
    let request = 0
    let last = performance.now()
    let told = 0
    const step = (now: number) => {
      request = requestAnimationFrame(step)
      const { round, playing, speed, mode, focus, seesThrough, questions, answered, to, isReady, place, pictures } = latest.current
      const isIdle = isReady && !playing && !stage.current?.isSteered && now - touched.current.at > CALM_MS
      if (isIdle && now - last < SLOW_MS) return
      const passed = Math.min(now - last, 100)
      last = now
      if (playing && isReady) {
        const before = clockRef.current
        clockRef.current = Math.min(before + (passed / 1_000) * TICKS * Number(speed), to)
        const due = questions.find((scene) => scene.round === round && !answered.has(scene) && scene.tick - ASK_TICKS > before && scene.tick - ASK_TICKS <= clockRef.current)
        if (due) {
          setAsked(due)
          setPlaying(false)
        } else if (clockRef.current >= to) setPlaying(false)
      }
      const tick = clockRef.current
      const { current: scene } = stage
      const poses = scene ? scene.show({ round: round - 1, tick, mode, focus, seesThrough }) : report.players.map((_, player) => story.poseOf(round - 1, player, tick))
      if (scene) sound.current?.play(cues.next(round - 1, tick, poses, scene.ears.at, scene.rays), scene.ears, mode === 'eyes' ? focus : null, scene.rays, Number(speed))
      if (radar.current) {
        const sideAt = (player: number) => sideOf(report, round, player)
        const isTurning = mode === 'eyes' || mode === 'follow'
        drawRadar(radar.current, { tick, poses, sideOf: sideAt, focus, me: card.me, isTurning, place, ...pictures, flights: recording.grenades, bomb: story.bombIn(round - 1, tick), sinceShot: (player) => story.since(story.shots[player]!, tick) })
      }
      if (now - told < HUD_EVERY_MS) return
      told = now
      setHud({ tick, poses })
      if (playing && now - touched.current.at > REST_MS) setAwake(false)
    }
    request = requestAnimationFrame(step)
    return () => cancelAnimationFrame(request)
  }, [cues, story, recording, report, card.me])

  const stir = () => void (touched.current.at = performance.now())
  const wake = () => {
    stir()
    sound.current?.wake()
    setAwake(true)
  }
  const jump = (tick: number) => {
    clockRef.current = tick
    sound.current?.hush()
    setHud((current) => ({ ...current, tick }))
  }
  const seek = (tick: number) => {
    jump(Math.min(Math.max(tick, from), to))
    wake()
  }
  const openRound = (number: number, tick?: number) => {
    const next = report.rounds[number - 1]
    if (!next) return
    setRound(number)
    setAsked(null)
    jump(tick ?? next.live)
    setPlaying(true)
  }
  const openScene = (scene: Scene) => {
    setFocus(scene.player)
    openRound(scene.round, scene.tick - LEAD_TICKS)
  }
  const choose = (player: number) => {
    setFocus(player)
    wake()
    if (mode === 'above' || mode === 'fly') setMode('eyes')
  }
  const everyone = [...squadOf(report, 0), ...squadOf(report, 1)]
  const stepPlayer = (way: 1 | -1) => {
    const at = focus === null ? -1 : everyone.indexOf(focus)
    const around = everyone.map((_, index) => everyone[(at + way * (index + 1) + everyone.length * 2) % everyone.length]!)
    const next = around.find((player) => hud.poses[player]?.alive)
    if (next !== undefined) choose(next)
  }
  const look = (next: CameraMode) => {
    setMode(next)
    wake()
    stage.current?.recenter()
    if (focus === null && next !== 'above' && next !== 'fly') setFocus(card.me ?? everyone.find((player) => hud.poses[player]?.alive) ?? 0)
  }
  const turnSound = () => {
    const next = !quiet
    setQuiet(next)
    sound.current?.turn(!next)
    try {
      localStorage.setItem(QUIET_KEY, next ? '1' : '0')
    } catch {
      return
    }
  }
  const fill = () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined)
  useEffect(() => {
    const note = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', note)
    return () => {
      document.removeEventListener('fullscreenchange', note)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    }
  }, [])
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
  const play = () => (clockRef.current >= to ? openRound(round) : setPlaying(!playing))
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || asked) return
    stir()
    if (event.key === 'Tab') wake()
    const isControl = event.target instanceof Element && event.target.closest('button, input')
    const actions: Record<string, () => void> = {
      ArrowLeft: () => seek(clockRef.current - JUMP_TICKS),
      ArrowRight: () => seek(clockRef.current + JUMP_TICKS),
      n: () => openRound(round + 1),
      p: () => openRound(round - 1),
      v: () => look(MODES[(MODES.indexOf(mode) + 1) % MODES.length]!),
      x: () => setSeesThrough(!seesThrough),
      m: turnSound,
      Escape: onClose,
    }
    if (document.fullscreenEnabled) actions.f = fill
    if (!isControl) actions[' '] = play
    if (/^\d$/.test(event.key)) {
      const place = (Number(event.key) + 9) % 10
      const player = squadOf(report, place < PLACES ? 0 : 1)[place % PLACES]
      if (player !== undefined) actions[event.key] = () => choose(player)
    }
    const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key]
    if (!action) return
    wake()
    action()
    event.preventDefault()
  }
  const press = useRef(onKeyDown)
  press.current = onKeyDown
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.target === document.body || frame.current?.contains(event.target as Node)) press.current(event)
    }
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [])
  const onPointerDown = ({ clientX, clientY }: PointerEvent) => Object.assign(touched.current, { x: clientX, y: clientY, down: performance.now() })
  const onPointerUp = ({ clientX, clientY, pointerType }: PointerEvent) => {
    const { x, y, down } = touched.current
    if (Math.hypot(clientX - x, clientY - y) > TAP.far || performance.now() - down > TAP.long) return
    if (pointerType === 'mouse') play()
    else if (awake) setAwake(false)
    else wake()
  }

  const { tick, poses } = hud
  const chance = shown.chances.findLast(([at]) => at <= tick)?.[1] ?? shown.chances[0]?.[1] ?? 0.5
  const feed = report.kills.filter((kill) => kill.round === round && kill.tick <= tick && kill.tick > tick - KILL_SHOWN_TICKS)
  const scene = asked ? undefined : own.find((each) => tick >= each.tick - TICKS && tick <= each.tick + SCENE_SHOWN_TICKS)
  const score = report.rounds[round - 2]?.score ?? [0, 0]
  const isOver = tick >= shown.end
  const isBuying = tick < shown.live
  const isPlanted = shown.planted !== null && tick >= shown.planted && !isOver
  const defusing = isPlanted ? story.defusingIn(round - 1, tick) : null
  const pose = focus === null ? null : (poses[focus] ?? null)
  const isPlayerSeen = focus !== null && (mode === 'eyes' || mode === 'follow')
  const isOpen = awake || !playing || !!asked || !isReady
  useEffect(() => {
    if (!isOpen && bar.current?.contains(document.activeElement)) frame.current?.focus()
  }, [isOpen])
  const until = (kills: typeof report.kills) => kills.filter((kill) => kill.round < round || (kill.round === round && kill.tick <= tick)).length
  const squad = (team: 0 | 1) => <Squad report={report} team={team} poses={poses} side={shown.sides[team]} me={card.me} focus={focus} isBuying={isBuying} onChoose={choose} />

  return (
    <div
      ref={frame}
      tabIndex={-1}
      onPointerMove={({ pointerType }) => (pointerType === 'mouse' ? wake() : stir())}
      onWheel={stir}
      onClickCapture={() => sound.current?.wake()}
      className={cx('relative min-h-0 flex-1 overflow-hidden outline-none', !isOpen && 'cursor-none')}
    >
      <canvas ref={canvas} aria-label="Match in 3D" onPointerDown={onPointerDown} onPointerUp={onPointerUp} className="absolute inset-0 size-full touch-none" />
      {failed && <ErrorText className="text-warn absolute inset-x-0 top-1/3 text-center">Dieses Gerät kann kein 3D anzeigen.</ErrorText>}

      <div className={cx('pointer-events-none absolute inset-x-0 top-0 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]', device === 'mac' && 'pt-3')}>
        <div data-tauri-drag-region className="pointer-events-auto absolute inset-x-0 top-0 h-12 max-md:hidden" />
        <div className="relative flex items-start justify-center gap-2 max-md:gap-1">
          {squad(0)}
          <Scoreboard round={shown} count={report.rounds.length} score={isOver ? shown.score : score} tick={tick} isPlanted={isPlanted}>
            <Chance value={chance} sides={shown.sides} />
          </Scoreboard>
          {squad(1)}
        </div>
        <div className="relative mt-2 flex items-start justify-between gap-3">
          <Radar canvas={radar} isKnown={!!place && mode !== 'above'} />
          <div className="flex min-w-0 flex-col items-end gap-2">
            <div className="pointer-events-auto flex gap-1 lg:absolute lg:-top-18 lg:right-0">
              <Round label={quiet ? 'Ton an (M)' : 'Ton aus (M)'} onClick={turnSound}>
                {quiet ? <VolumeX /> : <Volume2 />}
              </Round>
              {document.fullscreenEnabled && (
                <Round label={isFull ? 'Vollbild verlassen (F)' : 'Vollbild (F)'} onClick={fill} className="max-md:hidden">
                  {isFull ? <Minimize /> : <Maximize />}
                </Round>
              )}
              <Round label="3D-Ansicht schließen" onClick={onClose}>
                <X />
              </Round>
            </div>
            <Feed kills={feed} report={report} focus={focus} />
          </div>
        </div>
        <div className="absolute inset-x-0 top-[calc(100%+0.5rem)] flex flex-col items-center gap-2">
          <AnimatePresence>{isOver && <Banner key={round} round={shown} />}</AnimatePresence>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col">
        <div className="space-y-2.5 pb-3">
          {defusing && (
            <div className="flex justify-center">
              <Defusing name={report.players[defusing.player]!.name} part={defusing.since / (defusing.hasKit ? DEFUSE_TICKS.kit : DEFUSE_TICKS.bare)} />
            </div>
          )}
          <AnimatePresence>
            {scene && (
              <motion.aside
                key={`${scene.round}-${scene.tick}-${scene.title}`}
                initial={{ opacity: 0, y: 24, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12 }}
                className="border-line bg-surface/95 pointer-events-auto mx-auto w-[min(30rem,calc(100%-1.5rem))] rounded-2xl border p-3.5"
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
          {isPlayerSeen && !asked && (
            <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2 px-3 max-sm:grid-cols-[1fr_auto]">
              <span className="justify-self-start">{pose?.alive && <Vitals pose={pose} />}</span>
              <span className="flex min-w-0 max-sm:order-first max-sm:col-span-2 max-sm:justify-center">
                <NamePlate
                  name={report.players[focus]!.name}
                  side={sideOf(report, round, focus)}
                  isMe={focus === card.me}
                  kills={until(report.kills.filter(({ killer }) => killer === focus))}
                  deaths={until(report.kills.filter(({ victim }) => victim === focus))}
                  isDead={!!pose && !pose.alive}
                  onStep={stepPlayer}
                />
              </span>
              <span className="justify-self-end">{pose?.alive && <Arms pose={pose} />}</span>
            </div>
          )}
        </div>
        <Reveal show={isOpen} className="pointer-events-auto">
          <div ref={bar} className="border-line bg-canvas/92 space-y-1.5 border-t px-3 pt-1.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
            <Timeline from={from} to={to} tick={tick} kills={report.kills.filter((kill) => kill.round === round)} scenes={own} round={shown} focus={focus} report={report} onSeek={seek} onScene={openScene} />
            <div className="scroll-row flex items-center gap-2">
              <IconButton label="Vorige Runde" disabled={round === 1} onClick={() => openRound(round - 1)}>
                <ChevronLeft />
              </IconButton>
              <Button variant="accent" aria-label={playing ? 'Anhalten' : 'Abspielen'} className="w-11 px-0!" onClick={play}>
                {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
              </Button>
              <IconButton label="Nächste Runde" disabled={round === report.rounds.length} onClick={() => openRound(round + 1)}>
                <ChevronRight />
              </IconButton>
              <span className="border-line inline-flex shrink-0 rounded-full border">
                <Segmented
                  label="Kamera"
                  value={mode}
                  onChange={look}
                  options={[
                    { value: 'eyes', label: <CameraLabel icon={<Eye />} text="Augen" /> },
                    { value: 'follow', label: <CameraLabel icon={<Focus />} text="Folgen" /> },
                    { value: 'fly', label: <CameraLabel icon={<Plane />} text="Flug" /> },
                    { value: 'above', label: <CameraLabel icon={<Orbit />} text="Oben" /> },
                  ]}
                />
              </span>
              <Button aria-pressed={seesThrough} title="Spieler durch Wände sehen (X)" variant={seesThrough ? 'accent' : 'secondary'} className="px-3" onClick={() => setSeesThrough(!seesThrough)}>
                <ScanEye className="size-4" aria-hidden /> Röntgen
              </Button>
              <span className="border-line inline-flex shrink-0 rounded-full border">
                <Segmented label="Tempo" value={speed} onChange={setSpeed} options={SPEEDS.map((value) => ({ value, label: `${value.replace('.', ',')}×` }))} />
              </span>
              <Button variant={quiz ? 'accent' : 'secondary'} aria-pressed={quiz} onClick={() => setQuiz(!quiz)}>
                <CircleHelp className="size-4" aria-hidden /> Übungsmodus
              </Button>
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
          </div>
        </Reveal>
      </div>

      <AnimatePresence>
        {!isReady && (
          <motion.div exit={{ opacity: 0, transition: { duration: 0.5 } }} role="status" className="bg-canvas absolute inset-0 flex flex-col items-center justify-center gap-4">
            {top.data && <img src={top.data} alt="" draggable={false} className="absolute inset-0 size-full scale-110 object-cover opacity-20 blur-md" />}
            <Ring value={(walls.isPending ? 0.04 : 0.3) + (world.isPending ? 0 : 0.3) + progress.part * 0.35} className="size-20">
              <MapIcon className="text-accent size-6" aria-hidden />
            </Ring>
            <p className="relative text-base font-semibold">{mapName(report.map)} wird aufgebaut</p>
            <Button className="relative" onClick={onClose}>
              Zurück
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

const Round = ({ label, className, children, onClick }: { label: string; className?: string; children: ReactNode; onClick: () => void }) => (
  <IconButton label={label} onClick={onClick} className={cx('bg-canvas/78 text-soft size-9 border border-white/8', className)}>
    {children}
  </IconButton>
)

const Radar = ({ canvas, isKnown }: { canvas: React.RefObject<HTMLCanvasElement | null>; isKnown: boolean }) => (
  <div className={cx('bg-canvas/72 size-46 shrink-0 overflow-hidden rounded-full border border-white/12 compact:size-28', !isKnown && 'invisible')}>
    <canvas ref={canvas} aria-label="Radar" className="size-full" />
  </div>
)

const CameraLabel = ({ icon, text }: { icon: ReactNode; text: string }) => (
  <span className="flex items-center gap-1.5 [&_svg]:size-3.5">
    {icon} {text}
  </span>
)
