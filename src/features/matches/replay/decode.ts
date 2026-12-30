export type GrenadeKind = 'smoke' | 'flash' | 'he' | 'fire' | 'decoy'

export interface Flight {
  kind: GrenadeKind
  by: number | null
  path: [number, number, number, number][]
  burst: number | null
  until: number | null
}

export interface Skin {
  weapon: string
  item: number
  paint: number
  seed: number
  wear: number
}

interface Header {
  ticksPerSecond: number
  frameTicks: number
  weapons: string[]
  rounds: { from: number; frames: number }[]
  grenades: Flight[]
  shots: [number, number][]
  blinds: [number, number, number][]
  extras?: string[]
  loads?: number[][]
  swings?: [number, number][]
  reloads?: [number, number][]
  plants?: [number, number][]
  hurts?: [number, number | null, number, number, boolean][]
  crosshairs?: [number, number, string][]
  skins?: Skin[]
  worn?: [number, number, number, number | null][]
  gloves?: [number, number, number | null][]
  agents?: [number, number, number][]
  views?: [tick: number, player: number, place: [right: number, ahead: number, up: number, fov: number], isLeft: boolean][]
  kicks?: [tick: number, player: number, turn: [pitch: number, yaw: number, pitchSpeed: number, yawSpeed: number, nod: number, shake: number]][]
  flinches?: [tick: number, player: number, pitch: number][]
}

export interface Track {
  x: Int16Array
  y: Int16Array
  z: Int16Array
  yaw: Int16Array
  pitch: Int16Array
  health: Uint8Array
  armor: Uint8Array
  flags: Uint8Array
  weapon: Uint8Array
  money: Int16Array
  ammo?: Uint8Array
  reserve?: Uint8Array
  stance?: Uint8Array
  load?: Int16Array
  motion?: Motion
}

interface Motion {
  x: Float32Array
  y: Float32Array
  z: Float32Array
  yaw: Float32Array
  pitch: Float32Array
  duck: Float32Array
  steps: Float32Array
  way: Float32Array
  taken: Int32Array
}

export interface Recording extends Omit<Header, 'rounds'> {
  rounds: { from: number; to: number; frames: number; tracks: Track[] }[]
  looks: Map<number, [number, Skin | null][]>
}

export interface Pose {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  health: number
  armor: number
  weapon: string
  skin: Skin | null
  money: number
  alive: boolean
  duck: number
  scoped: boolean
  bomb: boolean
  defusing: boolean
  kit: boolean
  windup: number | null
  silenced: boolean
  helmet: boolean
  airborne: boolean
  zoom: number
  ammo: number | null
  reserve: number | null
  load: readonly number[]
  vx: number
  vy: number
  vz: number
  steps: number
  way: number
  drawn: number
}

const MAGIC = 'SKR1'
const HEAD = 8
const DEGREES = 180 / 32_768
const TURN = 65_536
const EXTRAS = 'ammo,reserve,stance,load'
const LEAP = 100
const SMOOTH = [6, 4, 1] as const
const FALLING = 260
const PLAYERS = 32
export const RUN = 250
const STRIDES = [58, 146] as const
export const UNKNOWN_RESERVE = 255

async function unzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export function parse(bytes: Uint8Array, players: number): Recording {
  const text = new TextDecoder()
  if (text.decode(bytes.subarray(0, 4)) !== MAGIC) throw new Error('unknown recording')
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true)
  const header = JSON.parse(text.decode(bytes.subarray(HEAD, HEAD + size))) as Header
  let at = HEAD + size
  const plain = (count: number) => {
    const part = bytes.slice(at, at + count)
    if (part.length < count) throw new Error('short recording')
    at += count
    return part
  }
  const steps = (count: number) => {
    const [low, high] = [plain(count), plain(count)]
    const values = new Int16Array(count)
    let last = 0
    for (let index = 0; index < count; index++) {
      last = (last + low[index]! + (high[index]! << 8)) & 0xffff
      values[index] = last
    }
    return values
  }
  const rounds = header.rounds.map(({ from, frames }) => ({
    from,
    frames,
    to: from + Math.max(0, frames - 1) * header.frameTicks,
    tracks: Array.from({ length: players }, (): Track => ({
      x: steps(frames),
      y: steps(frames),
      z: steps(frames),
      yaw: steps(frames),
      pitch: steps(frames),
      health: plain(frames),
      armor: plain(frames),
      flags: plain(frames),
      weapon: plain(frames),
      money: steps(frames),
    })),
  }))
  if (header.extras?.join().startsWith(EXTRAS)) {
    for (const { frames, tracks } of rounds) {
      for (const track of tracks) {
        track.ammo = plain(frames)
        track.reserve = plain(frames)
        track.stance = plain(frames)
        track.load = steps(frames)
      }
    }
  }
  return { ...header, rounds, looks: looksOf(header) }
}

function looksOf({ worn = [], skins = [] }: Header): Recording['looks'] {
  const looks: Recording['looks'] = new Map()
  for (const [tick, player, weapon, skin] of worn) {
    const key = weapon * PLAYERS + player
    const known = looks.get(key)
    const look: [number, Skin | null] = [tick, skin === null ? null : (skins[skin] ?? null)]
    if (known) known.push(look)
    else looks.set(key, [look])
  }
  return looks
}

const latest = <T extends [number, ...unknown[]]>(all: T[] | undefined, tick: number) => all?.findLast(([at]) => at <= tick)

const own = <T extends [number, number, ...unknown[]]>(all: T[] | undefined, player: number) => all?.filter(([, by]) => by === player)

export const agentAt = ({ agents }: Recording, player: number, tick: number): number | null => {
  const all = own(agents, player)
  return (latest(all, tick) ?? all?.[0])?.[2] ?? null
}

export interface Seat {
  right: number
  ahead: number
  up: number
  fov: number
  isLeft: boolean
}

export function seatAt({ views }: Recording, player: number, tick: number): Seat {
  const all = own(views, player)
  const [, , [right, ahead, up, fov], isLeft] = latest(all, tick) ?? all?.[0] ?? [0, 0, [1, 1, -1, 60], false]
  return { right, ahead, up, fov, isLeft }
}

export const crosshairAt = ({ crosshairs }: Recording, player: number, tick: number): string | null => {
  const all = own(crosshairs, player)
  return (latest(all, tick) ?? all?.[0])?.[2] ?? null
}

export const glovesAt = ({ gloves, skins = [] }: Recording, player: number, tick: number): Skin | null => skins[latest(own(gloves, player), tick)?.[2] ?? -1] ?? null

export function wornBy({ worn = [], gloves = [], skins = [] }: Recording, player: number): Skin[] {
  const used = [...worn.map(([, by, , skin]) => ({ by, skin })), ...gloves.map(([, by, skin]) => ({ by, skin }))]
  return [...new Set(used.flatMap(({ by, skin }) => (by === player && skin !== null ? [skin] : [])))].flatMap((index) => skins[index] ?? [])
}

export async function decode(encoded: string, players: number): Promise<Recording> {
  const text = atob(encoded)
  const bytes = new Uint8Array(text.length)
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index)
  return parse(await unzip(bytes), players)
}

const mix = (from: number, to: number, part: number) => from + (to - from) * part

const isLeap = ({ x, y }: Track, frame: number) => Math.hypot(x[frame]! - x[frame - 1]!, y[frame]! - y[frame - 1]!) > LEAP

function smoothed(values: Int16Array, part: Int32Array): Float32Array {
  const out = new Float32Array(values.length)
  for (let frame = 0; frame < values.length; frame++) {
    let sum = 0
    let weight = 0
    for (let away = -2; away <= 2; away++) {
      if (part[frame + away] !== part[frame]) continue
      const share = SMOOTH[Math.abs(away)]!
      sum += values[frame + away]! * share
      weight += share
    }
    out[frame] = sum / weight
  }
  return out
}

function unwound(values: Int16Array): Float32Array {
  const out = new Float32Array(values.length)
  let turns = 0
  for (let frame = 0; frame < values.length; frame++) {
    const step = frame ? values[frame]! - values[frame - 1]! : 0
    if (step > TURN / 2) turns -= TURN
    else if (step < -TURN / 2) turns += TURN
    out[frame] = (values[frame]! + turns) * DEGREES
  }
  return out
}

function motionOf(track: Track, perSecond: number): Motion {
  if (track.motion) return track.motion
  const frames = track.x.length
  const part = new Int32Array(frames)
  for (let frame = 1; frame < frames; frame++) part[frame] = part[frame - 1]! + (isLeap(track, frame) ? 1 : 0)
  const [x, y, z] = [smoothed(track.x, part), smoothed(track.y, part), smoothed(track.z, part)]
  const duck = new Float32Array(frames)
  const steps = new Float32Array(frames)
  const walked = new Float32Array(frames)
  const taken = new Int32Array(frames)
  for (let frame = 0; frame < frames; frame++) {
    const isDown = (track.flags[frame]! & 2) > 0 ? 1 : 0
    duck[frame] = track.stance ? (track.stance[frame]! >> 4) / 15 : frame ? duck[frame - 1]! + (isDown - duck[frame - 1]!) * 0.45 : isDown
    if (!frame) continue
    const way = part[frame] === part[frame - 1] ? Math.hypot(x[frame]! - x[frame - 1]!, y[frame]! - y[frame - 1]!) : 0
    walked[frame] = walked[frame - 1]! + way
    steps[frame] = steps[frame - 1]! + way / mix(STRIDES[0], STRIDES[1], Math.min(1, (way * perSecond) / RUN))
    taken[frame] = track.weapon[frame] === track.weapon[frame - 1] ? taken[frame - 1]! : frame
  }
  track.motion = { x, y, z, yaw: unwound(track.yaw), pitch: unwound(track.pitch), duck, steps, way: walked, taken }
  return track.motion
}

function curve(values: Float32Array, index: number, part: number, first: number, last: number): number {
  const from = values[index]!
  const to = values[Math.min(index + 1, last)]!
  const step = to - from
  const slope = (a: number, b: number) => (a * b > 0 ? (2 * a * b) / (a + b) : 0)
  const before = slope(from - values[Math.max(index - 1, first)]!, step)
  const after = slope(step, values[Math.min(index + 2, last)]! - to)
  const [square, cube] = [part * part, part * part * part]
  return (2 * cube - 3 * square + 1) * from + (cube - 2 * square + part) * before + (3 * square - 2 * cube) * to + (cube - square) * after
}

const NOTHING: readonly number[] = []

export function poseAt({ rounds, frameTicks, weapons, loads, looks, views, ticksPerSecond }: Recording, round: number, player: number, tick: number): Pose | null {
  const { from, frames, tracks } = rounds[round] ?? { from: 0, frames: 0, tracks: [] }
  const track = tracks[player]
  if (!track || !frames) return null
  const motion = motionOf(track, ticksPerSecond / frameTicks)
  const exact = Math.min(Math.max((tick - from) / frameTicks, 0), frames - 1)
  const index = Math.floor(exact)
  const next = Math.min(index + 1, frames - 1)
  const flags = track.flags[index]!
  const stance = track.stance?.[index] ?? 0
  const isBroken = next === index || isLeap(track, next)
  const part = isBroken ? 0 : exact - index
  const first = index > 0 && isLeap(track, index) ? index : 0
  const last = part && next < frames - 1 && isLeap(track, next + 1) ? next : frames - 1
  const at = (values: Float32Array) => (part ? curve(values, index, part, first, last) : values[index]!)
  const speed = isBroken ? 0 : ticksPerSecond / frameTicks
  const before = Math.max(index - 1, first)
  const pace = (values: Float32Array) => ((values[next]! - values[before]!) / Math.max(1, next - before)) * speed
  const alive = (flags & 1) > 0
  const vz = pace(motion.z)
  return {
    x: at(motion.x),
    y: at(motion.y),
    z: at(motion.z),
    yaw: at(motion.yaw),
    pitch: at(motion.pitch),
    health: track.health[index]!,
    armor: track.armor[index]!,
    weapon: weapons[track.weapon[index]!] ?? '',
    skin: latest(looks.get(track.weapon[index]! * PLAYERS + player), tick)?.[1] ?? null,
    money: track.money[index]!,
    alive,
    duck: mix(motion.duck[index]!, motion.duck[next]!, part),
    scoped: (flags & 4) > 0,
    bomb: (flags & 8) > 0,
    defusing: (flags & 16) > 0,
    kit: (flags & 32) > 0,
    windup: flags & 64 ? (stance & 3) / 2 : null,
    silenced: !views || (flags & 128) > 0,
    helmet: track.stance ? (stance & 4) > 0 : track.armor[index]! > 0,
    airborne: track.stance ? (stance & 8) > 0 : Math.abs(vz) > FALLING,
    zoom: flags & 4 ? Math.max(1, stance & 3) : 0,
    ammo: track.ammo?.[index] ?? null,
    reserve: track.reserve?.[index] ?? null,
    load: loads?.[track.load?.[index] ?? -1] ?? NOTHING,
    vx: pace(motion.x),
    vy: pace(motion.y),
    vz,
    steps: mix(motion.steps[index]!, motion.steps[next]!, part),
    way: mix(motion.way[index]!, motion.way[next]!, part),
    drawn: tick - from - motion.taken[index]! * frameTicks,
  }
}
