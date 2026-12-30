import type { Flight, Recording, Skin } from './decode'
import { parse } from './decode'

export interface Frame {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  health: number
  armor: number
  flags: number
  weapon: number
  money: number
  ammo: number
  reserve: number
  stance: number
  load: number
}

export const ALIVE = 1
export const FRAME: Frame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, health: 100, armor: 100, flags: ALIVE, weapon: 0, money: 800, ammo: 30, reserve: 90, stance: 4, load: 0 }

export interface Sketch {
  weapons: string[]
  loads: number[][]
  rounds: { from: number; frames: number }[]
  players: number
  frameTicks: number
  shots: [number, number][]
  grenades: Flight[]
  reloads: [number, number][]
  plants: [number, number][]
  hurts: [number, number | null, number, number, boolean][]
  crosshairs?: [number, number, string][]
  skins?: Skin[]
  worn?: [number, number, number, number | null][]
  gloves?: [number, number, number | null][]
  isOld: boolean
  frameAt: (round: number, player: number, frame: number) => Partial<Frame>
}

const SKETCH: Sketch = {
  weapons: ['AK-47', 'M4A1-S', 'Bombe'], loads: [[7, 4, 43], [60, 61]], rounds: [{ from: 640, frames: 200 }], players: 2, frameTicks: 4,
  shots: [], grenades: [], reloads: [], plants: [], hurts: [], isOld: false, frameAt: () => ({}),
}

export function bytesOf(sketch: Partial<Sketch> = {}): Uint8Array<ArrayBuffer> {
  const { isOld, players, frameAt, loads, reloads, plants, hurts, ...rest } = { ...SKETCH, ...sketch }
  const header = { ticksPerSecond: 64, blinds: [], ...rest, ...(isOld ? {} : { extras: ['ammo', 'reserve', 'stance', 'load'], loads, swings: [], reloads, plants, hurts }) }
  const text = new TextEncoder().encode(JSON.stringify(header))
  const out: number[] = [...new TextEncoder().encode('SKR1'), ...new Uint8Array(new Uint32Array([text.length]).buffer), ...text]
  const each = (write: (values: (part: keyof Frame) => number[]) => void) => {
    for (const [round, { frames }] of rest.rounds.entries()) {
      for (let player = 0; player < players; player++) {
        const all = Array.from({ length: frames }, (_, frame) => ({ ...FRAME, ...frameAt(round, player, frame) }))
        write((part) => all.map((frame) => frame[part]))
      }
    }
  }
  const steps = (values: number[]) => {
    const away = values.map((value, index) => (value - (values[index - 1] ?? 0)) & 0xffff)
    out.push(...away.map((value) => value & 255), ...away.map((value) => value >> 8))
  }
  each((values) => {
    for (const part of ['x', 'y', 'z', 'yaw', 'pitch'] as const) steps(values(part))
    for (const part of ['health', 'armor', 'flags', 'weapon'] as const) out.push(...values(part))
    steps(values('money'))
  })
  if (!isOld) {
    each((values) => {
      for (const part of ['ammo', 'reserve', 'stance'] as const) out.push(...values(part))
      steps(values('load'))
    })
  }
  return Uint8Array.from(out)
}

export const recordingOf = (sketch: Partial<Sketch> = {}): Recording => parse(bytesOf(sketch), sketch.players ?? SKETCH.players)
