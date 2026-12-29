import type { Vector3 } from 'three'
import type { Rays } from '../world/rays'
import type { Cue, SoundName } from './cues'
import { chance } from './puffs'
import { roomOf, variantsOf, waveOf } from './synth'

const VOLUME = 0.62
const VOICES = 40
const WALL = { cut: 780, share: 0.5 }
const SILENT = 0.012
const ECHO: Partial<Record<SoundName, number>> = { shot: 0.2, he: 0.3, blast: 0.4, flash: 0.26, smoke: 0.12, glass: 0.14, body: 0.1, step: 0.07, land: 0.1, bounce: 0.16 }

export interface Ears {
  at: Vector3
  ahead: Vector3
  up: Vector3
}

export class Sound {
  private readonly context: AudioContext | null
  private readonly master: GainNode | null = null
  private readonly room: ConvolverNode | null = null
  private readonly waves = new Map<string, AudioBuffer>()
  private readonly playing = new Set<AudioBufferSourceNode>()
  private count = 0
  private isOn = true

  constructor(private readonly isSmall: boolean) {
    this.context = typeof AudioContext === 'undefined' ? null : new AudioContext({ latencyHint: 'interactive' })
    const { context } = this
    if (!context) return
    this.master = new GainNode(context, { gain: VOLUME })
    const limiter = new DynamicsCompressorNode(context, { threshold: -14, knee: 10, ratio: 6, attack: 0.002, release: 0.16 })
    this.master.connect(limiter).connect(context.destination)
    this.room = new ConvolverNode(context)
    const [left, right] = roomOf(context.sampleRate)
    const buffer = context.createBuffer(2, left.length, context.sampleRate)
    buffer.copyToChannel(left, 0)
    buffer.copyToChannel(right, 1)
    this.room.buffer = buffer
    this.room.connect(this.master)
  }

  prepare(weapons: readonly string[]) {
    const names = weapons.filter((weapon) => weapon)
    let index = 0
    const step = () => {
      const weapon = names[index++]
      if (!weapon || !this.context || this.context.state === 'closed') return
      this.wave('shot', weapon, 0)
      setTimeout(step, 30)
    }
    setTimeout(step, 400)
  }

  wake() {
    if (this.context?.state === 'suspended') void this.context.resume().catch(() => undefined)
  }

  turn(isOn: boolean) {
    this.isOn = isOn
    if (isOn) this.wake()
    this.master?.gain.setTargetAtTime(isOn ? VOLUME : 0, this.context!.currentTime, 0.03)
  }

  hush() {
    for (const source of this.playing) source.stop()
    this.playing.clear()
  }

  private wave(sound: SoundName, weapon: string, variant: number): AudioBuffer {
    const key = `${sound} ${weapon} ${variant}`
    let buffer = this.waves.get(key)
    if (!buffer) {
      const { sampleRate } = this.context!
      const wave = waveOf(sound, weapon, variant, sampleRate)
      buffer = this.context!.createBuffer(1, wave.length, sampleRate)
      buffer.copyToChannel(wave, 0)
      this.waves.set(key, buffer)
    }
    return buffer
  }

  play(cues: readonly Cue[], { at: ear, ahead, up }: Ears, own: number | null, rays: Rays | null, speed: number) {
    const { context, master } = this
    if (!context || !master || !this.isOn || context.state !== 'running') return
    const { listener } = context
    if (listener.positionX) {
      const now = context.currentTime
      for (const [param, value] of [[listener.positionX, ear.x], [listener.positionY, ear.y], [listener.positionZ, ear.z], [listener.forwardX, ahead.x], [listener.forwardY, ahead.y], [listener.forwardZ, ahead.z], [listener.upX, up.x], [listener.upY, up.y], [listener.upZ, up.z]] as const) param.setTargetAtTime(value, now, 0.012)
    } else {
      listener.setPosition(ear.x, ear.y, ear.z)
      listener.setOrientation(ahead.x, ahead.y, ahead.z, up.x, up.y, up.z)
    }
    for (const cue of cues) this.sound(context, master, cue, ear, cue.player !== null && cue.player === own, rays, speed)
  }

  private sound(context: AudioContext, master: GainNode, { sound, weapon = '', at, loud, near, rate }: Cue, ear: Vector3, isOwn: boolean, rays: Rays | null, speed: number) {
    const way = at.clone().sub(ear)
    const far = way.length()
    const heard = isOwn ? loud : loud * Math.min(1, near / Math.max(near, far))
    if (heard < SILENT || this.playing.size >= VOICES) return
    const source = new AudioBufferSourceNode(context, { buffer: this.wave(sound, weapon, Math.floor(chance(this.count++) * variantsOf(sound))), playbackRate: rate * (speed < 1 ? 0.55 + speed * 0.45 : 1) })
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
    void this.context?.close().catch(() => undefined)
  }
}
