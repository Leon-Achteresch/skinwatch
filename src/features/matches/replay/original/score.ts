import { Vector3 } from 'three'
import type { MatchReport } from '@/bindings/MatchReport'
import type { Flight, Pose } from '../decode'
import { sideOf } from '../../model'
import { chance } from '../stage/chance'
import { bouncesOf } from '../stage/cues'
import { beepSince, burstOf, FUSE } from '../stage/effects'
import { factsOf } from '../stage/guns'
import { aimOf, eyesOf } from '../stage/posture'
import type { Story, Wound } from '../stage/story'
import type { Layer } from '../world/moods'
import type { Rays } from '../world/rays'
import { Witness } from './deeds'
import type { Clip } from './motion'
import { playsOf, soundsIn } from './script'
import type { Loop, Note, Notes, SoundBook } from './voices'

export interface Things {
  itemOf: (pose: Pose) => string | null
  itemBy: (index: number) => string | null
  layerAt: (at: Vector3, isFloor: boolean) => Layer | null
}

const LEAP = 40
const RUNNING = 135
const HARD = -190
const JUMP = 200
const FALL = 26
const NEARBY = 1_500
const LOW = 0.2
const PASSED = { along: 160, away: 130 } as const
const KNIFE = { reach: 60, after: 2 } as const
const LAST = 10
const DEFUSED = 1.3
const BURNT = 6.4
const IDLE = 'molotov.idleloop'
const RINGS = [[2, 'short'], [3, 'medium'], [Infinity, 'long']] as const
const SURFACES: Partial<Record<Layer, string>> = { dirt: 'dirt', grain: 'dirt', boards: 'wood', metal: 'solidmetal', steel: 'solidmetal', tiles: 'tile' }
const THROWN = { he: 'hegrenade', flash: 'flashbang', smoke: 'smokegrenade', decoy: 'flashbang' } as const
const BURSTS = { he: 'basegrenade.explode', flash: 'flashbang.explode', smoke: 'basesmokeeffect.sound', decoy: null } as const

const feetOf = ({ x, y, z }: Pose) => new Vector3(x, y, z)

function spotOf({ path }: Flight, tick: number): Vector3 {
  const next = path.findIndex(([at]) => at > tick)
  if (next <= 0) return new Vector3(...path.at(next)!.slice(1))
  const [from, to] = [path[next - 1]!, path[next]!]
  return new Vector3(...from.slice(1)).lerp(new Vector3(...to.slice(1)), (tick - from[0]) / (to[0] - from[0]))
}

export class Score {
  private readonly witness: Witness
  private readonly moves = new Map<string, { clips: Map<string, Clip> }>()
  private readonly items = new Set<string>()
  private readonly report: MatchReport
  private round = -1
  private tick = 0
  private poses: readonly (Pose | null)[] = []

  constructor(private readonly story: Story, private readonly book: SoundBook, private readonly things: Things) {
    this.witness = new Witness(story)
    this.report = story.report
  }

  private movesOf(item: string) {
    let known = this.moves.get(item)
    if (!known) {
      const clips = Object.entries(this.book.moves[item] ?? {}).map(([name, { duration, cues, sync = [] }]): [string, Clip] => [
        name, { name, duration, sync, cues: cues.map(([at, sound]) => [at, 'Sound', sound]), frames: 0, isAdditive: false, speed: 0, parts: [] },
      ])
      this.moves.set(item, (known = { clips: new Map(clips) }))
    }
    return known
  }

  private surfaceAt(at: Vector3, isFloor: boolean) {
    return SURFACES[this.things.layerAt(at, isFloor) ?? 'concrete'] ?? 'concrete'
  }

  next(round: number, tick: number, poses: readonly (Pose | null)[], own: number | null, ear: Vector3, rays: Rays | null): Notes {
    const [from, before] = [this.tick, this.poses]
    const isLeap = round !== this.round || tick <= from || tick - from > LEAP
    this.round = round
    this.tick = tick
    this.poses = poses
    const { story, book, items, things, report } = this
    const { recording } = story
    const { ticksPerSecond } = recording
    const notes: Note[] = []
    const loops: Loop[] = tick === from ? [] : this.loopsAt(round, tick)
    for (const pose of poses) {
      for (const item of pose?.alive ? [things.itemOf(pose), ...pose.load.map(things.itemBy)] : []) if (item) items.add(item)
    }
    if (isLeap) return { notes, loops, items }
    const isDue = (at: number) => at > from && at <= tick
    const say = (sound: string, player: number | null, at: Vector3 | null, after?: number) => notes.push({ sound: sound.toLowerCase(), player, at, after })
    const sayAt = (sound: string, player: number | null, { x, y, z }: Vector3) => say(sound, player, new Vector3(x, y, z + (book.sounds[sound.toLowerCase()]?.up ?? 0)))

    for (const { tick: at, player, facts, eyes, ahead, hits } of story.shotsIn(round, rays)) {
      if (at > tick) break
      if (!isDue(at)) continue
      const pose = story.poseOf(round, player, at)
      const gun = pose && book.guns[things.itemOf(pose) ?? '']
      if (!gun) continue
      const { shot, quiet, low } = gun.sounds
      const name = (pose.silenced && quiet) || shot
      if (name) say(name, player, eyes)
      const left = story.poseOf(round, player, at + recording.frameTicks)?.ammo
      if (low && left != null && gun.rounds > 1 && left <= gun.rounds * LOW) say(low, player, eyes)
      for (const { at: spot, normal, isWall } of hits) if (isWall) say(`${this.surfaceAt(spot, normal.z > 0.7)}.bulletimpact`, null, spot)
      const along = ear.clone().sub(eyes).dot(ahead)
      const passed = eyes.clone().addScaledVector(ahead, along)
      if (player !== own && hits[0] && along > PASSED.along && along < hits[0].at.distanceTo(eyes) && passed.distanceTo(ear) < PASSED.away) say(facts.quiet ? 'bulletby.subsonic' : 'bulletby.supersonic.crack', player, passed)
    }

    for (const [player, pose] of poses.entries()) {
      const old = before[player]
      if (!pose?.alive || !old) continue
      const [feet, eyes] = [feetOf(pose), eyesOf(pose)]
      if (player !== own && eyes.distanceTo(ear) > NEARBY) continue
      const side = sideOf(report, round + 1, player)
      const step = (kind: string) => sayAt(`${kind}_${this.surfaceAt(feet, true)}.stepleft`, player, feet)
      if (!pose.airborne && Math.hypot(pose.vx, pose.vy) > RUNNING && Math.floor(pose.steps * 2) !== Math.floor(old.steps * 2)) {
        step(side)
        sayAt(`gear.${side}`, player, feet)
      }
      if (old.airborne && !pose.airborne && old.vz < HARD) step('land')
      if (!old.airborne && pose.airborne && pose.vz > JUMP) sayAt('default.walkjump', player, feet)
      const item = things.itemOf(pose)
      if (pose.zoom !== old.zoom && item) {
        const { zoomIn, zoomOut } = book.guns[item]?.sounds ?? {}
        const sound = pose.zoom ? zoomIn : zoomOut
        if (sound && pose.weapon === old.weapon) say(sound, player, eyes)
      }
      if (pose.defusing && !old.defusing) sayAt('c4.disarmstart', player, feet)
      if (item) {
        const deeds = this.witness.deedsOf(round, player, pose, tick, factsOf(pose.weapon).hold === 'throw')
        for (const play of playsOf(this.movesOf(item), deeds)) for (const sound of soundsIn(play, (tick - from) / ticksPerSecond)) if (sound !== IDLE) say(sound, player, eyes)
        if (player === own && item === 'weapon_molotov' && deeds.pin?.thrown === null) loops.push({ key: `idle/${player}`, sound: IDLE, player, at: eyes })
      }
      for (const at of story.swings[player]!) if (isDue(at) && rays && !recording.hurts?.some(([when, by]) => by === player && when >= at && when <= at + KNIFE.after)) {
        const { ahead } = aimOf(pose.yaw, pose.pitch)
        if (rays.far(eyes.x, eyes.y, eyes.z, ahead.x, ahead.y, ahead.z, KNIFE.reach) !== Infinity) say('weapon_knife.hitwall', player, eyes)
      }
    }

    for (const wound of recording.hurts ?? []) if (isDue(wound[0])) this.hurt(round, wound, poses, before, own, sayAt)
    for (const { round: number, tick: at, victim, headshot } of report.kills) {
      const pose = number === round + 1 ? poses[victim] : null
      if (!pose) continue
      if (isDue(at) && !headshot) sayAt('player.death', victim, feetOf(pose))
      if (isDue(at + FALL)) sayAt('body_fall_1', victim, feetOf(pose))
    }
    for (const [at, ticks, victim] of recording.blinds) {
      if (victim === own && isDue(at)) say(`flashbang.ring.${RINGS.find(([seconds]) => ticks / ticksPerSecond < seconds)![1]}`, victim, null)
    }

    for (const [index, flight] of recording.grenades.entries()) {
      const { kind, path, until } = flight
      const burst = burstOf(flight)
      if (!path.length || tick < path[0]![0] || from > (until ?? burst)) continue
      const spot = new Vector3(...path.at(-1)!.slice(1))
      const thing = -1 - index
      const isBottle = kind === 'fire' && (flight.by === null || sideOf(report, round + 1, flight.by) === 't')
      const name = kind === 'fire' ? (isBottle ? 'molotov' : 'incgrenade') : THROWN[kind]
      for (const [at, x, y, z] of bouncesOf(flight)) if (at < burst && isDue(at)) say(`${name}.bounce`, thing, new Vector3(x, y, z))
      if (isDue(burst)) {
        const sound = kind === 'fire' ? `${name}.${until === null ? 'startfailed' : 'start'}` : BURSTS[kind]
        if (sound) say(sound, thing, spot)
        if (kind === 'fire' && until !== null) say('inferno.fire.ignite', thing, spot)
      }
      if (kind === 'fire' && until !== null && isDue(until)) say(until - burst < BURNT * ticksPerSecond ? 'molotov.extinguish' : 'inferno.fadeout', thing, spot)
      const beat = Math.floor(tick / 23)
      const { shot } = book.guns.weapon_glock?.sounds ?? {}
      if (shot && kind === 'decoy' && until !== null && tick > burst && tick < until && beat !== Math.floor(from / 23) && chance(beat) > 0.55) say(shot, thing, spot)
    }

    this.bomb(round, tick, isDue, from, say, sayAt)
    return { notes, loops, items }
  }

  private loopsAt(round: number, tick: number): Loop[] {
    const { recording, report } = this.story
    return recording.grenades.flatMap((flight, index): Loop[] => {
      if (flight.kind !== 'fire' || !flight.path.length || tick < flight.path[0]![0]) return []
      const burst = burstOf(flight)
      const isBottle = flight.by === null || sideOf(report, round + 1, flight.by) === 't'
      if (tick < burst) return [{ key: `throw/${index}`, sound: `${isBottle ? 'molotov' : 'incgrenade'}.throw.loop`, player: -1 - index, at: spotOf(flight, tick) }]
      return flight.until !== null && tick < flight.until ? [{ key: `fire/${index}`, sound: 'inferno.loop', player: -1 - index, at: spotOf(flight, burst) }] : []
    })
  }

  private hurt(round: number, wound: Wound, poses: readonly (Pose | null)[], before: readonly (Pose | null)[], own: number | null, sayAt: (sound: string, player: number | null, at: Vector3) => void) {
    const [at, by, victim, , isHead] = wound
    const { story, report } = this
    const pose = poses[victim]
    if (!pose) return
    const { armor, helmet, airborne } = before[victim] ?? pose
    const feet = feetOf(pose)
    const blast = story.blastOf(round, wound)
    if (blast?.kind === 'fire') return sayAt(armor > 0 ? 'player.burndamagekevlar' : 'player.burndamage', victim, feet)
    if (by === null && !blast) {
      if (airborne) sayAt('player.damagefall', victim, feet)
      return
    }
    const isDead = report.kills.some((kill) => kill.round === round + 1 && kill.victim === victim && Math.abs(kill.tick - at) <= 1)
    const ear = victim === own ? 'victim' : by !== null && by === own && !blast ? 'attackerfeedback' : 'onlooker'
    const isKnife = !isDead && ear === 'attackerfeedback' && factsOf(poses[by!]?.weapon ?? '').hold === 'knife'
    const spot = `${isHead ? 'headshot' : 'body'}${(isHead ? helmet : armor > 0) ? 'armor' : ''}`
    sayAt(`player.${isDead ? 'death' : 'damage'}${spot}.${isKnife && !isHead ? 'knife.' : ''}${ear}`, victim, feet)
  }

  private bomb(round: number, tick: number, isDue: (at: number) => boolean, from: number, say: (sound: string, player: number | null, at: Vector3 | null, after?: number) => void, sayAt: (sound: string, player: number | null, at: Vector3) => void) {
    const { story, report } = this
    const { ticksPerSecond } = story.recording
    const shown = report.rounds[round]
    if (!shown) return
    const { planted, end, reason, winner, site } = shown
    if (isDue(end)) say(winner === 't' ? 'event.terwin' : 'event.ctwin', null, null, reason === 'defused' ? DEFUSED : 0)
    const bomb = planted !== null && tick >= planted ? story.bombIn(round, tick) : null
    if (planted === null || bomb?.kind !== 'planted') return
    const { at } = bomb
    const over = planted + FUSE
    const warned = over - ticksPerSecond
    if (isDue(planted)) {
      sayAt('c4.plant', null, at)
      say('event.bombplanted', null, null)
    } else if (tick < Math.min(end, warned) && beepSince(tick - planted) < tick - from) {
      sayAt(`c4.plantsound${site === 'B' ? 'b' : ''}${tick > over - LAST * ticksPerSecond ? '_10sec' : ''}`, null, at)
    }
    if (reason === 'exploded') {
      if (isDue(warned)) sayAt('c4.explodewarning', null, at)
      if (isDue(over)) sayAt('c4.explodetriggertrip', null, at)
      if (isDue(end)) for (const sound of ['c4.explode', 'c4.shockwave.boom']) sayAt(sound, null, at)
    }
    if (reason === 'defused' && isDue(end)) {
      sayAt('c4.disarmfinish', null, at)
      say('event.bombdefused', null, null)
    }
  }
}
