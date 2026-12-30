import type { BufferGeometry } from 'three'
import type { Pose } from '../decode'
import type { Point3 } from '../world/rays'
import { Forge } from './forge'
import { KNIVES } from './knives'
import { BRIGHT, DARK, GREEN, LIME, POLY, RED, RUBBER, SAND, SLATE, STEEL, YELLOW } from './parts'
import { PISTOLS } from './pistols'
import { RIFLES } from './rifles'
import { SMALLS } from './smalls'

export type Hold = 'long' | 'short' | 'pistol' | 'twin' | 'knife' | 'throw' | 'bomb' | 'zap'

export interface Facts {
  hold: Hold
  fore: Point3
  muzzle: Point3
  eject: Point3
  spare: number
  gap: number
  kick: number
  reload: number
  zooms?: readonly number[]
  shells?: boolean
  bolt?: boolean
  quiet?: boolean
}

export interface Plan extends Facts {
  make: (body: Forge, mag: Forge, slide: Forge) => void
}

export interface GunLook {
  name: string
  colors: readonly string[]
  wear: number
  seed: number
}

export interface GunModel {
  body: BufferGeometry
  mag: BufferGeometry | null
  slide: BufferGeometry | null
}

function cap(s: Forge, top: number) {
  s.rod([0, 0, top - 0.1], [0, 0, top + 0.62], 0.42, STEEL, 0.36)
  s.block([-0.3, 0.9], [top + 0.4, top + 0.72], 0.62, STEEL, 0.08)
  s.side([[0.72, top + 0.7], [1.02, top + 0.6], [1.5, top - 1.2], [1.42, top - 2.1], [1.24, top - 2.1], [1.2, top - 1.1]], 0.5, STEEL, 0.05)
  s.wire([[-0.3, 0.3, top + 0.5], [-0.9, 0.7, top + 0.5], [-1.3, 0.3, top + 0.3], [-1, -0.3, top + 0.4], [-0.4, 0, top + 0.5]], 0.07, BRIGHT)
}

const GEAR: Record<string, Plan> = {
  Splittergranate: {
    hold: 'throw', fore: [0, 0, 0], muzzle: [0, 0, 0], eject: [0, 0, 0], spare: 0, gap: 30, kick: 0, reload: 0,
    make: (b) => {
      b.ball([0, 0, 0], [1.25, 1.25, 1.5], GREEN, 22)
      for (const z of [-0.8, -0.3, 0.2, 0.7]) b.add(new Forge().turn([[z - 0.05, Math.sqrt(Math.max(0.1, 1 - (z / 1.5) ** 2)) * 1.27], [z + 0.05, Math.sqrt(Math.max(0.1, 1 - (z / 1.5) ** 2)) * 1.27]], 0, DARK).build().rotateY(-Math.PI / 2), DARK)
      cap(b, 1.35)
    },
  },
  Blendgranate: {
    hold: 'throw', fore: [0, 0, 0], muzzle: [0, 0, 0], eject: [0, 0, 0], spare: 0, gap: 30, kick: 0, reload: 0,
    make: (b) => {
      b.rod([0, 0, -1.9], [0, 0, 1.5], 0.88, SLATE, 0.88, 20)
      b.rod([0, 0, -2.1], [0, 0, -1.7], 1.02, DARK, 1.02, 20)
      b.rod([0, 0, 1.3], [0, 0, 1.6], 1.02, DARK, 1.02, 20)
      for (const z of [-1, 0, 0.9]) for (let turn = 0; turn < 6; turn++) b.ball([Math.cos(turn * 1.047 + z) * 0.86, Math.sin(turn * 1.047 + z) * 0.86, z], [0.2, 0.2, 0.26], RUBBER, 10)
      cap(b, 1.6)
    },
  },
  Rauchgranate: {
    hold: 'throw', fore: [0, 0, 0], muzzle: [0, 0, 0], eject: [0, 0, 0], spare: 0, gap: 30, kick: 0, reload: 0,
    make: (b) => {
      b.rod([0, 0, -2.4], [0, 0, 1.6], 1.08, GREEN, 1.08, 22)
      b.rod([0, 0, 0.5], [0, 0, 0.95], 1.11, LIME, 1.11, 22)
      b.rod([0, 0, -2.5], [0, 0, -2.2], 1.13, DARK, 1.13, 22)
      b.rod([0, 0, 1.4], [0, 0, 1.75], 1.13, DARK, 0.9, 22)
      cap(b, 1.7)
    },
  },
  Köder: {
    hold: 'throw', fore: [0, 0, 0], muzzle: [0, 0, 0], eject: [0, 0, 0], spare: 0, gap: 30, kick: 0, reload: 0,
    make: (b) => {
      b.rod([0, 0, -2], [0, 0, 1.6], 0.96, SAND, 0.96, 20)
      for (const z of [-1.4, -0.7, 0, 0.7]) b.rod([0, 0, z], [0, 0, z + 0.2], 1, DARK, 1, 20)
      cap(b, 1.65)
    },
  },
  Brandgranate: {
    hold: 'throw', fore: [0, 0, 0], muzzle: [0, 0, 0], eject: [0, 0, 0], spare: 0, gap: 30, kick: 0, reload: 0,
    make: (b) => {
      b.rod([0, 0, -2.4], [0, 0, 1.5], 1.02, RED, 1.02, 22)
      b.rod([0, 0, -0.5], [0, 0, 0.5], 1.05, SAND, 1.05, 22)
      b.rod([0, 0, 1.4], [0, 0, 1.8], 1.04, DARK, 0.8, 22)
      cap(b, 1.75)
    },
  },
  Flasche: {
    hold: 'throw', fore: [0, 0, 0], muzzle: [0, 0, 0], eject: [0, 0, 0], spare: 0, gap: 30, kick: 0, reload: 0,
    make: (b) => {
      b.capsule([0, 0, -2.2], [0, 0, 0.7], 1.12, [0x5a3b1c, 0.12, 0.1], 1.02, 22)
      b.rod([0, 0, 1.4], [0, 0, 3.4], 0.46, [0x5a3b1c, 0.12, 0.1], 0.38, 18)
      b.rod([0, 0, -1.6], [0, 0, 0.2], 1.15, SAND, 1.13, 22)
      b.capsule([0, 0, 3.2], [0.5, 0.2, 4.6], 0.36, [0xd9cdb4, 0.95, 0], 0.22)
    },
  },
  Bombe: {
    hold: 'bomb', fore: [0, 0, 0], muzzle: [0, 0, 0], eject: [0, 0, 0], spare: 0, gap: 30, kick: 0, reload: 0,
    make: (b) => {
      for (const y of [-2.6, 0, 2.6]) b.capsule([-3.4, y, 0], [3.4, y, 0], 1.25, SAND, 1.25, 18)
      for (const x of [-2.6, 2.6]) b.block([x - 0.35, x + 0.35], [-1.34, 1.34], 8, DARK, 0.14)
      b.block([-1.9, 1.9], [1, 2], 3.6, POLY, 0.22)
      b.block([0.5, 1.5], [1.96, 2.06], 2.6, [0x31460c, 0.3, 0], 0.03)
      for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) b.block([-1.5 + row * 0.55, -1.12 + row * 0.55], [1.96, 2.12], 0.5, SLATE, 0.05, -0.8 + column * 0.8)
      b.wire([[2, 1.4, 1.4], [3, 2, 2.2], [3.6, 2.6, 1.2]], 0.12, RED)
      b.wire([[2, -1.4, 1.4], [3.2, -1.8, 2], [3.6, -2.6, 1.2]], 0.12, YELLOW)
      b.wire([[-2, 1, 1.5], [-3, 1.6, 2.1], [-3.4, 0.4, 1.2]], 0.12, LIME)
    },
  },
}

const PLANS: Record<string, Plan> = { ...RIFLES, ...SMALLS, ...PISTOLS, ...KNIVES, ...GEAR }

const UNKNOWN: Plan = { ...PLANS['Glock-18']!, spare: 0 }

export const factsOf = (name: string): Facts => PLANS[name] ?? UNKNOWN
export const isKnown = (name: string) => name in PLANS
export const heldOf = ({ weapon, skin }: Pick<Pose, 'weapon' | 'skin'>) => (skin && factsOf(weapon).hold === 'knife' && isKnown(skin.weapon) ? skin.weapon : weapon)
export const GUN_NAMES = Object.keys(PLANS)
export const isPaintable = (name: string) => name in PLANS && !(name in GEAR)

const models = new Map<string, GunModel>()

export function modelOf(name: string): GunModel {
  const key = isKnown(name) ? name : 'Glock-18'
  let model = models.get(key)
  if (!model) {
    const [body, mag, slide] = [new Forge(), new Forge(), new Forge()]
    PLANS[key]!.make(body, mag, slide)
    model = { body: body.build(), mag: mag.isEmpty ? null : mag.build(), slide: slide.isEmpty ? null : slide.build() }
    models.set(key, model)
  }
  return model
}
