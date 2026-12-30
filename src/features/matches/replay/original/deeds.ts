import type { Pose, Recording, Track } from '../decode'
import { lastBefore, type Story } from '../stage/story'
import type { Deeds, Stab } from './script'

const PIN = 64
const RELEASE = 6
const HEAVY = 55
const LIGHT_BACK = 90
const HEAVY_BACK = 150
const REST = 96

const stabOf = (damage: number): Stab => {
  if (!damage) return 'light_miss'
  if (damage >= HEAVY_BACK) return 'heavy_backstab'
  if (damage === LIGHT_BACK || damage === 76) return 'light_backstab'
  return damage >= HEAVY ? 'heavy_hit' : 'light_hit'
}

export class Witness {
  private readonly shells = new Map<string, number>()

  constructor(private readonly story: Story) {}

  private get recording(): Recording {
    return this.story.recording
  }

  private trackOf(round: number, player: number): Track | undefined {
    return this.recording.rounds[round]?.tracks[player]
  }

  private frameAt(round: number, tick: number) {
    const { from, frames } = this.recording.rounds[round]!
    return Math.max(0, Math.min(frames - 1, Math.floor((tick - from) / this.recording.frameTicks)))
  }

  private shellsOf(round: number, player: number, start: number): number {
    const key = `${player}/${start}`
    const known = this.shells.get(key)
    if (known !== undefined) return known
    const { ammo, weapon } = this.trackOf(round, player)!
    const { frameTicks } = this.recording
    const first = this.frameAt(round, start)
    let [count, quiet] = [0, 0]
    for (let frame = first + 1; ammo && frame < ammo.length && weapon[frame] === weapon[first] && quiet * frameTicks < REST; frame++) {
      const step = ammo[frame]! - ammo[frame - 1]!
      if (step < 0) break
      quiet = step ? 0 : quiet + 1
      count += step ? 1 : 0
    }
    this.shells.set(key, count)
    return count
  }

  private pinOf(round: number, player: number, tick: number, drawn: number): Deeds['pin'] {
    const { flags, stance } = this.trackOf(round, player)!
    const { frameTicks } = this.recording
    const now = this.frameAt(round, tick)
    const first = Math.max(0, now - Math.floor(drawn / frameTicks))
    let end = now
    while (end >= first && !(flags[end]! & PIN)) end--
    if (end < first) return null
    let start = end
    while (start > first && flags[start - 1]! & PIN) start--
    const { from } = this.recording.rounds[round]!
    const power = stance ? (stance[end]! & 3) / 2 : 1
    if (end < now) return { since: tick - from - start * frameTicks, power, thrown: tick - from - (end + 1) * frameTicks }
    return { since: tick - from - start * frameTicks, power, thrown: null }
  }

  private tossOf(player: number, tick: number, drawn: number): Deeds['pin'] {
    for (const { path } of this.story.throws[player]!) {
      const thrown = tick - path[0]![0] + RELEASE
      if (thrown >= 0 && thrown <= drawn) return { since: thrown, power: 1, thrown }
    }
    return null
  }

  deedsOf(round: number, player: number, pose: Pose, tick: number, isThrown: boolean): Deeds {
    const { story, recording: { ticksPerSecond, hurts } } = this
    const { drawn, ammo, reserve, silenced } = pose
    const [shots, swings, reloads] = [story.shots[player]!, story.swings[player]!, story.reloads[player]!]
    const seconds = (ticks: number) => ticks / ticksPerSecond
    const shot = shots[lastBefore(shots, tick)]
    const load = reloads[lastBefore(reloads, tick)]
    const swing = lastBefore(swings, tick)
    const stab = swings[swing]
    const plant = story.since(story.plants[player]!, tick)
    const after = this.trackOf(round, player)?.ammo
    const pin = isThrown ? (this.pinOf(round, player, tick, drawn) ?? this.tossOf(player, tick, drawn)) : null
    const damage = stab === undefined ? 0 : Math.max(0, ...(hurts ?? []).filter(([at, by]) => by === player && at >= stab && at <= stab + 2).map(([, , , each]) => each))
    return {
      time: seconds(tick),
      drawn: seconds(drawn),
      ammo, reserve,
      shot: shot === undefined ? null : { since: seconds(tick - shot), left: after?.[this.frameAt(round, shot) + 1] ?? null },
      load: load === undefined || tick - load > drawn ? null : { since: seconds(tick - load), shells: this.shellsOf(round, player, load), wasEmpty: after?.[this.frameAt(round, load)] === 0 },
      stab: stab === undefined ? null : { since: seconds(tick - stab), kind: stabOf(damage), turn: swing },
      pin: pin && { since: seconds(pin.since), power: pin.power, thrown: pin.thrown === null ? null : seconds(pin.thrown) },
      plant: plant <= drawn && pose.weapon === 'Bombe' ? seconds(plant) : null,
      isSilenced: silenced,
    }
  }
}
