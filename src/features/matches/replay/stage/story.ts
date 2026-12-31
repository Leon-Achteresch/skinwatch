import { Vector3 } from 'three'
import type { MatchKill } from '@/bindings/MatchKill'
import type { MatchReport } from '@/bindings/MatchReport'
import type { Rays } from '../world/rays'
import { type Flight, type Pose, poseAt, type Recording } from '../decode'
import { chance } from './chance'
import { type Facts, factsOf } from './guns'
import { aimOf, eyesOf } from './posture'
import { strayAt } from './recoil'

const FAR = 6_000
const CALM = 2.4
const PELLETS = 8
const CLEARING = 0.4
const DEFUSES = 17
const SCORCH = { damage: 9, reach: 260, ticks: 460 }
const BLAST = 6
const GLANCE = 0.5
const GLANCES = 16

export type Wound = NonNullable<Recording['hurts']>[number]

export interface Hit {
  at: Vector3
  normal: Vector3
  isWall: boolean
  dim?: number
}

export interface Shot {
  tick: number
  player: number
  weapon: string
  facts: Facts
  order: number
  eyes: Vector3
  ahead: Vector3
  hits: Hit[]
  victim: number | null
  struck: Vector3 | null
}

export const lastBefore = (ticks: readonly number[], tick: number): number => {
  let [low, high] = [0, ticks.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (ticks[middle]! <= tick) low = middle + 1
    else high = middle
  }
  return low - 1
}

const byPlayer = (count: number, events: readonly (readonly [number, number])[]) => {
  const out = Array.from({ length: count }, (): number[] => [])
  for (const [tick, player] of events) out[player]?.push(tick)
  return out
}

export type BombState = { kind: 'carried'; player: number } | { kind: 'dropped'; at: Vector3; since: number } | { kind: 'planted'; at: Vector3; since: number; isOver: boolean }

export class Story {
  readonly shots: number[][]
  readonly swings: number[][]
  readonly reloads: number[][]
  readonly plants: number[][]
  readonly throws: Flight[][]
  readonly wounds: Wound[][]
  private readonly known = new Map<number, Shot[]>()
  private knownRays: Rays | null = null
  private readonly lives = new Map<number, readonly [number, number]>()
  private readonly carried = new Map<number, { from: number; to: number; player: number }[]>()

  constructor(readonly recording: Recording, readonly report: MatchReport) {
    const count = report.players.length
    this.shots = byPlayer(count, recording.shots)
    this.swings = byPlayer(count, recording.swings ?? [])
    this.reloads = byPlayer(count, recording.reloads ?? [])
    this.plants = byPlayer(count, recording.plants ?? [])
    this.throws = Array.from({ length: count }, () => [])
    this.wounds = Array.from({ length: count }, (_, player) => (recording.hurts ?? []).filter(([, , victim]) => victim === player))
    for (const flight of recording.grenades) if (flight.by !== null && flight.path.length) this.throws[flight.by]?.push(flight)
  }

  since(ticks: readonly number[], tick: number): number {
    const index = lastBefore(ticks, tick)
    return index < 0 ? Infinity : tick - ticks[index]!
  }

  spray(player: number, tick: number, gap: number): number {
    const ticks = this.shots[player]!
    let index = lastBefore(ticks, tick)
    let count = 0
    while (index > 0 && ticks[index]! - ticks[index - 1]! < gap * CALM) {
      count++
      index--
    }
    return count
  }

  blindness(player: number, tick: number): number {
    let most = 0
    for (const [at, ticks, victim] of this.recording.blinds) {
      if (victim === player && tick >= at && tick < at + ticks) most = Math.max(most, Math.min(1, (at + ticks - tick) / (ticks * CLEARING)))
    }
    return most
  }

  blastOf(round: number, [at, by, victim, damage]: Wound): Flight | undefined {
    const pose = this.poseOf(round, victim, at)
    return this.recording.grenades.find(({ kind, by: thrower, burst, path }) => {
      if (thrower !== by || burst === null || at < burst || !path.length) return false
      if (kind === 'he') return at - burst < BLAST
      const [, x, y] = path.at(-1)!
      return kind === 'fire' && pose !== null && damage <= SCORCH.damage && at - burst < SCORCH.ticks && Math.hypot(x - pose.x, y - pose.y) < SCORCH.reach
    })
  }

  sourceOf(round: number, wound: Wound): readonly [number, number] | null {
    const [at, by, victim] = wound
    const blast = this.blastOf(round, wound)
    if (blast) return [blast.path.at(-1)![1], blast.path.at(-1)![2]]
    const foe = by === null || by === victim ? null : this.poseOf(round, by, at)
    return foe && [foe.x, foe.y]
  }

  spanOf(round: number, player: number): readonly [number, number] {
    const key = round * 100 + player
    let span = this.lives.get(key)
    if (!span) {
      const { from, tracks } = this.recording.rounds[round] ?? { from: 0, tracks: [] }
      const flags = tracks[player]?.flags ?? new Uint8Array()
      const first = flags.findIndex((flag) => (flag & 1) > 0)
      const last = flags.findLastIndex((flag) => (flag & 1) > 0)
      const { frameTicks } = this.recording
      span = first < 0 ? [Infinity, Infinity] : [from + first * frameTicks, last === flags.length - 1 ? Infinity : from + last * frameTicks]
      this.lives.set(key, span)
    }
    return span
  }

  soon(round: number, player: number, tick: number): Pose[] {
    const { recording } = this
    const ahead = Array.from({ length: GLANCES }, (_, glance) => poseAt(recording, round, player, tick + (glance + 1) * GLANCE * recording.ticksPerSecond))
    return ahead.filter((pose) => !!pose?.alive) as Pose[]
  }

  poseOf(round: number, player: number, tick: number): Pose | null {
    const [first] = this.spanOf(round, player)
    return first === Infinity ? null : poseAt(this.recording, round, player, Math.max(tick, first))
  }

  defusingIn(round: number, tick: number): { player: number; since: number; hasKit: boolean } | null {
    const { from, tracks } = this.recording.rounds[round] ?? { from: 0, tracks: [] }
    const { frameTicks } = this.recording
    const frame = Math.max(0, Math.floor((tick - from) / frameTicks))
    for (const [player, { flags }] of tracks.entries()) {
      const does = (at: number) => (flags[at]! & DEFUSES) === DEFUSES
      if (!does(frame)) continue
      let start = frame
      while (start > 0 && does(start - 1)) start--
      return { player, since: tick - from - start * frameTicks, hasKit: (flags[frame]! & 32) > 0 }
    }
    return null
  }

  deathOf(round: number, player: number, tick: number): MatchKill | undefined {
    return this.report.kills.findLast((kill) => kill.round === round + 1 && kill.victim === player && kill.tick <= tick)
  }

  private carriersOf(round: number) {
    let spans = this.carried.get(round)
    if (spans) return spans
    spans = []
    const { from, tracks } = this.recording.rounds[round] ?? { from: 0, tracks: [] }
    for (const [player, { flags }] of tracks.entries()) {
      let start = -1
      for (let frame = 0; frame <= flags.length; frame++) {
        const has = frame < flags.length && (flags[frame]! & 9) === 9
        if (has && start < 0) start = frame
        if (!has && start >= 0) {
          spans.push({ from: from + start * this.recording.frameTicks, to: from + (frame - 1) * this.recording.frameTicks, player })
          start = -1
        }
      }
    }
    spans.sort((one, two) => one.from - two.from)
    this.carried.set(round, spans)
    return spans
  }

  bombIn(round: number, tick: number): BombState | null {
    const { planted, end, reason } = this.report.rounds[round] ?? { planted: null, end: 0, reason: 'other' }
    const spans = this.carriersOf(round).filter((span) => span.from <= tick)
    const last = spans.reduce<(typeof spans)[number] | null>((best, span) => (!best || span.to > best.to ? span : best), null)
    if (!last) return null
    const at = (time: number) => {
      const pose = poseAt(this.recording, round, last.player, time)
      return pose ? new Vector3(pose.x, pose.y, pose.z) : null
    }
    if (planted !== null && tick >= planted) {
      const spot = at(planted)
      return spot && { kind: 'planted', at: spot, since: tick - planted, isOver: tick >= end && reason !== 'kills' }
    }
    if (last.to >= tick - this.recording.frameTicks) return { kind: 'carried', player: last.player }
    const spot = at(last.to)
    return spot && { kind: 'dropped', at: spot, since: tick - last.to }
  }

  shotsIn(round: number, rays: Rays | null): Shot[] {
    if (this.knownRays !== rays) {
      this.known.clear()
      this.knownRays = rays
    }
    let shots = this.known.get(round)
    if (shots) return shots
    const span = this.recording.rounds[round]
    shots = []
    this.known.set(round, shots)
    if (!span) return shots
    for (const [tick, player] of this.recording.shots) {
      if (tick < span.from || tick > span.to) continue
      const pose = poseAt(this.recording, round, player, tick)
      if (pose?.alive) shots.push(this.shoot(pose, tick, player, round, rays))
    }
    return shots
  }

  private shoot(pose: Pose, tick: number, player: number, round: number, rays: Rays | null): Shot {
    const facts = factsOf(pose.weapon)
    const order = this.spray(player, tick, facts.gap)
    const eyes = eyesOf(pose)
    const hurt = this.recording.hurts?.find(([at, by]) => by === player && at >= tick && at <= tick + 1)
    const victim = hurt ? poseAt(this.recording, round, hurt[2], tick) : null
    const [down, side] = strayAt(this.recording, player, tick) ?? [-Math.min(order, 10) * 0.55 * Math.min(1.3, facts.kick), Math.sin(order * 0.55) * Math.min(1, Math.max(0, order - 5) / 6) * 2.4]
    const { ahead, left, up } = aimOf(pose.yaw + side, pose.pitch + down)
    const struck = victim ? eyesOf(victim).add(new Vector3(0, 0, hurt![4] ? 0 : -15 + chance(tick) * 6)) : null
    if (struck) ahead.copy(struck).sub(eyes).normalize()
    const isShot = facts.spare === 32
    const hits = Array.from({ length: isShot ? PELLETS : 1 }, (_, pellet) => {
      const way = isShot ? ahead.clone().addScaledVector(left, (chance(tick + pellet) - 0.5) * 0.09).addScaledVector(up, (chance(tick * 1.3 + pellet) - 0.5) * 0.09).normalize() : ahead
      const far = rays ? rays.far(eyes.x, eyes.y, eyes.z, way.x, way.y, way.z, FAR) : Infinity
      const isWall = far !== Infinity
      const normal = isWall ? new Vector3(...rays!.normal(way.x, way.y, way.z)) : way.clone().negate()
      return { at: eyes.clone().addScaledVector(way, isWall ? far : FAR), normal, isWall }
    })
    return { tick, player, weapon: pose.weapon, facts, order, eyes, ahead, hits, victim: hurt?.[2] ?? null, struck }
  }
}
