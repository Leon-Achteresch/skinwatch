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
  direct: GainNode
  around: GainNode
  panner: PannerNode
  tone: BiquadFilterNode
}

const WORLD = 'world'
const RING = 'flashbang.ring'
const VOICES = 48
const SILENT = 0.004
const KEPT = { small: 90, large: 260 } as const
const OPEN = 20_000
const WALLED = 900
const HAZE = 2_600
const BEHIND = 0.45
const ECHO = 0.16
const LATE = 0.25
const CUT = 0.05
const LOUD = 0.7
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
    this.stock(WORLD)
  }

  stock(item: string) {
    if (this.packs.has(item) || !(item in this.book.packs)) return
    this.packs.set(item, null)
    fetch(addressOf(`${VIEWER_DATA}replay/sounds/${item}.bin`))
      .then((answer) => (answer.ok ? answer.arrayBuffer() : Promise.reject(new Error(item))))
      .then((bytes) => {
        this.packs.set(item, bytes)
        const { shot, quiet } = this.book.guns[item]?.sounds ?? {}
        for (const name of [shot, quiet]) if (name) this.warm(name)
      })
      .catch(() => undefined)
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
    for (const item of items) this.stock(item)
    for (const note of notes) this.start(note, place)
    const wanted = new Set(loops.map(({ key }) => key))
    for (const [key, voice] of this.looping) {
      if (wanted.has(key)) continue
      this.looping.delete(key)
      this.stop(voice, CUT * 4)
    }
    for (const loop of loops) {
      const voice = this.looping.get(loop.key)
      if (voice) this.set(Object.assign(voice, { at: loop.at }), place)
      else this.start(loop, place, loop.key)
    }
  }

  private isBlocked({ sound, player, at }: Note, now: number): boolean {
    const [seconds, reach, isPerPlayer] = this.book.sounds[sound]!.gap ?? [0, 0, 0]
    if (!seconds) return false
    const before = (this.recent.get(sound) ?? []).filter(({ since }) => now - since < seconds)
    const isBlocked = before.some((each) => (reach && !isPerPlayer ? true : each.player === player) && (!reach || !at || !each.at || each.at.distanceTo(at) < reach))
    if (!isBlocked) before.push({ at, player, since: now })
    this.recent.set(sound, before)
    return isBlocked
  }

  private levels({ sound, at }: Note, { ear, rays }: Place) {
    const { far, wide, wall = 0 } = this.book.sounds[sound]!
    const away = at?.distanceTo(ear) ?? 0
    const isHidden = wall > 0 && at !== null && away > 24 && !!rays?.between([ear.x, ear.y, ear.z], [at.x, at.y, at.z])
    const share = isHidden ? 1 - BEHIND * wall : 1
    return { level: levelAt(far, away) * share, wide: at ? Math.min(1, wide ? levelAt(wide, away) : 0) : 1, tone: isHidden ? OPEN * (WALLED / OPEN) ** wall : OPEN / (1 + away / HAZE) }
  }

  private set(voice: Voice, place: Place, isFirst = false) {
    const { gain, room, direct, around, panner, tone, at, sound } = voice
    const { level, wide, tone: cut } = this.levels(voice, place)
    const { room: wet = 0 } = this.book.sounds[sound]!
    const now = this.context.currentTime
    const to = (param: AudioParam, value: number) => (isFirst ? (param.value = value) : param.setTargetAtTime(value, now, 0.03))
    to(gain.gain, level)
    to(direct.gain, wide)
    to(around.gain, 1 - wide)
    to(tone.frequency, cut)
    if (room) to(room.gain, wet * ECHO * Math.sqrt(level))
    if (!at) return
    if (panner.positionX) for (const [param, value] of [[panner.positionX, at.x], [panner.positionY, at.y], [panner.positionZ, at.z]] as const) to(param, value)
    else panner.setPosition(at.x, at.y, at.z)
  }

  private start(note: Note, place: Place, key?: string) {
    const event = this.book.sounds[note.sound]
    if (!event || (event.own && note.player !== place.own)) return
    const { context } = this
    const now = context.currentTime
    if (!key && this.isBlocked(note, now * place.speed)) return
    for (const child of event.children ?? []) this.start({ ...note, sound: child }, place)
    const { files, most } = event
    const { level } = this.levels(note, place)
    const same = [...this.playing].filter(({ sound, player }) => sound === note.sound && player === note.player)
    if (!files.length || level * event.volume < SILENT || (!same.length && this.playing.size >= VOICES)) return
    const wave = this.wave(files[Math.floor(chance(this.count++) * files.length)]!)
    if (!wave) return
    if (most) for (const voice of same.slice(0, Math.max(0, same.length - most + 1))) this.stop(voice)
    if (!(wave instanceof Promise)) return this.sing(wave, note, place, key)
    const { era } = this
    void wave.then((buffer) => {
      const isLate = !key && context.currentTime - now > LATE
      if (buffer && era === this.era && !isLate && !(key && this.looping.has(key))) this.sing(buffer, note, place, key)
    })
  }

  private sing(buffer: AudioBuffer, note: Note, place: Place, key?: string) {
    const { context } = this
    const { volume, volumes = [0, 0], pitch, pitches = [0, 0], swell, delay = 0, room: wet } = this.book.sounds[note.sound]!
    const { speed } = place
    const between = ([from, to]: Pair) => from + (to - from) * chance(this.count++)
    const isRing = note.sound.startsWith(RING)
    const source = new AudioBufferSourceNode(context, { buffer, loop: !!key, playbackRate: (pitch + between(pitches)) * (speed < 1 ? 0.55 + speed * 0.45 : 1) })
    const voice: Voice = {
      ...note, source,
      gain: new GainNode(context), direct: new GainNode(context), around: new GainNode(context), room: wet ? new GainNode(context) : null,
      tone: new BiquadFilterNode(context, { type: 'lowpass', Q: 0.4 }),
      panner: new PannerNode(context, { panningModel: this.isSmall ? 'equalpower' : 'HRTF', distanceModel: 'linear', rolloffFactor: 0 }),
    }
    this.set(voice, place, true)
    const begin = context.currentTime + ((note.after ?? 0) + delay) / speed
    const own = new GainNode(context, { gain: volume + between(volumes) })
    if (swell) this.swell(own.gain, own.gain.value, swell, begin)
    const to = isRing ? this.out : this.bus
    const heard = source.connect(own).connect(voice.tone)
    const placed = heard.connect(voice.gain)
    if (voice.direct.gain.value || key) placed.connect(voice.direct).connect(to)
    if (voice.around.gain.value || key) placed.connect(voice.around).connect(voice.panner).connect(to)
    if (voice.room) heard.connect(voice.room).connect(this.room)
    if (isRing) this.deafen(swell!.at(-1)![0], begin)
    this.playing.add(voice)
    if (key) this.looping.set(key, voice)
    source.onended = () => void this.playing.delete(voice)
    source.start(begin)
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
    for (const [param, value] of [[this.bus.frequency, OPEN], [this.loud.gain, LOUD]] as const) {
      param.cancelScheduledValues(0)
      param.value = value
    }
  }
}
