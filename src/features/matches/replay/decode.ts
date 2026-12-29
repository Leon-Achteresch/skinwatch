export type GrenadeKind = 'smoke' | 'flash' | 'he' | 'fire' | 'decoy'

export interface Flight {
  kind: GrenadeKind
  by: number | null
  path: [number, number, number, number][]
  burst: number | null
  until: number | null
}

interface Header {
  ticksPerSecond: number
  frameTicks: number
  weapons: string[]
  rounds: { from: number; frames: number }[]
  grenades: Flight[]
  shots: [number, number][]
  blinds: [number, number, number][]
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
}

export interface Recording extends Omit<Header, 'rounds'> {
  rounds: { from: number; to: number; frames: number; tracks: Track[] }[]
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
  money: number
  alive: boolean
  ducks: boolean
  scoped: boolean
  bomb: boolean
  defusing: boolean
  kit: boolean
}

const MAGIC = 'SKR1'
const HEAD = 8
const DEGREES = 180 / 32_768
const TURN = 65_536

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
  return { ...header, rounds }
}

export async function decode(encoded: string, players: number): Promise<Recording> {
  const text = atob(encoded)
  const bytes = new Uint8Array(text.length)
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index)
  return parse(await unzip(bytes), players)
}

const mix = (from: number, to: number, part: number) => from + (to - from) * part
const turn = (from: number, to: number, part: number) => from + ((((to - from) % TURN) + TURN * 1.5) % TURN - TURN / 2) * part

export function poseAt({ rounds, frameTicks, weapons }: Recording, round: number, player: number, tick: number): Pose | null {
  const { from, frames, tracks } = rounds[round] ?? { from: 0, frames: 0, tracks: [] }
  const track = tracks[player]
  if (!track || !frames) return null
  const exact = Math.min(Math.max((tick - from) / frameTicks, 0), frames - 1)
  const index = Math.floor(exact)
  const next = Math.min(index + 1, frames - 1)
  const flags = track.flags[index]!
  const jumped = Math.hypot(track.x[next]! - track.x[index]!, track.y[next]! - track.y[index]!) > 100
  const part = jumped ? 0 : exact - index
  return {
    x: mix(track.x[index]!, track.x[next]!, part),
    y: mix(track.y[index]!, track.y[next]!, part),
    z: mix(track.z[index]!, track.z[next]!, part),
    yaw: turn(track.yaw[index]!, track.yaw[next]!, part) * DEGREES,
    pitch: mix(track.pitch[index]!, track.pitch[next]!, part) * DEGREES,
    health: track.health[index]!,
    armor: track.armor[index]!,
    weapon: weapons[track.weapon[index]!] ?? '',
    money: track.money[index]!,
    alive: (flags & 1) > 0,
    ducks: (flags & 2) > 0,
    scoped: (flags & 4) > 0,
    bomb: (flags & 8) > 0,
    defusing: (flags & 16) > 0,
    kit: (flags & 32) > 0,
  }
}
