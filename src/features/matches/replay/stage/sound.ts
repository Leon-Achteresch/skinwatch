import type { Vector3 } from 'three'
import { type Notes, type SoundBook, Voices } from '../original/voices'
import type { Rays } from '../world/rays'
import { chance } from './chance'
import type { Cue, SoundName } from './cues'
import { factsOf } from './guns'
import { type Order, roomOf, SOUNDS, variantsOf, type Wave, waveOf } from './synth'

const VOLUME = 0.62
const LIMIT = { threshold: -5, knee: 4, ratio: 14, attack: 0.001, release: 0.12 } as const
const VOICES = 40
const WALL = { cut: 780, share: 0.5 }
const SILENT = 0.012
const SHOOTS = new Set(['long', 'short', 'pistol', 'twin', 'zap'])
const ECHO: Partial<Record<SoundName, number>> = { shot: 0.2, he: 0.3, blast: 0.4, flash: 0.26, smoke: 0.12, glass: 0.14, body: 0.1, step: 0.07, land: 0.1, bounce: 0.16 }

function orderOf(sound: SoundName, weapon: string, variant: number): Order {
  const { kick, quiet, spare, hold } = factsOf(weapon)
  return { sound, weapon, variant, facts: { kick, quiet, spare, hold } }
}

const ordersOf = (sound: SoundName, weapon = '') => Array.from({ length: variantsOf(sound) }, (_, variant) => orderOf(sound, weapon, variant))

export const ordersFor = (weapons: readonly string[]) =>
  [...weapons.filter((weapon) => SHOOTS.has(factsOf(weapon).hold)).flatMap((weapon) => ordersOf('shot', weapon)), ...SOUNDS.flatMap((sound) => ordersOf(sound))]

const keyOf = ({ sound, weapon, variant }: Order) => `${sound} ${weapon} ${variant}`

export interface Ears {
  at: Vector3
  ahead: Vector3
  up: Vector3
}

export class Sound {
  private readonly context: AudioContext | null
  private readonly master: GainNode | null = null
  private readonly room: ConvolverNode | null = null
  private readonly out: GainNode | null = null
  private voices: Voices | null = null
  private readonly waves = new Map<string, AudioBuffer>()
  private readonly playing = new Set<AudioBufferSourceNode>()
  private helper: Worker | null = null
  private count = 0
  private isOn = true

  constructor(private readonly isSmall: boolean) {
    this.context = typeof AudioContext === 'undefined' ? null : new AudioContext({ latencyHint: 'interactive' })
    const { context } = this
    if (!context) return
    this.master = new GainNode(context, { gain: VOLUME })
    const limiter = new DynamicsCompressorNode(context, { threshold: -14, knee: 10, ratio: 6, attack: 0.002, release: 0.16 })
    this.out = new GainNode(context)
    this.master.connect(limiter).connect(this.out).connect(context.destination)
    this.room = new ConvolverNode(context)
    const [left, right] = roomOf(context.sampleRate)
    const buffer = context.createBuffer(2, left.length, context.sampleRate)
    buffer.copyToChannel(left, 0)
    buffer.copyToChannel(right, 1)
    this.room.buffer = buffer
    this.room.connect(this.master)
  }

  prepare(weapons: readonly string[]) {
    if (!this.context) return
    this.helper = new Worker(new URL('./synth.worker.ts', import.meta.url), { type: 'module' })
    this.helper.onmessage = ({ data: { order, wave } }: MessageEvent<{ order: Order; wave: Wave }>) => void this.keep(order, wave)
    this.helper.postMessage({ orders: ordersFor(weapons), rate: this.context.sampleRate })
  }

  async equip(book: SoundBook): Promise<boolean> {
    const { context, room, out } = this
    if (!context || !room || !out || context.state === 'closed') return false
    const limiter = new DynamicsCompressorNode(context, LIMIT)
    const voices = new Voices(context, limiter, room, book, this.isSmall)
    if (!(await voices.ready) || (context.state as string) === 'closed') return false
    limiter.connect(out)
    room.disconnect()
    room.connect(limiter)
    this.voices = voices
    this.helper?.terminate()
    return true
  }

  wake() {
    if (this.context?.state === 'suspended') void this.context.resume().catch(() => undefined)
  }

  turn(isOn: boolean) {
    this.isOn = isOn
    if (isOn) this.wake()
    this.out?.gain.setTargetAtTime(isOn ? 1 : 0, this.context!.currentTime, 0.03)
  }

  hush() {
    for (const source of this.playing) source.stop()
    this.playing.clear()
    this.voices?.hush()
  }

  private keep(order: Order, wave: Wave): AudioBuffer {
    const buffer = this.context!.createBuffer(1, wave.length, this.context!.sampleRate)
    buffer.copyToChannel(wave, 0)
    this.waves.set(keyOf(order), buffer)
    return buffer
  }

  private wave(order: Order): AudioBuffer {
    return this.waves.get(keyOf(order)) ?? this.keep(order, waveOf(order, this.context!.sampleRate))
  }

  play(cues: readonly Cue[] | Notes, ears: Ears, own: number | null, rays: Rays | null, speed: number) {
    const { context, master } = this
    if (!context || !master || !this.isOn || context.state !== 'running') return
    this.listen(context, ears)
    if ('notes' in cues) this.voices?.play(cues, { ear: ears.at, own, rays, speed })
    else for (const cue of cues) this.sound(context, master, cue, ears.at, cue.player !== null && cue.player === own, rays, speed)
  }

  private listen({ listener, currentTime: now }: AudioContext, { at: ear, ahead, up }: Ears) {
    if (listener.positionX) {
      for (const [param, value] of [[listener.positionX, ear.x], [listener.positionY, ear.y], [listener.positionZ, ear.z], [listener.forwardX, ahead.x], [listener.forwardY, ahead.y], [listener.forwardZ, ahead.z], [listener.upX, up.x], [listener.upY, up.y], [listener.upZ, up.z]] as const) param.setTargetAtTime(value, now, 0.012)
    } else {
      listener.setPosition(ear.x, ear.y, ear.z)
      listener.setOrientation(ahead.x, ahead.y, ahead.z, up.x, up.y, up.z)
    }
  }

  private sound(context: AudioContext, master: GainNode, { sound, weapon = '', at, loud, near, rate }: Cue, ear: Vector3, isOwn: boolean, rays: Rays | null, speed: number) {
    const way = at.clone().sub(ear)
    const far = way.length()
    const heard = isOwn ? loud : loud * Math.min(1, near / Math.max(near, far))
    if (heard < SILENT || this.playing.size >= VOICES) return
    const source = new AudioBufferSourceNode(context, { buffer: this.wave(orderOf(sound, weapon, Math.floor(chance(this.count++) * variantsOf(sound)))), playbackRate: rate * (speed < 1 ? 0.55 + speed * 0.45 : 1) })
    way.divideScalar(far || 1)
    const isHidden = !isOwn && far > 24 && !!rays && !rays.open(ear.x, ear.y, ear.z, way.x, way.y, way.z, far - 12)
    const gain = new GainNode(context, { gain: loud * (isHidden ? WALL.share : 1) * (isOwn ? 0.72 : 1) })
    let out: AudioNode = source.connect(gain)
    const cut = isHidden ? WALL.cut + near : 20_000 / (1 + far / 2_600)
    if (cut < 12_000) out = out.connect(new BiquadFilterNode(context, { type: 'lowpass', frequency: cut, Q: 0.4 }))
    const echo = ECHO[sound]
    if (echo && this.room) out.connect(new GainNode(context, { gain: echo * Math.min(1, near / Math.max(near, far * 0.6)) })).connect(this.room)
    if (!isOwn) out = out.connect(new PannerNode(context, { panningModel: this.isSmall ? 'equalpower' : 'HRTF', distanceModel: 'inverse', refDistance: near, rolloffFactor: 1, maxDistance: 20_000, positionX: at.x, positionY: at.y, positionZ: at.z }))
    out.connect(master)
    this.playing.add(source)
    source.onended = () => this.playing.delete(source)
    source.start()
  }

  dispose() {
    this.hush()
    this.helper?.terminate()
    void this.context?.close().catch(() => undefined)
  }
}
