import { chance } from './chance'
import type { SoundName } from './cues'
import type { Facts } from './guns'

export type Wave = Float32Array<ArrayBuffer>

export interface Order {
  sound: SoundName
  weapon: string
  variant: number
  facts: Pick<Facts, 'kick' | 'quiet' | 'spare' | 'hold'>
}

const TAU = Math.PI * 2
const PEAK = 0.92

const fade = (time: number, length: number) => (time < 0 ? 0 : Math.exp(-time / length))
const swell = (time: number, middle: number, width: number) => Math.exp(-(((time - middle) / width) ** 2))
const uneven = (time: number, pace: number) => 0.76 + 0.13 * Math.sin(TAU * pace * time) + 0.11 * Math.sin(TAU * pace * 1.618 * time + 1.3)
const metal = (time: number, tones: readonly number[], length: number) => (time < 0 ? 0 : tones.reduce((sum, tone, index) => sum + (Math.sin(TAU * tone * time) * Math.exp((-time * (1 + index * 0.35)) / length)) / tones.length, 0))

function randomOf(seed: number) {
  let state = Math.floor(chance(seed) * 2 ** 31) | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 2_147_483_648 - 1
  }
}

function filter(rate: number) {
  let one = 0
  let two = 0
  return (value: number, cutoff: number) => {
    const share = 1 - Math.exp((-TAU * cutoff) / rate)
    one += (value - one) * share
    two += (one - two) * share
    return two
  }
}

type Voice = (time: number, white: number) => number
type Recipe = (rate: number, seed: number) => { seconds: number; voice: Voice; drive?: number }

function gun(weapon: string, { kick, quiet, spare, hold }: Order['facts']): Recipe {
  const own = [...weapon].reduce((sum, letter) => sum + letter.charCodeAt(0), 0)
  const shift = 0.92 + chance(own) * 0.16
  const isShot = spare === 32
  const strong = Math.max(0.5, kick)
  const deep = (isShot ? 74 : hold === 'pistol' || hold === 'twin' ? 138 : 122) * shift * strong ** -0.42
  if (hold === 'zap') return (rate) => {
    const low = filter(rate)
    return { seconds: 0.5, voice: (time, white) => (Math.sign(Math.sin(TAU * 92 * time)) * 0.4 + white * 0.8) * (0.5 + 0.5 * Math.sin(TAU * 47 * time)) * fade(time, 0.14) + low(white, 900) * fade(time, 0.2) }
  }
  if (quiet) return (rate) => {
    const [air, low] = [filter(rate), filter(rate)]
    return {
      seconds: 0.42,
      voice: (time, white) =>
        air(white, 700 + 2_600 * fade(time, 0.02)) * fade(time, 0.03) * 2.4 + white * fade(time, 0.0016) * 0.35 + Math.sin(TAU * (deep * time + 2.4 * (1 - fade(time, 0.02)))) * fade(time, 0.045) * 0.55 + metal(time - 0.034, [1_870 * shift, 2_930, 4_310, 5_870], 0.014) * 0.32 + metal(time - 0.071, [1_490 * shift, 3_170, 4_730], 0.012) * 0.24 + low(white, 520) * fade(time - 0.03, 0.09) * 0.3,
    }
  }
  const length = 0.036 + strong * 0.03 + (isShot ? 0.03 : 0)
  const tail = 0.16 + strong * 0.12
  return (rate, seed) => {
    const [bright, dull, far] = [filter(rate), filter(rate), filter(rate)]
    const wobble = 5 + chance(seed) * 4
    return {
      seconds: 0.5 + tail * 3.2,
      drive: 1.7,
      voice: (time, white) => {
        const crack = white * fade(time, 0.0028 + strong * 0.0006) * 1.5
        const blast = bright(white, 520 + (isShot ? 4_300 : 6_400) * shift * fade(time, 0.034)) * fade(time, length) * 2.7
        const body = Math.sin(TAU * (deep * time + (deep / 26) * (1 - fade(time, 0.03)))) * fade(time, 0.05 + strong * 0.022) * (0.75 + strong * 0.16)
        const slap = dull(white, 1_900) * (fade(time - 0.052, 0.03) * 0.42 + fade(time - 0.104, 0.045) * 0.26 + fade(time - 0.19, 0.06) * 0.15)
        const roll = far(white, 260 + 900 * fade(time, 0.2)) * fade(time - 0.02, tail) * uneven(time, wobble) * 0.62 * Math.min(1.5, strong)
        const works = spare > 0 ? metal(time - 0.042, [2_310 * shift, 3_470, 5_210], 0.011) * 0.14 : 0
        return crack + blast + body + slap + roll + works
      },
    }
  }
}

const click = (tone: number, length: number, thud: number): Recipe => (rate) => {
  const low = filter(rate)
  return { seconds: length * 9 + 0.06, voice: (time, white) => metal(time, [tone, tone * 1.53, tone * 2.27, tone * 3.11], length) + white * fade(time, 0.0016) * 0.5 + low(white, 900) * fade(time, 0.02) * 0.6 + Math.sin(TAU * 170 * time) * fade(time, 0.022) * thud }
}

const tones = (notes: readonly (readonly [number, number, number])[]): Recipe => () => ({
  seconds: Math.max(...notes.map(([at, , length]) => at + length * 5)),
  voice: (time) => notes.reduce((sum, [at, tone, length]) => sum + (time < at ? 0 : (Math.sin(TAU * tone * (time - at)) + Math.sin(TAU * tone * 2.004 * (time - at)) * 0.3) * Math.min(1, (time - at) / 0.003) * fade(time - at, length)), 0),
})

const boom = (deep: number, length: number, seconds: number): Recipe => (rate, seed) => {
  const [bright, dull, far] = [filter(rate), filter(rate), filter(rate)]
  return {
    seconds,
    drive: 2,
    voice: (time, white) =>
      white * fade(time, 0.006) * 1.4 + bright(white, 240 + 5_200 * fade(time, length * 0.42)) * fade(time, length) * 3 + Math.sin(TAU * (deep * time + (deep / 14) * (1 - fade(time, 0.06)))) * fade(time, length * 1.3) * 1.2 + dull(white, 900) * fade(time - 0.13, length * 0.8) * 0.8 + far(white, 170 + 420 * fade(time, seconds * 0.2)) * fade(time - 0.05, seconds * 0.24) * uneven(time, 3 + chance(seed) * 3) * 1.5,
  }
}

const RECIPES: Record<Exclude<SoundName, 'shot'>, Recipe> = {
  whiz: (rate) => {
    const [high, low] = [filter(rate), filter(rate)]
    return { seconds: 0.22, voice: (time, white) => (high(white, 5_200 - 14_000 * time) - low(white, 1_500)) * swell(time, 0.05, 0.034) }
  },
  impact: (rate) => {
    const low = filter(rate)
    return { seconds: 0.2, voice: (time, white) => white * fade(time, 0.0022) + low(white, 1_500) * fade(time, 0.02) * 1.6 + low(white, 700) * fade(time - 0.03, 0.04) * 0.4 }
  },
  magOut: (rate) => {
    const slide = filter(rate)
    return { seconds: 0.3, voice: (time, white) => metal(time, [1_240, 2_050, 3_310, 4_620], 0.014) + white * fade(time, 0.0015) * 0.5 + (white - slide(white, 1_800)) * swell(time, 0.075, 0.035) * 0.16 + Math.sin(TAU * 210 * time) * fade(time, 0.02) * 0.4 }
  },
  magIn: click(1_020, 0.017, 1.1),
  rack: (rate) => {
    const slide = filter(rate)
    return { seconds: 0.36, voice: (time, white) => metal(time, [1_680, 2_560, 3_920, 5_480], 0.012) * 0.8 + (white - slide(white, 2_200)) * swell(time, 0.06, 0.03) * 0.2 + metal(time - 0.115, [1_420, 2_330, 3_610, 4_980], 0.017) * 1.1 + white * fade(time - 0.115, 0.002) * 0.6 + Math.sin(TAU * 190 * time) * fade(time - 0.115, 0.024) * 0.6 }
  },
  shell: click(1_560, 0.012, 0.7),
  draw: (rate) => {
    const [cloth, low] = [filter(rate), filter(rate)]
    return { seconds: 0.36, voice: (time, white) => (cloth(white, 3_200) - low(white, 700)) * (swell(time, 0.07, 0.045) + swell(time, 0.17, 0.03) * 0.6) * 0.5 + metal(time - 0.2, [1_930, 2_870, 4_260], 0.01) * 0.5 }
  },
  zoom: click(2_400, 0.006, 0.2),
  swing: (rate) => {
    const [high, low] = [filter(rate), filter(rate)]
    return { seconds: 0.32, voice: (time, white) => (high(white, 900 + 3_400 * swell(time, 0.11, 0.06)) - low(white, 420)) * swell(time, 0.11, 0.05) }
  },
  stab: (rate) => {
    const low = filter(rate)
    return { seconds: 0.26, voice: (time, white) => low(white, 1_100) * fade(time, 0.03) * 2 + Math.sin(TAU * 96 * time) * fade(time, 0.05) + white * fade(time, 0.003) * 0.4 }
  },
  step: (rate, seed) => {
    const [low, scuff] = [filter(rate), filter(rate)]
    const [cut, late] = [680 + chance(seed) * 520, 0.035 + chance(seed + 1) * 0.02]
    return { seconds: 0.2, voice: (time, white) => low(white, cut) * Math.min(1, time / 0.002) * fade(time, 0.02) * 2.6 + Math.sin(TAU * 84 * time) * fade(time, 0.026) * 0.7 + (white - scuff(white, 1_700)) * swell(time, late, 0.013) * 0.13 }
  },
  land: (rate) => {
    const [low, scuff] = [filter(rate), filter(rate)]
    return { seconds: 0.34, voice: (time, white) => low(white, 620) * fade(time, 0.045) * 2.6 + Math.sin(TAU * 62 * time) * fade(time, 0.055) + (white - scuff(white, 1_500)) * swell(time, 0.05, 0.022) * 0.16 }
  },
  throw: (rate) => {
    const [high, low] = [filter(rate), filter(rate)]
    return { seconds: 0.34, voice: (time, white) => (high(white, 1_900) - low(white, 380)) * swell(time, 0.13, 0.06) + metal(time, [3_120, 4_890], 0.008) * 0.25 }
  },
  bounce: (rate) => {
    const low = filter(rate)
    return { seconds: 0.3, voice: (time, white) => metal(time, [1_730, 2_690, 4_170, 6_010], 0.03) + metal(time - 0.055, [1_830, 2_790, 4_310], 0.016) * 0.35 + low(white, 1_300) * fade(time, 0.008) }
  },
  smoke: (rate) => {
    const [pop, hiss] = [filter(rate), filter(rate)]
    return { seconds: 2.4, voice: (time, white) => pop(white, 1_100) * fade(time, 0.05) * 2.4 + Math.sin(TAU * 78 * time) * fade(time, 0.07) + (white - hiss(white, 2_300)) * Math.min(1, time / 0.05) * fade(time, 0.6) * 0.3 }
  },
  flash: (rate) => {
    const [bright, dull] = [filter(rate), filter(rate)]
    return { seconds: 1.3, drive: 1.8, voice: (time, white) => white * fade(time, 0.009) * 1.7 + bright(white, 1_100 + 6_000 * fade(time, 0.05)) * fade(time, 0.08) * 2 + Math.sin(TAU * 112 * time) * fade(time, 0.07) * 0.8 + dull(white, 800) * fade(time - 0.08, 0.22) * 0.7 }
  },
  he: boom(52, 0.19, 2.2),
  blast: boom(33, 0.62, 5),
  glass: (rate, seed) => {
    const low = filter(rate)
    const bits = Array.from({ length: 14 }, (_, index) => [chance(seed + index) ** 2 * 0.24, 2_300 + chance(seed * 2 + index) * 5_600, 0.02 + chance(seed * 3 + index) * 0.05] as const)
    return { seconds: 1.1, voice: (time, white) => bits.reduce((sum, [at, tone, length]) => sum + (time < at ? 0 : Math.sin(TAU * tone * (time - at)) * fade(time - at, length) * 0.22), 0) + white * fade(time, 0.005) * 0.6 + low(white, 300 + 1_100 * swell(time, 0.24, 0.16)) * swell(time, 0.3, 0.22) * 2.4 }
  },
  burn: (rate, seed) => {
    const [low, crisp] = [filter(rate), filter(rate)]
    const cracks = Array.from({ length: 16 }, (_, index) => 0.08 + chance(seed + index * 1.7) * 1.1)
    return { seconds: 1.36, voice: (time, white) => Math.sin(Math.PI * Math.min(1, time / 1.36)) ** 0.6 * (low(white, 420) * 1.5 + crisp(white, 5_000) * cracks.reduce((sum, at) => sum + fade(time - at, 0.004), 0) * 0.7) }
  },
  hit: (rate) => {
    const low = filter(rate)
    return { seconds: 0.2, voice: (time, white) => low(white, 1_250) * fade(time, 0.018) * 2.6 + Math.sin(TAU * 128 * time) * fade(time, 0.03) }
  },
  helmet: () => ({ seconds: 0.5, voice: (time, white) => metal(time, [2_140, 3_390, 4_980, 7_020], 0.075) * 1.3 + white * fade(time, 0.0025) * 0.8 + Math.sin(TAU * 176 * time) * fade(time, 0.02) * 0.6 }),
  body: (rate) => {
    const low = filter(rate)
    return { seconds: 0.55, voice: (time, white) => low(white, 460) * (fade(time, 0.06) + fade(time - 0.17, 0.05) * 0.6) * 2.4 + Math.sin(TAU * 58 * time) * (fade(time, 0.07) + fade(time - 0.17, 0.05) * 0.5) }
  },
  beep: tones([[0, 1_318, 0.05], [0.018, 1_976, 0.03]]),
  key: tones([[0, 1_046, 0.024]]),
  armed: tones([[0, 988, 0.06], [0.11, 1_318, 0.06], [0.22, 1_760, 0.12]]),
  disarmed: tones([[0, 1_760, 0.07], [0.12, 1_318, 0.07], [0.24, 988, 0.16]]),
  ratchet: click(1_980, 0.008, 0.3),
}

const VARIANTS: Partial<Record<SoundName, number>> = { shot: 3, step: 5, impact: 3, bounce: 3, burn: 3, hit: 3 }

export const variantsOf = (sound: SoundName) => VARIANTS[sound] ?? 1
export const SOUNDS = Object.keys(RECIPES) as SoundName[]

export function waveOf({ sound, weapon, variant, facts }: Order, rate: number): Wave {
  const recipe = sound === 'shot' ? gun(weapon, facts) : RECIPES[sound]
  const seed = variant * 31.7 + sound.length * 5.3 + weapon.length
  const random = randomOf(seed)
  const { seconds, voice, drive } = recipe(rate, seed)
  const out = new Float32Array(Math.ceil(seconds * rate))
  let most = 0
  for (let index = 0; index < out.length; index++) {
    const time = index / rate
    const value = voice(time, random())
    out[index] = drive ? Math.tanh(value * drive) : value
    most = Math.max(most, Math.abs(out[index]!))
  }
  const end = Math.min(out.length, Math.round(rate * 0.04))
  for (let index = 0; index < out.length; index++) out[index]! *= (PEAK / (most || 1)) * Math.min(1, (out.length - index) / end)
  return out
}

export function roomOf(rate: number): [Wave, Wave] {
  return [1, 2].map((seed) => {
    const random = randomOf(seed * 9.1)
    const low = filter(rate)
    const out = new Float32Array(Math.ceil(rate * 1.1))
    for (let index = 0; index < out.length; index++) {
      const time = index / rate
      out[index] = low(random(), 5_200 - 3_600 * Math.min(1, time)) * fade(time, 0.21) * Math.min(1, time / 0.012)
    }
    return out
  }) as [Wave, Wave]
}
