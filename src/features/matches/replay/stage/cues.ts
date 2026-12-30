import { Vector3 } from 'three'
import type { Rays } from '../world/rays'
import type { Flight, GrenadeKind, Pose } from '../decode'
import { chance } from './chance'
import { beepSince, burstOf } from './effects'
import { factsOf } from './guns'
import { eyesOf } from './posture'
import { lastBefore, type Story } from './story'

export type SoundName =
  | 'shot' | 'whiz' | 'impact' | 'magOut' | 'magIn' | 'rack' | 'shell' | 'draw' | 'zoom' | 'swing' | 'stab' | 'step' | 'land' | 'throw' | 'bounce'
  | 'smoke' | 'flash' | 'he' | 'glass' | 'burn' | 'blast' | 'hit' | 'helmet' | 'body' | 'beep' | 'key' | 'armed' | 'ratchet' | 'disarmed'

export interface Cue {
  sound: SoundName
  weapon?: string
  player: number | null
  at: Vector3
  loud: number
  near: number
  rate: number
}

const LEAP = 40
const RUNNING = 135
const HARD = -190
const BOUNCE = 130
const FALL = 26
const BURN = 56
const TURN = 22
const KEYS = [34, 56, 78, 100, 122, 144, 166] as const
const RELOAD = [['magOut', 0.2], ['magIn', 0.52], ['rack', 0.72]] as const
const BURSTS: Partial<Record<GrenadeKind, SoundName>> = { smoke: 'smoke', flash: 'flash', he: 'he', fire: 'glass' }
const WHIZ = 130

const bounces = new WeakMap<Flight, readonly (readonly [number, number, number, number])[]>()

export function bouncesOf(flight: Flight) {
  let found = bounces.get(flight)
  if (!found) {
    const { path } = flight
    const pace = (index: number, axis: 1 | 2 | 3) => ((path[index + 1]![axis] - path[index]![axis]) / Math.max(1, path[index + 1]![0] - path[index]![0])) * 64
    found = path.filter((_, index) => {
      if (index === 0 || index >= path.length - 1) return false
      const [dx, dy, dz] = ([1, 2, 3] as const).map((axis) => pace(index, axis) - pace(index - 1, axis)) as [number, number, number]
      return Math.hypot(dx, dy) > BOUNCE || dz > BOUNCE
    })
    bounces.set(flight, found)
  }
  return found
}

export class Cues {
  private round = -1
  private tick = 0
  private poses: readonly (Pose | null)[] = []

  constructor(private readonly story: Story) {}

  next(round: number, tick: number, poses: readonly (Pose | null)[], ear: Vector3, rays: Rays | null): Cue[] {
    const [from, before] = [this.tick, this.poses]
    const isLeap = round !== this.round || tick <= from || tick - from > LEAP
    this.round = round
    this.tick = tick
    this.poses = poses
    if (isLeap) return []
    const { story } = this
    const { recording, report } = story
    const cues: Cue[] = []
    const say = (sound: SoundName, player: number | null, at: Vector3, loud: number, near: number, rate = 1, weapon?: string) => cues.push({ sound, player, at, loud, near, rate, weapon })
    const isDue = (at: number) => at > from && at <= tick
    const spread = (seed: number) => 0.95 + chance(seed) * 0.1

    for (const { tick: at, player, weapon, facts, eyes, ahead, hits } of story.shotsIn(round, rays)) {
      if (at > tick) break
      if (facts.bolt && isDue(at + Math.min(30, facts.gap * 0.45))) say('rack', player, eyes, 0.5, 90, 0.92)
      if (!isDue(at)) continue
      say('shot', player, eyes, facts.quiet ? 0.42 : Math.min(1.25, 0.68 + facts.kick * 0.24), facts.quiet ? 150 : 460 + facts.kick * 60, spread(at), weapon)
      const [first] = hits
      if (!first) continue
      if (first.isWall && first.at.distanceTo(ear) < 900) say('impact', null, first.at, 0.32, 110, spread(at + 1))
      const along = ear.clone().sub(eyes).dot(ahead)
      const far = first.at.distanceTo(eyes)
      const passed = eyes.clone().addScaledVector(ahead, along)
      if (along > 160 && along < far && passed.distanceTo(ear) < WHIZ) say('whiz', player, passed, 0.5, 90, spread(at + 2))
    }

    for (const [player, pose] of poses.entries()) {
      const old = before[player]
      if (!pose || !old || !pose.alive) continue
      const eyes = eyesOf(pose)
      const feet = new Vector3(pose.x, pose.y, pose.z + 4)
      const facts = factsOf(pose.weapon)
      const pace = Math.hypot(pose.vx, pose.vy)
      if (!pose.airborne && pace > RUNNING && Math.floor(pose.steps * 2) !== Math.floor(old.steps * 2)) say('step', player, feet, 0.34 + pace / 1_100, 170, spread(pose.steps * 2))
      if (old.airborne && !pose.airborne && old.vz < HARD) say('land', player, feet, 0.6, 200, spread(tick))
      if (pose.drawn < old.drawn && old.alive) say('draw', player, eyes, 0.34, 70, facts.hold === 'knife' ? 1.35 : 1)
      if (pose.zoom !== old.zoom) say('zoom', player, eyes, 0.24, 30, pose.zoom > 1 ? 1.15 : 1)
      const reloads = story.reloads[player]!
      const start = reloads[lastBefore(reloads, tick)]
      const long = facts.reload * 64
      if (start !== undefined && tick - start < long + TURN && pose.drawn > tick - start && story.since(story.shots[player]!, tick) > tick - start) {
        if (facts.shells) {
          if (isDue(start + long * 0.5)) say('shell', player, eyes, 0.5, 90, spread(start))
        } else for (const [sound, part] of RELOAD) if (isDue(start + long * part)) say(sound, player, eyes, 0.55, 100, facts.hold === 'long' ? 0.92 : 1.08)
      }
      if (pose.defusing && Math.floor(tick / TURN) !== Math.floor(from / TURN)) say('ratchet', player, feet, 0.55, 190, pose.kit ? 1.2 : 1)
      for (const at of story.plants[player]!) for (const [index, after] of KEYS.entries()) if (isDue(at + after) && facts.hold === 'bomb') say('key', player, feet, 0.4, 170, [1, 1.12, 0.94, 1.26, 1.06, 0.89, 1.33][index])
      for (const at of story.swings[player]!) if (isDue(at)) say('swing', player, eyes, 0.42, 110, spread(at))
      for (const { path } of story.throws[player]!) if (isDue(path[0]![0])) say('throw', player, eyes, 0.42, 110, spread(path[0]![0]))
    }

    for (const flight of recording.grenades) {
      const burst = burstOf(flight)
      const until = flight.until ?? burst
      if (tick < (flight.path[0]?.[0] ?? Infinity) || from > Math.max(until, burst + BURN)) continue
      const [, x, y, z] = flight.path.at(-1)!
      const spot = new Vector3(x, y, z + 6)
      for (const [at, bx, by, bz] of bouncesOf(flight)) if (at < burst && isDue(at)) say('bounce', null, new Vector3(bx, by, bz), 0.5, 170, spread(at))
      const sound = flight.kind === 'fire' && flight.until === null ? null : BURSTS[flight.kind]
      if (sound && isDue(burst)) say(sound, null, spot, sound === 'he' ? 1.3 : 1, sound === 'he' ? 800 : 420, spread(burst))
      if (flight.kind === 'fire' && tick > burst && tick < until - 20 && Math.floor((tick - burst) / BURN) !== Math.floor((from - burst) / BURN)) say('burn', null, spot, 0.6, 210, spread(tick))
      if (flight.kind === 'decoy' && tick > burst && tick < until && Math.floor(tick / 23) !== Math.floor(from / 23) && chance(Math.floor(tick / 23)) > 0.55) say('shot', null, spot, 0.7, 420, spread(tick), 'Glock-18')
    }

    for (const [at, by, victim, damage, isHead] of recording.hurts ?? []) {
      if (!isDue(at)) continue
      const pose = poses[victim]
      if (!pose) continue
      const isKnife = by !== null && factsOf(poses[by]?.weapon ?? '').hold === 'knife'
      say(isKnife ? 'stab' : isHead && before[victim]?.helmet ? 'helmet' : 'hit', victim, eyesOf(pose), Math.min(1, 0.45 + damage / 160), 260, isHead ? 1.1 : spread(at))
    }
    for (const kill of report.kills) {
      const pose = kill.round === round + 1 && isDue(kill.tick + FALL) ? poses[kill.victim] : null
      if (pose) say('body', kill.victim, new Vector3(pose.x, pose.y, pose.z + 6), 0.55, 210, spread(kill.tick))
    }

    const shown = report.rounds[round]
    const bomb = shown && shown.planted !== null && tick >= shown.planted ? story.bombIn(round, tick) : null
    if (shown && bomb?.kind === 'planted') {
      const since = tick - shown.planted!
      if (isDue(shown.planted!)) say('armed', null, bomb.at, 0.8, 500)
      else if (tick < shown.end && beepSince(since) < tick - from) say('beep', null, bomb.at, 0.8, 420, 1 + Math.min(0.14, since / 18_000))
      if (isDue(shown.end) && shown.reason === 'exploded') say('blast', null, bomb.at, 2, 2_600)
      if (isDue(shown.end) && shown.reason === 'defused') say('disarmed', null, bomb.at, 0.8, 500)
    }
    return cues
  }
}
