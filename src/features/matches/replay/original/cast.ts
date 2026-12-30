import { Matrix4, Quaternion, Vector3 } from 'three'
import { agentAt, type Pose as Standing, type Recording, type Skin, type Track } from '../decode'
import { factsOf, heldOf } from '../stage/guns'
import { type JointName, type Posture, RADIANS } from '../stage/posture'
import { chance } from '../stage/puffs'
import type { Story } from '../stage/story'
import type { Rays } from '../world/rays'
import type { Witness } from './deeds'
import { type Pose, STRIDE } from './motion'
import { beats, type Bearing, type Kind, Stand } from './third'
import type { Dressed, Wardrobe } from './wardrobe'

const AGENTS = { t: 5036, ct: 5037 } as const
const AIRBORNE = 8
const LONGEST = 96
const FLINCH = 0.7
const STEP_UP = 18
const SOON = 60
const HEAD = 4.5
const JOINTS: Record<JointName, string> = {
  head: 'head_0', neck: 'neck_0', chest: 'spine_2', pelvis: 'pelvis', shoulderR: 'arm_upper_R', elbowR: 'arm_lower_R', wristR: 'hand_R', shoulderL: 'arm_upper_L', elbowL: 'arm_lower_L', wristL: 'hand_L',
  hipR: 'leg_upper_R', kneeR: 'leg_lower_R', ankleR: 'ankle_R', hipL: 'leg_upper_L', kneeL: 'leg_lower_L', ankleL: 'ankle_L',
}

export interface Outside {
  body: Dressed
  gun: Dressed | null
  isWhole: boolean
  limbs: readonly string[]
  names: readonly string[]
  world: Pose
  at: Matrix4
  isSilenced: boolean
  isPlain: boolean
  posture: Posture
}

export const kindOf = (weapon: string): Kind => {
  const { hold } = factsOf(weapon)
  return hold === 'long' || hold === 'short' ? 'rifle' : hold === 'knife' || hold === 'throw' ? 'knife' : 'pistol'
}

interface Wanted {
  agent: number
  standIn: number | undefined
  item: string | null
  skin: Skin | null
  isDown: boolean
}

export function outfitOf(wardrobe: Pick<Wardrobe, 'body' | 'motion' | 'carried' | 'lacks' | 'isMissing'>, { agent, standIn, item, skin, isDown }: Wanted) {
  const fitting = wardrobe.body(agent)
  const own = item ? wardrobe.motion(item, 'body') : null
  const gun = item && !isDown ? wardrobe.carried(item, skin) : null
  const hasMoves = !item || !!own || wardrobe.lacks(item)
  const hasGun = !item || isDown || !!gun || wardrobe.isMissing(item, skin, 'far')
  return {
    body: fitting ?? (standIn === undefined ? null : wardrobe.body(standIn)),
    own,
    gun: hasMoves ? gun : null,
    isFitting: !!fitting,
    isWhole: !!fitting && hasMoves && hasGun,
  }
}

export class Cast {
  private readonly stands = new Map<number, Stand>()
  private readonly standIns: Partial<Record<'t' | 'ct', number>> = {}
  private readonly paces = new WeakMap<Track, Float32Array>()
  private readonly unseen: number[]

  constructor(private readonly story: Story, private readonly witness: Witness) {
    this.unseen = [...new Set(story.recording.loads?.flat())]
  }

  private get recording(): Recording {
    return this.story.recording
  }

  private airOf({ stance }: Track, frame: number, part: number): Pick<Bearing, 'air' | 'landed'> {
    const perSecond = this.recording.ticksPerSecond / this.recording.frameTicks
    if (!stance) return { air: null, landed: null }
    const flies = (at: number) => (stance[at]! & AIRBORNE) > 0
    const isUp = flies(frame)
    let since = 0
    while (since < LONGEST && frame - since > 0 && flies(frame - since - 1) === isUp) since++
    const seconds = (since + part) / perSecond
    if (isUp) return { air: seconds, landed: null }
    return { air: null, landed: frame - since > 0 && since < LONGEST ? seconds : null }
  }

  private hurtOf(player: number, tick: number): Bearing['hurt'] {
    const last = this.story.wounds[player]!.findLast(([at]) => at <= tick)
    const since = last ? (tick - last[0]) / this.recording.ticksPerSecond : Infinity
    return last && since < FLINCH ? { since, turn: Math.floor(chance(last[0]) * 97), isHead: last[4] } : null
  }

  private bearing(round: number, player: number, pose: Standing, tick: number, end: number | null, set: Parameters<typeof beats>[0], rays: Rays | null): Bearing {
    const { recording, story } = this
    const { from, frames, tracks } = recording.rounds[round]!
    const track = tracks[player]!
    const exact = Math.min(Math.max((tick - from) / recording.frameTicks, 0), frames - 1)
    const frame = Math.floor(exact)
    const [cos, sin] = [Math.cos(pose.yaw * RADIANS), Math.sin(pose.yaw * RADIANS)]
    let pace = this.paces.get(track)
    if (!pace && track.motion) {
      pace = beats(set, track.motion.x, track.motion.y, track.motion.duck, recording.ticksPerSecond / recording.frameTicks)
      this.paces.set(track, pace)
    }
    const beat = pace ? pace[frame]! + ((pace[Math.min(frame + 1, frames - 1)] ?? pace[frame]!) - pace[frame]!) * (exact - frame) : 0
    const kill = end === null ? undefined : story.deathOf(round, player, end + 32)
    const defuse = end === null ? story.defusingIn(round, tick) : null
    const seconds = recording.ticksPerSecond
    return {
      ahead: pose.vx * cos + pose.vy * sin,
      left: pose.vy * cos - pose.vx * sin,
      duck: pose.duck,
      beat,
      time: tick / seconds,
      pitch: Math.max(-89, Math.min(89, pose.pitch)),
      ...(end === null ? this.airOf(track, frame, exact - frame) : { air: null, landed: null }),
      dead: end === null ? null : { since: Math.max(0, tick - end) / seconds, turn: Math.floor(chance(end + player) * 97), isHead: !!kill?.headshot },
      defusing: defuse?.player === player ? defuse.since / seconds : null,
      blind: end === null ? story.blindness(player, tick) : 0,
      hurt: end === null ? this.hurtOf(player, tick) : null,
      ground: rays && ((ahead: number, left: number) => {
        const [x, y] = [pose.x + ahead * cos - left * sin, pose.y + ahead * sin + left * cos]
        const far = rays.far(x, y, pose.z + STEP_UP, 0, 0, -1, STEP_UP * 2)
        return far === Infinity ? 0 : STEP_UP - far
      }),
    }
  }

  private stockUp(wardrobe: Wardrobe, player: number, { load }: Standing, tick: number) {
    for (const index of load) {
      const item = wardrobe.itemBy(index)
      if (!item) continue
      const skin = carried(this.recording, player, index, tick)
      const isHere = (wardrobe.motion(item, 'body') || wardrobe.lacks(item)) && (wardrobe.carried(item, skin) || wardrobe.isMissing(item, skin, 'far'))
      if (!isHere) return
    }
    const next = this.recording.agents?.find(([at, by]) => by === player && at > tick)
    if (next && next[0] - tick < SOON * this.recording.ticksPerSecond) wardrobe.body(next[2])
    while (this.unseen.length) {
      const item = wardrobe.itemBy(this.unseen.at(-1)!)
      if (item && !wardrobe.motion(item, 'body') && !wardrobe.lacks(item)) return
      this.unseen.pop()
    }
  }

  show(wardrobe: Wardrobe, round: number, player: number, pose: Standing, tick: number, end: number | null, side: 't' | 'ct', rays: Rays | null): Outside | null {
    const { recording } = this
    const name = heldOf(pose)
    const item = wardrobe.itemOf(name, pose.skin, pose.load)
    const kind = kindOf(pose.weapon)
    const [set, shared] = [wardrobe.motion(kind, 'body'), wardrobe.motion('shared', 'body')]
    const agent = agentAt(recording, player, tick) ?? AGENTS[side]
    const { body, own, gun, isFitting, isWhole } = outfitOf(wardrobe, { agent, standIn: this.standIns[side], item, skin: pose.skin, isDown: end !== null })
    if (isFitting) this.standIns[side] = agent
    if (!set || !body || (end !== null && !shared)) return null
    let stand = this.stands.get(player)
    if (!stand) this.stands.set(player, (stand = new Stand()))
    const bearing = this.bearing(round, player, pose, tick, end, set, rays)
    const deeds = this.witness.deedsOf(round, player, pose, end ?? tick, factsOf(pose.weapon).hold === 'throw')
    const world = stand.pose({ kind, set, shared, own }, bearing, deeds)
    const at = new Matrix4().makeRotationZ(pose.yaw * RADIANS).setPosition(pose.x, pose.y, pose.z)
    if (end === null && !wardrobe.isHurried) this.stockUp(wardrobe, player, pose, tick)
    return { body, gun, isWhole, limbs: stand.body!.bones, names: stand.names, world, at, isSilenced: pose.silenced, isPlain: wardrobe.isSmall, posture: postureOf(stand, at, pose.yaw * RADIANS, deeds.isSilenced) }
  }
}

function carried({ worn = [], skins = [] }: Recording, player: number, index: number, tick: number) {
  return skins[worn.findLast(([at, by, , each]) => by === player && at <= tick && each !== null && skins[each]?.item === index)?.[3] ?? -1] ?? null
}

function postureOf({ world, names, hold }: Stand, at: Matrix4, yaw: number, isSilenced: boolean): Posture {
  const spot = (name: string, lift = 0) => {
    const bone = Math.max(0, names.indexOf(name)) * STRIDE
    return new Vector3(world[bone]!, world[bone + 1]!, world[bone + 2]! + lift).applyMatrix4(at)
  }
  const frame = (name: string) => {
    const bone = Math.max(0, names.indexOf(name)) * STRIDE
    const turn = new Matrix4().compose(new Vector3(world[bone]!, world[bone + 1]!, world[bone + 2]!), new Quaternion(world[bone + 3]!, world[bone + 4]!, world[bone + 5]!, world[bone + 6]!), new Vector3(1, 1, 1))
    return turn.premultiply(at)
  }
  const ahead = new Vector3(Math.cos(yaw), Math.sin(yaw), 0)
  const joints = Object.fromEntries(Object.entries(JOINTS).map(([joint, bone]) => [joint, spot(bone, joint === 'head' ? HEAD : 0)])) as Record<JointName, Vector3>
  const muzzle = [...(isSilenced ? ['muzzle2'] : []), 'muzzle', 'wpnTip'].find((name) => names.includes(name))!
  return {
    at: joints, chestAhead: ahead, pelvisAhead: ahead, headAhead: ahead, headUp: new Vector3(0, 0, 1), feet: [ahead, ahead],
    hands: [frame('hand_R'), frame('hand_L')], gun: frame(names[hold] ?? 'wpn'), muzzle: spot(muzzle),
  }
}
