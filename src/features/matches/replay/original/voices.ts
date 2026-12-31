import { Vector3 } from 'three'
import { addressOf, VIEWER_DATA } from 'viewer/lib/asset-layout'
import { readData } from 'viewer/lib/data/catalog'
import type { Rays } from '../world/rays'
import { chance } from '../stage/chance'

type Curve = readonly (readonly [x: number, y: number, before: number, after: number])[]
type Pair = readonly [from: number, to: number]

export interface SoundEvent {
  files: string[]
  volume: number
  volumes?: Pair
  pitch: number
  pitches?: Pair
  far?: Curve
  wide?: Curve
  swell?: Curve
  delay?: number
  up?: number
  wall?: number
  room?: number
  gap?: readonly [seconds: number, reach: number, isPerPlayer: number]
  most?: number
  children?: string[]
  own?: boolean
}

export interface SoundBook {
  sounds: Record<string, SoundEvent>
  guns: Record<string, { rounds: number; sounds: Partial<Record<'shot' | 'quiet' | 'low' | 'zoomIn' | 'zoomOut', string>> }>
  moves: Record<string, Record<string, { duration: number; cues: [at: number, name: string][]; sync?: [string, number, number][] }>>
  packs: Record<string, [file: string, size: number][]>
}

export interface Note {
  sound: string
  player: number | null
  at: Vector3 | null
  after?: number
}

export interface Loop extends Note {
  key: string
}

export interface Notes {
  notes: Note[]
  loops: Loop[]
  items: ReadonlySet<string>
}

export interface Place {
  ear: Vector3
  own: number | null
  rays: Rays | null
  speed: number
}

interface Voice extends Note {
  source: AudioBufferSourceNode
  gain: GainNode
  room: GainNode | null
  direct: GainNode | null
  around: GainNode | null
  panner: PannerNode | null
  tone: BiquadFilterNode | null
}

const WORLD = 'world'
const RING = 'flashbang.ring'
const VOICES = 48
const ROUND = 16
const DULL = 12_000
const SILENT = 0.004
const KEPT = { small: 90, large: 260 } as const
const OPEN = 20_000
const WALLED = 900
const HAZE = 2_600
const BEHIND = 0.45
const ECHO = 0.16
const LATE = 0.25
const MARGIN = 12
const RETRY_MS = 5_000
const CUT = 0.05
const LOUD = 0.5
const DEAF = { tone: 700, share: 0.3 } as const

export const openBook = () => readData<SoundBook>('replay/sounds.json')

export function levelAt(curve: Curve | undefined, x: number): number {
  if (!curve?.length) return 1
  const next = curve.findIndex(([each]) => each > x)
  if (next <= 0) return curve.at(next)![1]
  const [[from, low, , after], [to, high, before]] = [curve[next - 1]!, curve[next]!]
  const long = to - from
  const part = (x - from) / long
  const [square, cube] = [part * part, part * part * part]
  return Math.max(0, (2 * cube - 3 * square + 1) * low + (cube - 2 * square + part) * long * after + (3 * square - 2 * cube) * high + (cube - square) * long * before)
}

export class Voices {
  private readonly packs = new Map<string, ArrayBuffer | null>()
  private readonly spots = new Map<string, readonly [pack: string, from: number, to: number]>()
  private readonly waves = new Map<string, AudioBuffer | Promise<AudioBuffer | null>>()
  private readonly playing = new Set<Voice>()
  private readonly looping = new Map<string, Voice>()
  private readonly recent = new Map<string, { at: Vector3 | null; player: number | null; since: number }[]>()
  private readonly bus: BiquadFilterNode
  private readonly loud: GainNode
  readonly ready: Promise<boolean>
  private own: number | null = null
  private clock = 0
  private last = 0
  private count = 0
  private era = 0
  private kept = 0

  constructor(private readonly context: AudioContext, private readonly out: AudioNode, private readonly room: AudioNode, readonly book: SoundBook, private readonly isSmall: boolean) {
    this.bus = new BiquadFilterNode(context, { type: 'lowpass', frequency: OPEN, Q: 0.3 })
    this.loud = new GainNode(context, { gain: LOUD })
    this.bus.connect(this.loud).connect(out)
    for (const [pack, files] of Object.entries(book.packs)) {
      let from = 0
      for (const [file, size] of files) this.spots.set(file, [pack, from, (from += size)])
    }
    this.ready = this.stock(WORLD)
  }

  private stock(item: string): Promise<boolean> {
    this.packs.set(item, null)
    return fetch(addressOf(`${VIEWER_DATA}replay/sounds/${item}.bin`))
      .then((answer) => (answer.ok ? answer.arrayBuffer() : Promise.reject(new Error(item))))
      .then((bytes) => {
        this.packs.set(item, bytes)
        const { shot, quiet } = this.book.guns[item]?.sounds ?? {}
        for (const name of [shot, quiet]) if (name) this.warm(name)
        return true
      })
      .catch(() => {
        setTimeout(() => this.packs.delete(item), RETRY_MS)
        return false
      })
  }

  private warm(name: string) {
    const { files, children = [] } = this.book.sounds[name]!
    for (const file of files) this.wave(file)
    for (const child of children) this.warm(child)
  }

  private wave(file: string): AudioBuffer | Promise<AudioBuffer | null> | null {
    const known = this.waves.get(file)
    if (known) {
      this.waves.delete(file)
      this.waves.set(file, known)
      return known
    }
    const [pack, from, to] = this.spots.get(file)!
    const bytes = this.packs.get(pack)
    if (!bytes) return null
    const wave = this.context.decodeAudioData(bytes.slice(from, to)).then(
      (buffer) => {
        this.waves.set(file, buffer)
        this.kept += buffer.duration
        this.sweep()
        return buffer
      },
      () => null,
    )
    this.waves.set(file, wave)
    return wave
  }

  private sweep() {
    for (const [file, wave] of this.waves) {
      if (this.kept <= KEPT[this.isSmall ? 'small' : 'large']) return
      if (wave instanceof Promise) continue
      this.waves.delete(file)
      this.kept -= wave.duration
    }
  }

  play({ notes, loops, items }: Notes, place: Place) {
    const { currentTime: now } = this.context
    this.clock += (now - this.last) * place.speed
    this.last = now
    if (place.own !== this.own) this.recover()
    this.own = place.own
    for (const item of items) if (!this.packs.has(item) && item in this.book.packs) void this.stock(item)
    for (const note of notes) this.start(note, place)
    const wanted = new Set(loops.map(({ key }) => key))
    for (const [key, voice] of this.looping) {
      if (wanted.has(key)) continue
      this.looping.delete(key)
      this.stop(voice, CUT * 4)
    }
    for (const loop of loops) {
      const voice = this.looping.get(loop.key)
      if (voice) this.set(Object.assign(voice, { at: loop.at }), this.levels(loop, place))
      else this.start(loop, place, loop.key)
    }
  }

  private isBlocked({ sound, player, at }: Note): boolean {
    const [seconds, reach, isPerPlayer] = this.book.sounds[sound]!.gap ?? [0, 0, 0]
    if (!seconds) return false
    const before = (this.recent.get(sound) ?? []).filter(({ since }) => this.clock - since < seconds)
    const isBlocked = before.some((each) => (reach && !isPerPlayer ? true : each.player === player) && (!reach || !at || !each.at || each.at.distanceTo(at) < reach))
    if (!isBlocked) before.push({ at, player, since: this.clock })
    this.recent.set(sound, before)
    return isBlocked
  }

  private levels({ sound, at }: Note, { ear, rays }: Place) {
    const { far, wide, wall = 0 } = this.book.sounds[sound]!
    const way = at?.clone().sub(ear)
    const away = way?.length() ?? 0
    const isHidden = wall > 0 && !!way && away > 24 && !!rays && !rays.open(ear.x, ear.y, ear.z, way.x, way.y, way.z, 1 - MARGIN / away)
    const share = isHidden ? 1 - BEHIND * wall : 1
    return { level: levelAt(far, away) * share, wide: at ? Math.min(1, wide ? levelAt(wide, away) : 0) : 1, tone: isHidden ? OPEN * (WALLED / OPEN) ** wall : OPEN / (1 + away / HAZE) }
  }

  private set(voice: Voice, { level, wide, tone: cut }: ReturnType<Voices['levels']>, isFirst = false) {
    const { gain, room, direct, around, panner, tone, at, sound } = voice
    const { room: wet = 0 } = this.book.sounds[sound]!
    const now = this.context.currentTime
    const to = (param: AudioParam, value: number) => (isFirst ? (param.value = value) : param.setTargetAtTime(value, now, 0.03))
    to(gain.gain, level)
    if (direct) to(direct.gain, wide)
    if (around) to(around.gain, 1 - wide)
    if (tone) to(tone.frequency, cut)
    if (room) to(room.gain, wet * ECHO * Math.sqrt(level))
    if (!at || !panner) return
    if (panner.positionX) for (const [param, value] of [[panner.positionX, at.x], [panner.positionY, at.y], [panner.positionZ, at.z]] as const) to(param, value)
    else panner.setPosition(at.x, at.y, at.z)
  }

  private start(note: Note, place: Place, key?: string) {
    const event = this.book.sounds[note.sound]
    if (!event || (event.own && note.player !== place.own) || (!key && this.isBlocked(note))) return
    const { files, children = [] } = event
    const follow = () => children.forEach((child) => this.start({ ...note, sound: child }, place))
    const levels = this.levels(note, place)
    if (!files.length || levels.level * event.volume < SILENT) return key ? undefined : follow()
    if (this.playing.size >= VOICES && (note.player === null || note.player !== place.own)) return
    const wave = this.wave(files[Math.floor(chance(this.count++) * files.length)]!)
    if (!wave) return
    const { context, era } = this
    const now = context.currentTime
    const begin = (buffer: AudioBuffer) => {
      if (event.own && note.player !== this.own) return
      this.sing(buffer, note, levels, place.speed, key)
      follow()
    }
    if (!(wave instanceof Promise)) return begin(wave)
    void wave.then((buffer) => {
      const isLate = !key && context.currentTime - now > LATE
      if (buffer && era === this.era && !isLate && !(key && this.looping.has(key))) begin(buffer)
    })
  }

  private sing(buffer: AudioBuffer, note: Note, levels: ReturnType<Voices['levels']>, speed: number, key?: string) {
    const { context, playing } = this
    const { volume, volumes = [0, 0], pitch, pitches = [0, 0], swell, delay = 0, room: wet, most } = this.book.sounds[note.sound]!
    const same = [...playing].filter(({ sound, player }) => sound === note.sound && player === note.player)
    if (most) for (const voice of same.slice(0, Math.max(0, same.length - most + 1))) this.stop(voice)
    const between = ([from, to]: Pair) => from + (to - from) * chance(this.count++)
    const isRing = note.sound.startsWith(RING)
    const source = new AudioBufferSourceNode(context, { buffer, loop: !!key, playbackRate: (pitch + between(pitches)) * (speed < 1 ? 0.55 + speed * 0.45 : 1) })
    const isAround = !!key || levels.wide < 1
    const isRound = !this.isSmall && [...playing].filter(({ panner }) => panner?.panningModel === 'HRTF').length < ROUND
    const voice: Voice = {
      ...note, source,
      gain: new GainNode(context), room: wet ? new GainNode(context) : null,
      direct: key || levels.wide ? new GainNode(context) : null,
      around: isAround ? new GainNode(context) : null,
      tone: key || levels.tone < DULL ? new BiquadFilterNode(context, { type: 'lowpass', Q: 0.4 }) : null,
      panner: isAround ? new PannerNode(context, { panningModel: isRound ? 'HRTF' : 'equalpower', distanceModel: 'linear', rolloffFactor: 0 }) : null,
    }
    this.set(voice, levels, true)
    const begin = context.currentTime + ((note.after ?? 0) + delay) / speed
    const own = new GainNode(context, { gain: volume + between(volumes) })
    if (swell) this.swell(own.gain, own.gain.value, swell, begin)
    const to = isRing ? this.out : this.bus
    const heard = voice.tone ? source.connect(own).connect(voice.tone) : source.connect(own)
    const placed = heard.connect(voice.gain)
    if (voice.direct) placed.connect(voice.direct).connect(to)
    if (voice.around && voice.panner) placed.connect(voice.around).connect(voice.panner).connect(to)
    if (voice.room) heard.connect(voice.room).connect(this.room)
    if (isRing) this.deafen(swell!.at(-1)![0], begin)
    playing.add(voice)
    if (key) this.looping.set(key, voice)
    source.onended = () => void playing.delete(voice)
    source.start(begin)
    if (swell && !swell.at(-1)![1]) source.stop(begin + swell.at(-1)![0])
  }

  private swell(param: AudioParam, volume: number, swell: Curve, begin: number) {
    const long = swell.at(-1)![0]
    param.setValueCurveAtTime(Float32Array.from({ length: 64 }, (_, step) => volume * levelAt(swell, (step / 63) * long)), begin, long)
  }

  private deafen(seconds: number, begin: number) {
    for (const [param, low, high] of [[this.bus.frequency, DEAF.tone, OPEN], [this.loud.gain, DEAF.share * LOUD, LOUD]] as const) {
      param.cancelScheduledValues(begin)
      param.setValueAtTime(low, begin)
      param.setValueAtTime(low, begin + seconds * 0.3)
      param.exponentialRampToValueAtTime(high, begin + seconds)
    }
  }

  private stop({ source, gain }: Voice, fade = CUT) {
    const now = this.context.currentTime
    gain.gain.setTargetAtTime(0, now, fade / 3)
    source.stop(now + fade)
  }

  hush() {
    this.era++
    for (const { source } of this.playing) source.stop()
    this.playing.clear()
    this.looping.clear()
    this.recent.clear()
    this.recover()
  }

  private recover() {
    for (const voice of this.playing) if (voice.sound.startsWith(RING)) this.stop(voice)
    for (const [param, value] of [[this.bus.frequency, OPEN], [this.loud.gain, LOUD]] as const) {
      param.cancelScheduledValues(0)
      param.value = value
    }
  }
}
