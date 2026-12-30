import type { Point3 } from './rays'

export const LAYERS = ['plaster', 'blocks', 'concrete', 'dirt', 'paving', 'boards', 'metal', 'tiles', 'bricks', 'cobbles', 'rooftiles', 'steel', 'asphalt', 'grain'] as const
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

export const BASED = 0x000001
export const WORN = 0x000100
export const ROUGH = 0x010000
export const BAKED_OUTER: ReadonlySet<number> = new Set([
  0xe3c08f, 0xd59f76, 0xd9bd92, 0xe9d8b8, 0xc98d6a, 0xc4a57c, 0xd6b88a, 0xcdb692, 0xa9ab95, 0x929a80, 0xb7ad94, 0x9da08f, 0x97895f, 0x7f8a55,
  0xc6c9c8, 0x7fa3b5, 0xafb5b8, 0xb0785c, 0xc9cdcf, 0xd4cdbd, 0x9b9c98, 0x99917f, 0x9c8a5e, 0x9aa07c, 0xc4bd97, 0x7f7a52, 0xb3a68f, 0x9f9688,
  0xcdbfa8, 0xc0b096, 0xa59c8c, 0xd9e2e0, 0xe6dcc8, 0xcfc5b2, 0xd8bd8d, 0xc9a878, 0xe2cda2, 0xb99a70, 0xa9a89e, 0x7e8a55, 0xeef3f7, 0xc6ccd1,
  0xd6be94, 0xe3d2aa, 0xc4a87c, 0xd3b98a, 0xdccaa2, 0x9db8b4, 0xebd8b8, 0xb89c72, 0xcab690, 0xb8a686, 0xceb488, 0x8e6252, 0xa8a8a2, 0x8a7c6c,
  0xa0806a, 0x92968e, 0x7c8e86, 0xbcb9a7, 0x6e7e8c, 0x6e6e6e, 0x847c6c, 0x969690, 0xc8c8c4, 0xb2b4b2, 0xc2a26c, 0xdeded8, 0xc8a03c, 0xd2d0c6,
  0xb8c0c4, 0xa4a6a4, 0xc4ccc6, 0xa8aaa6, 0x989a96, 0xb4b6ac, 0xbeae8c, 0xc8cbbd, 0x7e9a90, 0xa0a29a, 0x9a6a58, 0xb8c5b4, 0x6e8a84, 0xc4c2b6,
  0x76787a, 0x847e68, 0x9c9c96, 0x6a6c6c,
])

const of = (layer: Layer) => (tint: number, marks = 0): Skin => [layer, (tint & 0xfefefe) | marks]
const [plaster, blocks, concrete, dirt, paving, boards, metal, tiles, bricks, cobbles, rooftiles, steel, asphalt] = [of('plaster'), of('blocks'), of('concrete'), of('dirt'), of('paving'), of('boards'), of('metal'), of('tiles'), of('bricks'), of('cobbles'), of('rooftiles'), of('steel'), of('asphalt')]

const COMMON = {
  boxes: [['boards', 0xc79a5f], ['boards', 0xa97a45], ['boards', 0x8f8574], ['metal', 0x6f8f6a]],
  drums: [['steel', 0x3f7f93], ['steel', 0xb4552f], ['steel', 0xd0a23a], ['steel', 0x6d7278]],
  parts: [['steel', 0x7d8288], ['concrete', 0xb9b3a6], ['boards', 0x9a7647], ['steel', 0x4f6b5b]],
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
  walls: [
    plaster(0xe4d9bf), plaster(0xd9b97c, WORN), plaster(0xe6cf9c), plaster(0xd3a98c, WORN), plaster(0xece6d8, BASED), plaster(0xc9b79a, WORN),
    plaster(0xc68f6e), plaster(0xdcc3a0), blocks(0xbdb19c), bricks(0xa68170), plaster(0xb9a98c, WORN),
  ],
  inner: [plaster(0xe3dccb), plaster(0xcfd3c0, BASED), plaster(0xd9c9a6), blocks(0xb4a892), plaster(0xdad2c4)],
  ground: [cobbles(0xc2b8a6), paving(0xc4b9a5), cobbles(0xb3a999), cobbles(0xcbc0ac)],
  floors: [tiles(0xb98a6a), paving(0xb5a995), boards(0x9a7650), tiles(0xc9c0ad)],
  roofs: [rooftiles(0xb07c60), rooftiles(0xa37a64)],
  trims: [plaster(0xddd3bf), plaster(0xc9bda6), plaster(0xb5a892)],
}

const MEDINA: Mood = {
  ...WARM,
  walls: [
    plaster(0xdcc59a, ROUGH | WORN), plaster(0xe6d7b4, ROUGH), plaster(0xcfae7e, ROUGH | WORN), plaster(0xeee5d0, ROUGH | BASED), plaster(0xd8b594, ROUGH),
    plaster(0xc4a67a, ROUGH | WORN), blocks(0xc9b490), plaster(0xe0cba6, ROUGH), plaster(0xa9c0c4, ROUGH), plaster(0xd3bd96, ROUGH),
  ],
  inner: [plaster(0xe8dfcc, ROUGH), plaster(0xc5d2cc, BASED), plaster(0xd9c39c, ROUGH), plaster(0xe2d2b8)],
  ground: [paving(0xcbb994), dirt(0xd2b98c), paving(0xbfae90)],
  floors: [tiles(0xc4a384), tiles(0xd6cdb8), paving(0xbdae93), boards(0x9b7950)],
  roofs: [plaster(0xd4c09a, ROUGH), rooftiles(0xb08462)],
  trims: [plaster(0xe6dcc4), plaster(0xd0bf9f), boards(0x8f6f4a)],
}

const DESERT: Mood = {
  ...WARM,
  walls: [
    plaster(0xdcc698, ROUGH | WORN), plaster(0xe8d8b0, ROUGH), plaster(0xcdb07c, ROUGH | WORN), blocks(0xd2bd92), plaster(0xd9c08a, ROUGH),
    plaster(0xc2a878, ROUGH), plaster(0xd3bb8e, ROUGH | WORN), plaster(0xefe3c6, ROUGH), plaster(0xe2cfa4, ROUGH),
  ],
  inner: [plaster(0xdccfae, ROUGH), blocks(0xbfab86), plaster(0xcbb893, ROUGH | WORN)],
  ground: [dirt(0xd8bf90), dirt(0xcdb284), paving(0xc9b68f)],
  floors: [paving(0xc0ae8c), dirt(0xc4aa7c), tiles(0xc8b393), boards(0x9c7a4e)],
  roofs: [plaster(0xd0bb90, ROUGH)],
  trims: [plaster(0xe2d3ad), plaster(0xcbb78c), boards(0x94703f)],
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
  walls: [blocks(0xb0ad9b), blocks(0x98a088), blocks(0xbfb5a0), blocks(0xa5a493), plaster(0xb9a57c, ROUGH | WORN), blocks(0x8b917c), blocks(0xc6bca8)],
  inner: [blocks(0x96978a), blocks(0xa8a08c), plaster(0xa88f6a, ROUGH | WORN), blocks(0x86897a)],
  ground: [dirt(0x8f8259), dirt(0x7c8652), paving(0x9a9a84)],
  floors: [paving(0x9c9a86), paving(0x878c78), dirt(0x857a58)],
  roofs: [blocks(0x9a9c86)],
  trims: [plaster(0xb4b5a0, ROUGH), plaster(0x9d9f8b, ROUGH)],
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
  walls: [concrete(0xc9cccb), concrete(0xb4b9ba), steel(0xd5d8d6), metal(0xc3c9cc), concrete(0xd6d2c6), bricks(0x9c6a58), steel(0x8fa9b5), concrete(0xa9adab)],
  inner: [concrete(0xc4c8c6), plaster(0xd4d8d2, BASED), steel(0xcfd3d2), concrete(0xaeb2b0), bricks(0xb3aea4)],
  ground: [asphalt(0x74767a), concrete(0xa5a6a2), asphalt(0x808184)],
  floors: [concrete(0xa9acab), tiles(0xb7bdbf), steel(0x7f878c), concrete(0x9a9d9b)],
  roofs: [metal(0x8d979c), asphalt(0x6f7174)],
  trims: [concrete(0xc6caca), steel(0x8a9197), concrete(0xb1b5b5)],
}

const JUNGLE: Mood = {
  ...STONE,
  walls: [boards(0x9c8a5e), blocks(0x9aa07c), plaster(0xc4bd97, ROUGH | WORN), boards(0x7f7a52)],
  floors: [boards(0x94805a), paving(0x8f9476)],
  roofs: [boards(0xa8965f)],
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
  mirage: MEDINA,
  dust2: DESERT,
  dust: DESERT,
  ancient: STONE,
  ancient_night: atNight(STONE),
  shoots: JUNGLE,
  shoots_night: atNight(JUNGLE),
  cbble: {
    ...STONE,
    walls: [blocks(0xb3a68f), blocks(0x9f9688), plaster(0xcdbfa8, WORN), blocks(0xc0b096), blocks(0x8f8a80)],
    ground: [cobbles(0xa59c8c), dirt(0x7f8a55), cobbles(0x928b80)],
    floors: [boards(0x94714c), paving(0x9a9184)],
    roofs: [rooftiles(0x8d6a58)],
  },
  baggage: WORKS,
  pool_day: { ...WORKS, sun: aim(-52, 47), clouds: 0.3, walls: [tiles(0xd9e2e0), plaster(0xe6dcc8, BASED), concrete(0xc6c9c8)], ground: [paving(0xcfc5b2)], floors: [tiles(0x9fc4cc), tiles(0xe3dccd)] },
  anubis: {
    ...WARM,
    sun: aim(142, 44),
    walls: [blocks(0xd9bf8e), plaster(0xe6d3a6, ROUGH), blocks(0xc9a876), plaster(0xd6b983, ROUGH | WORN), blocks(0xe0cc9e), plaster(0x6fb3ad, ROUGH), plaster(0xecdcb6, ROUGH), blocks(0xbb9a6a)],
    inner: [plaster(0xdccba6, ROUGH), blocks(0xc4ae86), plaster(0xc9b68e, ROUGH | WORN), plaster(0x86bab3, ROUGH | BASED)],
    ground: [paving(0xcdb78c), cobbles(0xb8a686), dirt(0xd2b684)],
    floors: [paving(0xbfab88), tiles(0x7fb5ae), tiles(0xc9b494), boards(0x97744a)],
    roofs: [plaster(0xd2bd92, ROUGH)],
    trims: [tiles(0x4fa79f), plaster(0xe2d3af), plaster(0xc9b48a)],
  },
  nuke: WORKS,
  vertigo: {
    ...WORKS,
    walls: [concrete(0xc8c9c5), concrete(0xb3b5b2), boards(0xc9a66a), plaster(0xdedfd9), steel(0xe0832e), concrete(0xd3d0c6), metal(0x4f7fb5), concrete(0xa4a7a5), plaster(0xc5cdc6)],
    inner: [concrete(0xbdbfbb), plaster(0xdad9d1), boards(0xb89868), concrete(0xa9abaa)],
    ground: [concrete(0xa9aaa6), concrete(0x999a97)],
    floors: [concrete(0xa7a9a6), metal(0x8c949a), boards(0xb09060), concrete(0xb5b5ae)],
    roofs: [concrete(0xa9aba8)],
    trims: [concrete(0xc4c6c2), steel(0xe08a34), concrete(0xafb1ae), steel(0x3f6fa8)],
  },
  train: {
    ...WORKS,
    sun: aim(205, 33),
    clouds: 0.6,
    walls: [bricks(0xa8705a), concrete(0xc2c1b8), metal(0xa8623c), bricks(0xb58c72), concrete(0xb0b2a9), metal(0x8fa39a), plaster(0xd2ccb8, BASED | WORN), steel(0x8796a3)],
    inner: [concrete(0xc0c0b6), bricks(0xa67c68), plaster(0xcdd0bf, BASED), steel(0xa3a9aa)],
    ground: [asphalt(0x858584), dirt(0x978d78), concrete(0xadada5)],
    floors: [concrete(0xb3b4ac), boards(0x9c7a56), steel(0x8b9196)],
    roofs: [metal(0x9a6a48)],
    trims: [concrete(0xc6c6bc), steel(0xa0623e), concrete(0xb5b6ad)],
  },
  cache: {
    ...WORKS,
    walls: [concrete(0xb9bbb0), bricks(0xbfae8c), plaster(0xc9cbbd, BASED | WORN), metal(0x5f9a78), concrete(0xa4a79d), bricks(0x9a6b58), plaster(0xa9c4a8, WORN), steel(0xa5623c), concrete(0xc8c6b8)],
    inner: [plaster(0xc6ccbc, BASED | WORN), concrete(0xaeb0a6), tiles(0xcfd6d0), plaster(0xd4cfbd, BASED), bricks(0xa9a08c)],
    ground: [asphalt(0x77787a), dirt(0x857f68), concrete(0x9c9d96), asphalt(0x6b6c6c)],
    floors: [concrete(0xa1a39c), tiles(0xb1b8b4), boards(0x8f7250)],
    roofs: [metal(0x8a5f44), asphalt(0x707272)],
    trims: [concrete(0xbcbdb4), steel(0x4f8a68), metal(0x9c5f3a)],
  },
  overpass: {
    ...WORKS,
    sun: aim(-120, 43),
    walls: [concrete(0xb9bab4), bricks(0xa2705a), plaster(0xdcd6c6, BASED), concrete(0xa5a8a3), bricks(0xb89a72), plaster(0xc9c4b2, WORN), concrete(0xcac8bf), blocks(0xa9a698)],
    inner: [concrete(0xb6b8b3), tiles(0xd9dedb), plaster(0xd2d0c4), bricks(0x9a7462)],
    ground: [asphalt(0x7b7c7c), paving(0xa9a89e), dirt(0x7f8558), asphalt(0x858480)],
    floors: [concrete(0xa3a5a1), tiles(0xbfc5c4), paving(0x9c9a90)],
    roofs: [metal(0x8b9296), rooftiles(0x8a5d4c)],
    trims: [concrete(0xc2c3bd), steel(0x7d8a82), concrete(0xa9aba6), concrete(0xb5b6b0)],
  },
  eldorado: {
    ...STONE,
    sun: WARM.sun,
    haze: 0.0002,
    walls: [
      plaster(0x9d967c, ROUGH), blocks(0xa89f80), plaster(0x8c8a74, ROUGH), blocks(0x958f74), plaster(0xa7543f, ROUGH | WORN), plaster(0xa39a7c, ROUGH),
      blocks(0xb3a784), plaster(0x858772, ROUGH),
    ],
    inner: [blocks(0x8b8878), blocks(0x9a6a58), plaster(0x8f8a76, ROUGH), blocks(0x7c7f78)],
    ground: [paving(0xb5ac90), paving(0xa39c84), dirt(0x7f7850)],
    floors: [paving(0x98927c), paving(0x868474), boards(0x7a6142)],
    roofs: [blocks(0x8f8b6a), dirt(0x6f7a48)],
    trims: [plaster(0x9c9676, ROUGH), plaster(0xbf9a4c, ROUGH), plaster(0x8d8768, ROUGH)],
  },
  poseidon: {
    ...WARM,
    zenith: [0.15, 0.36, 0.74],
    horizon: [0.84, 0.9, 0.94],
    clouds: 0.26,
    walls: [plaster(0xf0eee8), plaster(0xe6e5df), blocks(0xb9b6ac), plaster(0xf2f0ea, ROUGH), plaster(0xdfe0dc), boards(0x8f6a50), plaster(0xecebe5)],
    inner: [plaster(0xe9e6de), plaster(0xdcdad2), boards(0x967256), tiles(0xd6dad8)],
    ground: [paving(0xc9c7c0), paving(0xaeb0ae), paving(0xd4d1c8)],
    floors: [paving(0xcfccc4), tiles(0xdad8d0), boards(0x8a674e)],
    roofs: [plaster(0xe4e2dc)],
    trims: [plaster(0xe8e6e0), plaster(0xd8d6ce), boards(0x82604a)],
  },
  debris: {
    ...WARM,
    sunlight: [3.7, 3.05, 2.2],
    zenith: [0.2, 0.38, 0.68],
    horizon: [0.9, 0.86, 0.8],
    clouds: 0.62,
    walls: [
      bricks(0xb06a4e), boards(0xa07850), plaster(0xcaa680, ROUGH | WORN), bricks(0xa8654c), boards(0x8f6a48), plaster(0xd8c4a2, WORN), blocks(0xb58662),
      boards(0xae8f64),
    ],
    inner: [plaster(0xc9ae8a, ROUGH | WORN), boards(0x987450), plaster(0xbfa98c), bricks(0xa06a52)],
    ground: [cobbles(0xab8566), dirt(0xa8815c), cobbles(0x9f7c60)],
    floors: [boards(0x93704e), paving(0xad8f72), dirt(0xb0885e)],
    roofs: [metal(0x9c6a50), rooftiles(0xa0664c), metal(0xa8987f)],
    trims: [boards(0x866244), plaster(0xbf9f7e), boards(0x9a7854)],
  },
  office: { ...WORKS, sun: aim(-30, 28), walls: [plaster(0xdcdcd4, BASED), bricks(0x9c6a58), concrete(0xc9cccb), plaster(0xc9c6b8, WORN), concrete(0xb4b9ba)], ground: [plaster(0xeef3f7), concrete(0xc6ccd1)] },
}

export const moodOf = (map: string): Mood => KINDS[map.replace(/^[a-z]+_/, '')] ?? WARM
