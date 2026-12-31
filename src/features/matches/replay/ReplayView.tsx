import { ChevronLeft, ChevronRight, CircleX, Eye, Focus, Hand, Lightbulb, Map as MapIcon, Maximize, Minimize, Minus, Orbit, Pause, Plane, Play, Plus, ScanEye, SkipForward, Sparkles, StepBack, StepForward, ThumbsUp, Volume2, VolumeX, X, ZoomIn } from 'lucide-react'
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
import { useReplay, useWornSkins } from '@/lib/queries'
import { type Clip, foesOf, highlightsOf, mistakesOf, notesOf, percent, tempoAt, verdictOf } from '../highlights'
import { mapName, useMapPicture, useMapPlaces, useWalls, useWorld, viewerPage } from '../maps'
import { type Scene, scenesOf, sideOf, TICKS } from '../model'
import { decode, type Pose, type Recording, type Skin, wornBy } from './decode'
import { Arms, Banner, Chance, Defusing, Feed, Jump, NamePlate, PLACES, Scoreboard, Squad, squadOf, Vitals } from './hud/Hud'
import { drawAhead } from './hud/icons'
import { drawRadar } from './hud/radar'
import { type Shelf, SkinsDialog } from './hud/Skins'
import { chanceAt, jumpAt, Rounds, Timeline } from './hud/Timeline'
import { Question } from './Question'
import { type Phase, type Playlist, Reel, ReelEnd } from './Reel'
import { Score } from './original/score'
import { openBook } from './original/voices'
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
const CLIP_SHOWN_TICKS = 3.5 * TICKS
const JUMP_TICKS = 3 * TICKS
const FRAME_TICKS = 2
const ZOOM_STEP = Math.SQRT2
const DEFUSE_TICKS = { kit: 5 * TICKS, bare: 10 * TICKS } as const
const REST_MS = 3_200
const CALM_MS = 1_200
const SLOW_MS = 250
const TAP = { far: 8, long: 400 } as const
const QUIET_KEY = 'skinwatch.replay.quiet'
const NO_SKINS: Skin[] = []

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
  list?: Playlist
}

interface Shown {
  tick: number
  poses: (Pose | null)[]
  zoom: number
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
  const originals = useRef<Score | null>(null)
  const story = useMemo(() => new Story(recording, report), [recording, report])
  const [round, setRound] = useState(start.round)
  const shown = report.rounds[round - 1]!
  const [list, setList] = useState<Playlist | null>(start.list ?? null)
  const [phase, setPhase] = useState<Phase>('title')
  const clip = list?.clips[list.at] ?? null
  const clockRef = useRef(clip ? clip.start : start.tick === undefined ? shown.live : start.tick - LEAD_TICKS)
  const [hud, setHud] = useState<Shown>({ tick: clockRef.current, poses: [], zoom: 1 })
  const [playing, setPlaying] = useState(!list)
  const [speed, setSpeed] = useState<Speed>('1')
  const [focus, setFocus] = useState(start.player ?? card.me ?? squadOf(report, 0)[0] ?? 0)
  const [mode, setMode] = useState<CameraMode>('eyes')
  const [seesThrough, setSeesThrough] = useState(false)
  const [quiet, setQuiet] = useState(isQuiet)
  const [awake, setAwake] = useState(!list)
  const [isFull, setFull] = useState(false)
  const [quiz, setQuiz] = useState(!!start.quiz)
  const [answered, setAnswered] = useState<ReadonlySet<Scene>>(new Set())
  const [asked, setAsked] = useState<Scene | null>(null)
  const [rack, setRack] = useState<{ player: number; first: Skin | null; wasPlaying: boolean } | null>(null)
  const [failed, setFailed] = useState(false)
  const [beat, setBeat] = useState(0)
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
  const clips = useMemo(() => ({ good: highlightsOf(report, focus), bad: mistakesOf(details, focus), notes: focus === card.me ? notesOf(details) : [] }), [details, report, focus, card.me])
  const own = useMemo(() => Object.values(clips).flat().filter((each) => each.round === round), [clips, round])
  const questions = useMemo(() => {
    const all = quiz ? scenesOf(details, focus).filter(({ good, wrong, fromAi }) => !good && !fromAi && wrong.length > 0) : []
    return all.filter((scene, index) => all.findIndex(({ tick, title }) => tick === scene.tick && title === scene.title) === index)
  }, [quiz, details, focus])
  const { from, to } = recording.rounds[round - 1]!
  const near = asked || list || quiz ? undefined : own.find((each) => hud.tick >= each.tick - TICKS && hud.tick <= each.tick + CLIP_SHOWN_TICKS)
  const scene = clip ?? near
  const foes = useMemo(() => (scene ? foesOf(scene) : []), [scene])

  useEffect(() => {
    const isSmall = matchMedia('(pointer: coarse)').matches
    const voice = new Sound(isSmall)
    voice.turn(!isQuiet())
    voice.prepare(recording.weapons)
    void drawAhead(recording)
    sound.current = voice
    let next: Stage | null = null
    try {
      const scene = (next = new Stage(canvas.current!, story, card.me, isSmall))
      void scene.furnish(viewerPage).then(async () => {
        const book = scene.things && (await openBook().catch(() => null))
        if (!book || !scene.things || sound.current !== voice) return
        const score = new Score(story, book, scene.things)
        if ((await voice.equip(book)) && sound.current === voice) originals.current = score
      })
    } catch {
      setFailed(true)
    }
    stage.current = next
    return () => {
      stage.current = null
      sound.current = originals.current = null
      next?.dispose()
      voice.dispose()
    }
  }, [story, recording.weapons, card.me])

  const skins = recording.skins ?? NO_SKINS
  const known = useWornSkins(card.id, skins).data
  const shelf = useMemo<Shelf>(() => new Map(skins.flatMap((skin, index) => (known?.[index] ? [[skin, known[index]]] : []))), [skins, known])
  useEffect(() => {
    stage.current?.dress(new Map([...shelf].map(([skin, { item, colors }]) => [skin, { name: item.name, colors, wear: skin.wear, seed: skin.seed }])))
  }, [shelf, story, card.me])

  useEffect(() => {
    if (walls.data) stage.current?.trace(walls.data)
  }, [walls.data, story, card.me])
  useEffect(() => {
    if (isLoaded) stage.current?.build(walls.data ?? null, world.data ?? null, setProgress)
  }, [isLoaded, story, card.me])

  const touched = useRef({ at: performance.now(), x: 0, y: 0, down: 0 })
  const cues = useMemo(() => new Cues(story), [story])
  const until = clip && phase === 'run' ? Math.min(clip.end, to) : to
  const finish = () => {
    if (clip && phase === 'run') setPhase('outro')
    else if (!list && round < report.rounds.length) return openRound(round + 1)
    setPlaying(false)
  }
  const isCard = !!list && (phase === 'title' || phase === 'outro')
  const slowed = clip && phase === 'run' ? clip : null
  const latest = useRef({ round, playing, speed, mode, focus, seesThrough, foes, slowed, questions, answered, until, finish, isCard, isReady, place, pictures })
  latest.current = { round, playing, speed, mode, focus, seesThrough, foes, slowed, questions, answered, until, finish, isCard, isReady, place, pictures }
  useEffect(() => {
    let request = 0
    let last = performance.now()
    let told = 0
    const step = (now: number) => {
      request = requestAnimationFrame(step)
      const { round, playing, speed, mode, focus, seesThrough, foes, slowed, questions, answered, until, finish, isCard, isReady, place, pictures } = latest.current
      const isIdle = isReady && !playing && !stage.current?.isSteered && now - touched.current.at > CALM_MS
      if (isIdle && now - last < SLOW_MS) return
      const passed = Math.min(now - last, 100)
      last = now
      const tempo = Number(speed) * (slowed ? tempoAt(slowed, clockRef.current) : 1)
      if (playing && isReady) {
        const before = clockRef.current
        clockRef.current = Math.min(before + (passed / 1_000) * TICKS * tempo, Math.max(before, until))
        const due = questions.find((scene) => scene.round === round && !answered.has(scene) && scene.tick - ASK_TICKS > before && scene.tick - ASK_TICKS <= clockRef.current)
        if (due) {
          setAsked(due)
          setPlaying(false)
        } else if (clockRef.current >= until) finish()
      }
      const tick = clockRef.current
      const { current: scene } = stage
      const poses = scene ? scene.show({ round: round - 1, tick, mode, focus, seesThrough, foes, isHeld: !playing }) : report.players.map((_, player) => story.poseOf(round - 1, player, tick))
      if (scene) {
        const { ears, rays } = scene
        const own = mode === 'eyes' ? focus : null
        sound.current?.play(originals.current?.next(round - 1, tick, poses, own, ears.at, rays) ?? cues.next(round - 1, tick, poses, ears.at, rays), ears, own, rays, tempo)
      }
      if (radar.current) {
        const sideAt = (player: number) => sideOf(report, round, player)
        const isTurning = mode === 'eyes' || mode === 'follow'
        drawRadar(radar.current, { tick, poses, sideOf: sideAt, focus, me: card.me, isTurning, place, ...pictures, flights: recording.grenades, bomb: story.bombIn(round - 1, tick), sinceShot: (player) => story.since(story.shots[player]!, tick) })
      }
      if (now - told < HUD_EVERY_MS) return
      told = now
      setHud({ tick, poses, zoom: scene?.zoomed ?? 1 })
      if ((playing || isCard) && now - touched.current.at > REST_MS) setAwake(false)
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
    if (list) setPhase('free')
    wake()
  }
  const isResting = isCard || (list && phase === 'done')
  const stepFrame = (way: 1 | -1) => {
    if (isResting) return
    setPlaying(false)
    seek(Math.round(clockRef.current) + way * FRAME_TICKS)
  }
  const skip = (way: 1 | -1) => !isResting && seek(clockRef.current + way * JUMP_TICKS)
  const zoom = (factor: number) => {
    stage.current?.zoom(factor)
    stir()
  }
  const unzoom = () => {
    stage.current?.unzoom()
    stir()
  }
  useEffect(() => {
    if (!playing) sound.current?.hush()
  }, [playing])
  const openRound = (number: number, tick?: number) => {
    const next = report.rounds[number - 1]
    if (!next) return
    setList(null)
    setRound(number)
    setAsked(null)
    jump(tick ?? next.live)
    setPlaying(true)
  }
  const openList = (next: Playlist) => {
    const first = next.clips[next.at]
    if (!first) return
    setList(next)
    setPhase('title')
    setPlaying(false)
    setAsked(null)
    setQuiz(false)
    setFocus(first.player)
    setMode('eyes')
    setRound(first.round)
    jump(first.start)
    stir()
  }
  const openKind = (kind: Playlist['kind']) => openList({ kind, clips: clips[kind], at: 0 })
  const stepClip = (way: 1 | -1) => list && openList({ ...list, at: list.at + way })
  const turnClip = () => {
    if (!list) return
    if (phase === 'title') {
      setPhase('run')
      setPlaying(true)
    } else if (list.at + 1 < list.clips.length) stepClip(1)
    else setPhase('done')
  }
  const choose = (player: number) => {
    setFocus(player)
    wake()
    if (mode === 'above' || mode === 'fly') setMode('eyes')
  }
  const everyone = [...squadOf(report, 0), ...squadOf(report, 1)]
  const stepPlayer = (way: 1 | -1) => {
    const at = everyone.indexOf(focus)
    const around = everyone.map((_, index) => everyone[(at + way * (index + 1) + everyone.length * 2) % everyone.length]!)
    const next = around.find((player) => hud.poses[player]?.alive)
    if (next !== undefined) choose(next)
  }
  const look = (next: CameraMode) => {
    setMode(next)
    wake()
    stage.current?.recenter()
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
  const showOnly = (next: 'all' | 'quiz' | Playlist['kind']) => {
    if (next === 'good' || next === 'bad') return openKind(next)
    setList(null)
    setQuiz(next === 'quiz')
    setPlaying(true)
  }
  const openRack = () => {
    const skin = hud.poses[focus]?.skin ?? null
    if (!wornBy(recording, focus).some((each) => shelf.has(each))) return
    setRack({ player: focus, first: skin, wasPlaying: playing })
    setPlaying(false)
  }
  const closeRack = () => {
    setRack(null)
    if (rack?.wasPlaying) setPlaying(true)
  }
  const isFirst = useRef(true)
  useEffect(() => {
    if (!isFirst.current) return
    isFirst.current = false
    frame.current?.focus()
    if (start.quiz) nextQuestion()
  })
  const play = () => {
    if (list && (phase === 'title' || phase === 'outro')) turnClip()
    else if (list && phase === 'done') openList({ ...list, at: 0 })
    else if (clockRef.current >= to) openRound(round)
    else {
      setPlaying(!playing)
      setBeat(beat + 1)
    }
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || asked) return
    stir()
    if (event.key === 'Tab') wake()
    const isControl = event.target instanceof Element && event.target.closest('button, input')
    const actions: Record<string, () => void> = {
      ArrowLeft: () => (event.shiftKey ? stepFrame(-1) : skip(-1)),
      ArrowRight: () => (event.shiftKey ? stepFrame(1) : skip(1)),
      '+': () => zoom(ZOOM_STEP),
      '=': () => zoom(ZOOM_STEP),
      '-': () => zoom(1 / ZOOM_STEP),
      z: unzoom,
      n: () => openRound(round + 1),
      p: () => openRound(round - 1),
      v: () => look(MODES[(MODES.indexOf(mode) + 1) % MODES.length]!),
      x: () => setSeesThrough(!seesThrough),
      m: turnSound,
      h: () => openKind('good'),
      e: () => openKind('bad'),
      i: openRack,
      ',': () => stepClip(-1),
      '.': () => stepClip(1),
      Escape: list ? () => setList(null) : onClose,
    }
    if (document.fullscreenEnabled) actions.f = fill
    if (mode === 'fly') delete actions.e
    if (mode === 'eyes' && !playing && !isCard) for (const key of 'wasd') actions[key] = () => setMode('fly')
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
      const { target } = event
      if (target === document.body || (target instanceof Element && frame.current?.contains(target) && !target.closest('dialog'))) press.current(event)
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
  const change = isCard ? null : jumpAt(shown, sideOf(report, round, focus), tick)
  const feed = report.kills.filter((kill) => kill.round === round && kill.tick <= tick && kill.tick > tick - KILL_SHOWN_TICKS)
  const score = report.rounds[round - 2]?.score ?? [0, 0]
  const isOver = tick >= shown.end
  const isBuying = tick < shown.live
  const isPlanted = shown.planted !== null && tick >= shown.planted && !isOver
  const defusing = isPlanted ? story.defusingIn(round - 1, tick) : null
  const pose = poses[focus] ?? null
  const isPlayerSeen = mode === 'eyes' || mode === 'follow'
  const isOpen = awake || (!playing && !isCard) || !!asked || !isReady
  const isFree = isReady && !isCard && !asked && !rack && !(list && phase === 'done')
  const isZoomed = Math.abs(hud.zoom - 1) > 0.04
  useEffect(() => {
    if (!isOpen && bar.current?.contains(document.activeElement)) frame.current?.focus()
  }, [isOpen])
  const soFar = (kills: typeof report.kills) => kills.filter((kill) => kill.round < round || (kill.round === round && kill.tick <= tick)).length
  const squad = (team: 0 | 1) => <Squad report={report} team={team} poses={poses} side={shown.sides[team]} me={card.me} focus={focus} isBuying={isBuying} onChoose={choose} />

  return (
    <div
      ref={frame}
      tabIndex={-1}
      onPointerMove={({ pointerType }) => (pointerType === 'mouse' ? wake() : stir())}
      onWheel={stir}
      onClickCapture={() => sound.current?.wake()}
      onMouseDown={(event) => event.target instanceof Element && event.target.closest('button') && event.preventDefault()}
      className={cx('relative min-h-0 flex-1 overflow-hidden outline-none', !isOpen && 'cursor-none')}
    >
      <canvas ref={canvas} aria-label="Match in 3D" onPointerDown={onPointerDown} onPointerUp={onPointerUp} className="absolute inset-0 size-full touch-none" />
      {failed && <ErrorText className="text-warn absolute inset-x-0 top-1/3 text-center">Dieses Gerät kann kein 3D anzeigen.</ErrorText>}

      <div className={cx('pointer-events-none absolute inset-x-0 top-0 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]', device === 'mac' && 'pt-3')}>
        <div data-tauri-drag-region className="pointer-events-auto absolute inset-x-0 top-0 h-12 max-md:hidden" />
        <div className="relative flex items-start justify-center gap-2 max-md:gap-1">
          {squad(0)}
          <Scoreboard round={shown} count={report.rounds.length} score={isOver ? shown.score : score} tick={tick} isPlanted={isPlanted}>
            <Chance value={chanceAt(shown, 't', tick)} sides={shown.sides} />
          </Scoreboard>
          {squad(1)}
        </div>
        <div className="relative mt-2 flex items-start justify-between gap-3">
          <Radar canvas={radar} isKnown={!!place && mode !== 'above'} />
          <div className="absolute inset-x-0 top-0 flex flex-col items-center gap-2">
            <AnimatePresence>
              {change !== null && <Jump key={change} change={change} />}
              {isFree && !playing && <Held key="held" mode={mode} isTight={change !== null} />}
            </AnimatePresence>
          </div>
          <div className="flex min-w-0 flex-col items-end gap-2">
            <div className="pointer-events-auto flex gap-1 lg:absolute lg:-top-18 lg:right-0">
              {isFree && isZoomed && (
                <Round label="Zurück auf 1×" onClick={unzoom} className="not-flat:hidden">
                  <span className="money text-accent text-[11px]">{level(hud.zoom)}</span>
                </Round>
              )}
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
          <AnimatePresence>
            {isOver && phase !== 'done' && <Banner key={round} round={shown} verdict={verdictOf(report, shown, focus)} isMe={focus === card.me} onNext={!list && round < report.rounds.length ? () => openRound(round + 1) : undefined} />}
          </AnimatePresence>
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
            {near && <Remark key={`${near.round}-${near.tick}-${near.title}`} clip={near} />}
            {asked && <Question key={`${asked.round}-${asked.tick}-${asked.title}`} scene={asked} count={answered.size} all={questions.length} onDone={() => continueAfter(asked)} />}
          </AnimatePresence>
          {list && phase !== 'done' && <Reel list={list} phase={phase} isReady={isReady} isSlow={!!slowed && tempoAt(slowed, tick) < 0.9} isTight={isOpen} report={report} me={card.me} onTurn={turnClip} onStep={stepClip} onLeave={() => setList(null)} />}
          {isPlayerSeen && !asked && (
            <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2 px-3 max-sm:grid-cols-[1fr_auto]">
              <span className="justify-self-start">{pose?.alive && <Vitals pose={pose} />}</span>
              <span className={cx('flex min-w-0 max-sm:order-first max-sm:col-span-2 max-sm:justify-center', list && 'invisible max-sm:hidden')}>
                <NamePlate
                  name={report.players[focus]!.name}
                  side={sideOf(report, round, focus)}
                  isMe={focus === card.me}
                  kills={soFar(report.kills.filter(({ killer }) => killer === focus))}
                  deaths={soFar(report.kills.filter(({ victim }) => victim === focus))}
                  isDead={!!pose && !pose.alive}
                  onStep={stepPlayer}
                />
              </span>
              <span className="justify-self-end">{pose?.alive && <Arms pose={pose} skin={(pose.skin && shelf.get(pose.skin)) ?? null} onOpen={openRack} />}</span>
            </div>
          )}
        </div>
        <Reveal show={isOpen} className="pointer-events-auto">
          <div ref={bar} className="border-line bg-canvas/92 space-y-1 border-t px-3 pt-1.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
            <Rounds report={report} round={round} good={clips.good} bad={clips.bad} onOpen={openRound} />
            <Timeline from={from} to={to} tick={tick} kills={report.kills.filter((kill) => kill.round === round)} clips={own} round={shown} focus={focus} report={report} onSeek={seek} onClip={({ start }) => seek(start)} />
            <div className="scroll-row flex items-center gap-2">
              <IconButton label="Vorige Runde" disabled={round === 1} onClick={() => openRound(round - 1)}>
                <ChevronLeft />
              </IconButton>
              <IconButton label="Ein Bild zurück" title="Ein Bild zurück (Umschalt und Pfeil links)" onClick={() => stepFrame(-1)}>
                <StepBack />
              </IconButton>
              <Button variant="accent" aria-label={playing ? 'Anhalten' : 'Abspielen'} className="w-11 px-0!" onClick={play}>
                {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
              </Button>
              <IconButton label="Ein Bild vor" title="Ein Bild vor (Umschalt und Pfeil rechts)" onClick={() => stepFrame(1)}>
                <StepForward />
              </IconButton>
              <IconButton label="Nächste Runde" disabled={round === report.rounds.length} onClick={() => openRound(round + 1)}>
                <ChevronRight />
              </IconButton>
              <span className="border-line inline-flex shrink-0 rounded-full border">
                <Segmented
                  label="Kamera"
                  value={mode}
                  onChange={look}
                  options={CAMERAS.map(({ value, icon, text }) => ({ value, label: <CameraLabel icon={icon} text={text} isOn={value === mode} /> }))}
                />
              </span>
              <Button aria-pressed={seesThrough} title="Spieler durch Wände sehen (X)" variant={seesThrough ? 'accent' : 'secondary'} className="px-3" onClick={() => setSeesThrough(!seesThrough)}>
                <ScanEye className="size-4" aria-hidden /> Röntgen
              </Button>
              <select aria-label="Tempo" value={speed} onChange={(event) => setSpeed(event.target.value as Speed)} className="border-line bg-surface touch:h-11 h-8 shrink-0 rounded-full border px-2.5">
                {SPEEDS.map((value) => (
                  <option key={value} value={value}>
                    {value.replace('.', ',')}×
                  </option>
                ))}
              </select>
              <span className="border-line inline-flex shrink-0 rounded-full border">
                <Segmented
                  label="Was ansehen"
                  value={quiz ? 'quiz' : list ? list.kind : 'all'}
                  onChange={showOnly}
                  options={[
                    { value: 'all', label: 'Alles' },
                    ...(clips.good.length || list?.kind === 'good' ? [{ value: 'good' as const, label: 'Highlights' }] : []),
                    ...(clips.bad.length || list?.kind === 'bad' ? [{ value: 'bad' as const, label: 'Fehler' }] : []),
                    { value: 'quiz', label: 'Üben' },
                  ]}
                />
              </span>
              {quiz && (
                <Button onClick={nextQuestion} disabled={answered.size >= questions.length}>
                  <SkipForward className="size-4" aria-hidden /> Nächste Frage
                </Button>
              )}
            </div>
          </div>
        </Reveal>
      </div>

      {beat > 0 && (
        <motion.div
          key={beat}
          aria-hidden
          initial={{ opacity: 0.95, scale: 0.7 }}
          animate={{ opacity: 0, scale: 1.2 }}
          transition={{ duration: 0.6, ease: 'easeOut' }}
          className="bg-canvas/70 text-ink pointer-events-none absolute top-1/2 left-1/2 -mt-10 -ml-10 flex size-20 items-center justify-center rounded-full [&_svg]:size-9 [&_svg]:fill-current"
        >
          {playing ? <Play /> : <Pause />}
        </motion.div>
      )}

      <AnimatePresence>
        {isFree && (isOpen || isZoomed) && (
          <motion.div
            role="group"
            aria-label="Zoom"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="bg-canvas/78 absolute top-1/2 right-3 flex -translate-y-1/2 flex-col items-center rounded-full border border-white/8 flat:hidden max-sm:top-2/5"
          >
            <IconButton label="Näher (+)" className="text-soft" onClick={() => zoom(ZOOM_STEP)}>
              <Plus />
            </IconButton>
            <button
              type="button"
              aria-label={`Zoom ${level(hud.zoom)}, zurück auf 1×`}
              title="Zurück auf 1× (Z)"
              disabled={!isZoomed && mode !== 'eyes'}
              onClick={unzoom}
              className={cx('money touch:h-11 h-7 w-full px-1 text-[11px]', isZoomed ? 'text-accent' : 'text-soft')}
            >
              {level(hud.zoom)}
            </button>
            <IconButton label="Weiter weg (-)" className="text-soft" onClick={() => zoom(1 / ZOOM_STEP)}>
              <Minus />
            </IconButton>
          </motion.div>
        )}
      </AnimatePresence>

      <SkinsDialog open={!!rack} owner={report.players[rack?.player ?? focus]!.name} skins={wornBy(recording, rack?.player ?? focus).filter((skin) => shelf.has(skin))} first={rack?.first ?? null} shelf={shelf} onClose={closeRack} />

      <AnimatePresence>
        {list && phase === 'done' && (
          <ReelEnd
            list={list}
            other={clips[list.kind === 'good' ? 'bad' : 'good'].length}
            onAgain={() => openList({ ...list, at: 0 })}
            onOther={() => openKind(list.kind === 'good' ? 'bad' : 'good')}
            onLeave={() => setList(null)}
          />
        )}
      </AnimatePresence>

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

const level = (zoom: number) => `${zoom.toFixed(1).replace('.', ',')}×`

const Held = ({ mode, isTight }: { mode: CameraMode; isTight: boolean }) => (
  <motion.p
    role="status"
    initial={{ opacity: 0, y: -8 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -8 }}
    className={cx('bg-canvas/78 text-soft flex h-8 items-center gap-3 rounded-full border border-white/8 px-3 text-xs [&_svg]:size-3.5', isTight && 'flat:hidden')}
  >
    <span className="text-warn flex items-center gap-1.5 font-semibold">
      <Pause className="fill-current" aria-hidden /> Pause
    </span>
    <span className="flex items-center gap-1.5">
      <Hand aria-hidden /> <span className="max-sm:sr-only">{mode === 'eyes' ? 'Umsehen' : 'Drehen'}</span>
    </span>
    <span className="flex items-center gap-1.5">
      <ZoomIn aria-hidden /> <span className="max-sm:sr-only">Zoomen</span>
    </span>
    {(mode === 'eyes' || mode === 'fly') && (
      <span className="touch:hidden flex items-center gap-1.5">
        <Plane aria-hidden /> <kbd className="money text-ink">WASD</kbd> Fliegen
      </span>
    )}
  </motion.p>
)

const Radar = ({ canvas, isKnown }: { canvas: React.RefObject<HTMLCanvasElement | null>; isKnown: boolean }) => (
  <div className={cx('bg-canvas/72 size-46 shrink-0 overflow-hidden rounded-full border border-white/12 compact:size-28', !isKnown && 'invisible')}>
    <canvas ref={canvas} aria-label="Radar" className="size-full" />
  </div>
)

const CAMERAS: readonly { value: CameraMode; icon: ReactNode; text: string }[] = [
  { value: 'eyes', icon: <Eye />, text: 'Augen' },
  { value: 'follow', icon: <Focus />, text: 'Folgen' },
  { value: 'fly', icon: <Plane />, text: 'Flug' },
  { value: 'above', icon: <Orbit />, text: 'Oben' },
]

const CameraLabel = ({ icon, text, isOn }: { icon: ReactNode; text: string; isOn: boolean }) => (
  <span title={`${text} (V)`} className="flex h-4 items-center gap-1.5 [&_svg]:size-3.5">
    {icon} <span className={cx(!isOn && 'sr-only')}>{text}</span>
  </span>
)

const Remark = ({ clip }: { clip: Clip }) => (
  <motion.aside
    initial={{ opacity: 0, y: 24, scale: 0.96 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    exit={{ opacity: 0, y: 12 }}
    className="border-line bg-surface/95 mx-auto w-[min(30rem,calc(100%-1.5rem))] rounded-2xl border p-3.5"
  >
    <h2 className="flex items-center gap-2 font-semibold">
      {clip.fromAi ? <Sparkles className="text-accent size-4" aria-hidden /> : clip.good ? <ThumbsUp className="text-accent size-4" aria-hidden /> : <CircleX className="text-warn size-4" aria-hidden />}
      <span className="flex-1">{clip.title}</span>
      {clip.change !== null && (
        <span className={cx('money', clip.good ? 'text-accent' : 'text-warn')}>
          {percent(clip.change, clip.good)} <span className="text-dim text-xs font-normal max-md:sr-only">Siegchance</span>
        </span>
      )}
    </h2>
    <p className="text-soft mt-1">{clip.text ?? clip.fact}</p>
    {clip.better && (
      <p className="mt-1.5 flex gap-2">
        <Lightbulb className="text-accent mt-0.5 size-4 shrink-0" aria-hidden />
        {clip.better}
      </p>
    )}
  </motion.aside>
)
