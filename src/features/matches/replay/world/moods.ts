import type { Point3 } from './rays'

export const LAYERS = ['plaster', 'blocks', 'concrete', 'dirt', 'paving', 'boards', 'metal', 'tiles'] as const
export type Layer = (typeof LAYERS)[number]
export type Skin = readonly [Layer, number]

export interface Mood {
  sun: Point3
  sunlight: Point3
  zenith: Point3
  horizon: Point3
  haze: number
  clouds: number
  bounce: Point3
  walls: readonly Skin[]
  inner: readonly Skin[]
  ground: readonly Skin[]
  floors: readonly Skin[]
  roofs: readonly Skin[]
  trims: readonly Skin[]
  boxes: readonly Skin[]
  drums: readonly Skin[]
  parts: readonly Skin[]
}

const aim = (turn: number, height: number): Point3 => {
  const [a, b] = [(turn * Math.PI) / 180, (height * Math.PI) / 180]
  return [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)]
}

const COMMON = {
  boxes: [['boards', 0xc79a5f], ['boards', 0xa97a45], ['boards', 0x8f8574], ['metal', 0x6f8f6a]],
  drums: [['metal', 0x3f7f93], ['metal', 0xb4552f], ['metal', 0xd0a23a], ['metal', 0x6d7278]],
  parts: [['metal', 0x7d8288], ['concrete', 0xb9b3a6], ['boards', 0x9a7647], ['metal', 0x4f6b5b]],
} as const satisfies Partial<Mood>

const WARM: Mood = {
  ...COMMON,
  sun: aim(-52, 47),
  sunlight: [3.75, 3.2, 2.42],
  zenith: [0.2, 0.4, 0.82],
  horizon: [0.92, 0.88, 0.78],
  haze: 0.000085,
  clouds: 0.38,
  bounce: [0.56, 0.45, 0.33],
  walls: [['plaster', 0xe3c08f], ['plaster', 0xd59f76], ['blocks', 0xd9bd92], ['plaster', 0xe9d8b8], ['plaster', 0xc98d6a], ['blocks', 0xc4a57c]],
  inner: [['plaster', 0xd8cdb8], ['plaster', 0xb9c3b4], ['blocks', 0xc9b594]],
  ground: [['dirt', 0xd6b88a], ['paving', 0xcdb692]],
  floors: [['tiles', 0xc9a27c], ['paving', 0xbfae94], ['boards', 0xa27a50]],
  roofs: [['tiles', 0xb5643f]],
  trims: [['concrete', 0xe2d3b6], ['concrete', 0xcfbf9f]],
}

const STONE: Mood = {
  ...COMMON,
  sun: aim(128, 41),
  sunlight: [3.5, 3.23, 2.44],
  zenith: [0.24, 0.46, 0.6],
  horizon: [0.8, 0.88, 0.76],
  haze: 0.00012,
  clouds: 0.55,
  bounce: [0.38, 0.41, 0.31],
  walls: [['blocks', 0xa9ab95], ['blocks', 0x929a80], ['blocks', 0xb7ad94], ['concrete', 0x9da08f]],
  inner: [['blocks', 0x8f9280], ['blocks', 0xa39c86]],
  ground: [['dirt', 0x97895f], ['dirt', 0x7f8a55]],
  floors: [['paving', 0x9c9a86], ['paving', 0x878c78]],
  roofs: [['blocks', 0x9a9c86]],
  trims: [['concrete', 0xb4b5a0], ['concrete', 0x9d9f8b]],
}

const WORKS: Mood = {
  ...COMMON,
  sun: aim(38, 38),
  sunlight: [3.5, 3.32, 2.97],
  zenith: [0.22, 0.42, 0.72],
  horizon: [0.82, 0.88, 0.94],
  haze: 0.0001,
  clouds: 0.62,
  bounce: [0.45, 0.46, 0.46],
  walls: [['concrete', 0xc6c9c8], ['metal', 0x7fa3b5], ['concrete', 0xafb5b8], ['blocks', 0xb0785c], ['metal', 0xc9cdcf], ['concrete', 0xd4cdbd]],
  inner: [['concrete', 0xbfc4c4], ['metal', 0xd9dcdc], ['blocks', 0xa9adab]],
  ground: [['concrete', 0x9b9c98], ['dirt', 0x99917f]],
  floors: [['concrete', 0xa8abaa], ['tiles', 0xb9bfc1], ['metal', 0x8a9298]],
  roofs: [['metal', 0x8d979c]],
  trims: [['concrete', 0xc9cdcd], ['concrete', 0xaab0b2]],
}

const JUNGLE: Mood = {
  ...STONE,
  walls: [['boards', 0x9c8a5e], ['blocks', 0x9aa07c], ['plaster', 0xc4bd97], ['boards', 0x7f7a52]],
  floors: [['boards', 0x94805a], ['paving', 0x8f9476]],
  roofs: [['boards', 0xa8965f]],
}

const atNight = (mood: Mood): Mood => ({
  ...mood,
  sun: aim(118, 50),
  sunlight: [1.02, 1.36, 1.96],
  zenith: [0.03, 0.07, 0.17],
  horizon: [0.14, 0.22, 0.35],
  clouds: 0.36,
})

const KINDS: Record<string, Mood> = {
  ancient: STONE,
  ancient_night: atNight(STONE),
  shoots: JUNGLE,
  shoots_night: atNight(JUNGLE),
  cbble: {
    ...STONE,
    walls: [['blocks', 0xb3a68f], ['blocks', 0x9f9688], ['plaster', 0xcdbfa8], ['blocks', 0xc0b096]],
    ground: [['paving', 0xa59c8c], ['dirt', 0x7f8a55]],
    floors: [['boards', 0x94714c], ['paving', 0x9a9184]],
    roofs: [['tiles', 0x8d6a58]],
  },
  baggage: WORKS,
  pool_day: { ...WORKS, sun: aim(-52, 47), clouds: 0.3, walls: [['tiles', 0xd9e2e0], ['plaster', 0xe6dcc8], ['concrete', 0xc6c9c8]], ground: [['paving', 0xcfc5b2]], floors: [['tiles', 0x9fc4cc], ['tiles', 0xe3dccd]] },
  anubis: { ...WARM, sun: aim(142, 44), walls: [['blocks', 0xd8bd8d], ['blocks', 0xc9a878], ['plaster', 0xe2cda2], ['blocks', 0xb99a70]] },
  nuke: WORKS,
  vertigo: WORKS,
  train: { ...WORKS, sun: aim(205, 33), clouds: 0.75 },
  cache: WORKS,
  overpass: { ...WORKS, sun: aim(-120, 43), ground: [['paving', 0xa9a89e], ['dirt', 0x7e8a55]] },
  office: { ...WORKS, sun: aim(-30, 28), ground: [['plaster', 0xeef3f7], ['concrete', 0xc6ccd1]] },
}

export const moodOf = (map: string): Mood => KINDS[map.replace(/^[a-z]+_/, '')] ?? WARM
