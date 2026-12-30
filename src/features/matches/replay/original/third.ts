import { add, attach, blend, type Clip, type Motion, newPose, type Pose, type Rig, sample, STRIDE, toWorld } from './motion'
import { type Deeds, loading } from './script'

const DIRS = ['n', 'nw', 'w', 'sw', 's', 'se', 'e', 'ne'] as const
const SIDES = ['n', 'w', 's', 'e'] as const
const WALK = 136
const RUN = 225
const SNEAK = 96
const RADIANS = Math.PI / 180
const UPPER = ['spine_0', 'wpnPivot']
const BLINDED: Record<string, number> = { spine_0: 0.1, spine_1: 0.25, spine_2: 0.7, spine_3: 0.9, neck_0: 1, head_0: 1, clavicle_L: 1, arm_upper_L: 1, clavicle_R: 0.2 }
const LEAN: readonly (readonly [string, number])[] = [['spine_1', 0.14], ['spine_2', 0.18], ['spine_3', 0.2], ['neck_0', 0.2], ['head_0', 0.28]]
const CARRIED = 0.52
const ARMS = [['arm_upper_R', 'arm_lower_R', 'hand_R', 'wpnHand_R'], ['arm_upper_L', 'arm_lower_L', 'hand_L', 'wpnHand_L']] as const
const LEGS = [['leg_upper_R', 'leg_lower_R', 'ankle_R'], ['leg_upper_L', 'leg_lower_L', 'ankle_L']] as const
const HEADSHOTS = ['death_chest_b', 'death_gut_b', 'death_rknee_b'] as const
const DEATHS = ['death_chest_a', 'death_chest_b', 'death_gut_a', 'death_gut_b', 'death_rknee_a', 'death_rknee_b', 'death_rshoulder'] as const
const FLINCHES = ['flinch_chest', 'flinch_stomach', 'flinch_chest_left', 'flinch_chest_right', 'flinch_arm_left', 'flinch_arm_right', 'flinch_leg_left', 'flinch_leg_right'] as const
const UNDERHAND = 0.34
const STEP_UP = 18

type Four = [number, number, number, number]
type Three = [number, number, number]

export type Kind = 'rifle' | 'pistol' | 'knife'

export interface Moves {
  kind: Kind
  set: Motion
  shared: Motion | null
  own: Motion | null
}

export interface Bearing {
  ahead: number
  left: number
  duck: number
  beat: number
  time: number
  pitch: number
  air: number | null
  landed: number | null
  dead: { since: number; turn: number; isHead: boolean } | null
  defusing: number | null
  blind: number
  hurt: { since: number; turn: number; isHead: boolean } | null
  ground: ((ahead: number, left: number) => number) | null
}

interface Frame {
  at: Record<string, number>
  upper: Float32Array
  torso: Float32Array
  flesh: Float32Array
  blind: Float32Array
  below: Map<number, number[]>
}

interface Act {
  from: Motion
  stand: Clip
  low: Clip
  time: number
  weight: number
  isWhole: boolean
  isLoose: boolean
  isBlind: boolean
}

const frames = new WeakMap<Rig, Frame>()

function frameOf(rig: Rig): Frame {
  let frame = frames.get(rig)
  if (!frame) {
    const at = Object.fromEntries(rig.bones.map((name, bone) => [name, bone]))
    const marked = (roots: readonly string[]) => {
      const mask = new Float32Array(rig.bones.length)
      rig.bones.forEach((name, bone) => (mask[bone] = roots.includes(name) ? 1 : (mask[rig.parents[bone]!] ?? 0)))
      return mask
    }
    const [upper, torso, held] = [marked(UPPER), marked(['spine_0']), marked(['wpnPivot'])]
    const blind = new Float32Array(rig.bones.length)
    rig.bones.forEach((name, bone) => (blind[bone] = BLINDED[name] ?? blind[rig.parents[bone]!] ?? 0))
    frame = { at, upper, torso, flesh: held.map((share) => 1 - share), blind, below: new Map() }
    frames.set(rig, frame)
  }
  return frame
}

function belowOf(rig: Rig, bone: number): number[] {
  const { below } = frameOf(rig)
  let list = below.get(bone)
  if (!list) {
    const inside = new Set([bone])
    rig.parents.forEach((parent, each) => inside.has(parent) && inside.add(each))
    list = [...inside]
    below.set(bone, list)
  }
  return list
}

const smooth = (from: number, to: number, value: number) => {
  const part = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return part * part * (3 - 2 * part)
}
const mix = (from: number, to: number, part: number) => from + (to - from) * part
const clamp = (value: number) => Math.min(1, Math.max(0, value))

const times = ([x, y, z, w]: Four, [i, j, k, l]: Four): Four => [w * i + x * l + y * k - z * j, w * j - x * k + y * l + z * i, w * k + x * j - y * i + z * l, w * l - x * i - y * j - z * k]
const back = ([x, y, z, w]: Four): Four => [-x, -y, -z, w]
const turned = ([x, y, z, w]: Four, [px, py, pz]: Three): Three => {
  const [tx, ty, tz] = [2 * (y * pz - z * py), 2 * (z * px - x * pz), 2 * (x * py - y * px)]
  return [px + w * tx + y * tz - z * ty, py + w * ty + z * tx - x * tz, pz + w * tz + x * ty - y * tx]
}
const about = ([x, y, z]: Three, angle: number): Four => {
  const size = Math.sin(angle / 2) / (Math.hypot(x, y, z) || 1)
  return [x * size, y * size, z * size, Math.cos(angle / 2)]
}
const cross = ([a, b, c]: Three, [x, y, z]: Three): Three => [b * z - c * y, c * x - a * z, a * y - b * x]
const dot = ([a, b, c]: Three, [x, y, z]: Three) => a * x + b * y + c * z
const minus = ([a, b, c]: Three, [x, y, z]: Three): Three => [a - x, b - y, c - z]
const long = ([x, y, z]: Three) => Math.hypot(x, y, z)

function between(from: Three, to: Three): Four {
  const axis = cross(from, to)
  const angle = Math.atan2(long(axis), dot(from, to))
  return long(axis) < 1e-6 ? [0, 0, 0, 1] : about(axis, angle)
}

function nearer(from: Four, to: Four, part: number): Four {
  const way = from[0] * to[0] + from[1] * to[1] + from[2] * to[2] + from[3] * to[3] < 0 ? -part : part
  const [x, y, z, w] = [0, 1, 2, 3].map((axis) => from[axis]! * (1 - part) + to[axis]! * way) as Four
  const size = 1 / (Math.hypot(x, y, z, w) || 1)
  return [x * size, y * size, z * size, w * size]
}

const placeOf = (pose: Pose, bone: number): Three => [pose[bone * STRIDE]!, pose[bone * STRIDE + 1]!, pose[bone * STRIDE + 2]!]
const turnOf = (pose: Pose, bone: number): Four => [pose[bone * STRIDE + 3]!, pose[bone * STRIDE + 4]!, pose[bone * STRIDE + 5]!, pose[bone * STRIDE + 6]!]

export function swing(world: Pose, bones: readonly number[], [px, py, pz]: Three, by: Four) {
  for (const bone of bones) {
    const at = bone * STRIDE
    const [x, y, z] = turned(by, [world[at]! - px, world[at + 1]! - py, world[at + 2]! - pz])
    world[at] = px + x
    world[at + 1] = py + y
    world[at + 2] = pz + z
    world.set(times(by, turnOf(world, bone)), at + 3)
  }
}

export function reach(world: Pose, rig: Rig, [upper, lower, end]: readonly [number, number, number], target: Three, turn: Four | null, weight: number) {
  if (weight <= 0) return
  const [root, joint, tip] = [placeOf(world, upper), placeOf(world, lower), placeOf(world, end)]
  const goal = tip.map((value, axis) => mix(value, target[axis]!, weight)) as Three
  const [one, two] = [long(minus(joint, root)), long(minus(tip, joint))]
  const far = Math.min(Math.max(long(minus(goal, root)), Math.abs(one - two) + 0.01), one + two - 0.01)
  swing(world, belowOf(rig, upper), root, between(minus(tip, root), minus(goal, root)))
  const [bent, straight] = [minus(placeOf(world, lower), root), minus(placeOf(world, end), root)]
  let axis = cross(straight, bent)
  if (long(axis) < 1e-4) axis = cross(straight, [0, 0, 1])
  const wanted = Math.acos(Math.min(1, Math.max(-1, (one * one + far * far - two * two) / (2 * one * far))))
  const now = Math.atan2(long(cross(straight, bent)), dot(straight, bent))
  swing(world, belowOf(rig, upper), root, about(axis, wanted - now))
  const elbow = placeOf(world, lower)
  swing(world, belowOf(rig, lower), elbow, between(minus(placeOf(world, end), elbow), minus(goal, elbow)))
  if (turn) swing(world, belowOf(rig, end), placeOf(world, end), times(nearer(turnOf(world, end), turn, weight), back(turnOf(world, end))))
}

export function heading(ahead: number, left: number, count: number): [number, number, number] {
  const exact = ((Math.atan2(left, ahead) / (2 * Math.PI)) * count + count) % count
  const first = Math.floor(exact) % count
  return [first, (first + 1) % count, exact - Math.floor(exact)]
}

const lasts = (clips: Motion['clips'], name: string) => clips.get(name)?.duration ?? 0.7333

export function beats(set: Motion, x: ArrayLike<number>, y: ArrayLike<number>, duck: ArrayLike<number>, perSecond: number): Float32Array {
  const [idle, walk, run, sneak] = [lasts(set.clips, 'idle'), lasts(set.clips, 'walk_n'), lasts(set.clips, 'run_n'), lasts(set.clips, 'crouch_n')]
  const out = new Float32Array(x.length)
  for (let frame = 1; frame < out.length; frame++) {
    const speed = Math.min(400, Math.hypot(x[frame]! - x[frame - 1]!, y[frame]! - y[frame - 1]!) * perSecond)
    const up = speed < WALK ? mix(idle, walk, speed / WALK) : mix(walk, run, clamp((speed - WALK) / (RUN - WALK)))
    out[frame] = out[frame - 1]! + 1 / perSecond / mix(up, mix(idle, sneak, clamp(speed / SNEAK)), duck[frame]!)
  }
  return out
}

export class Stand {
  world: Pose = new Float32Array(0)
  names: string[] = []
  hold = -1
  body: Rig | null = null
  private gun: Rig | null = null
  private local: Pose = new Float32Array(0)
  private one: Pose = new Float32Array(0)
  private two: Pose = new Float32Array(0)
  private three: Pose = new Float32Array(0)
  private held: Pose = new Float32Array(0)
  private part: Pose = new Float32Array(0)
  private spare: Pose = new Float32Array(0)
  private rest: Pose = new Float32Array(0)
  private readonly lone = new Float32Array(STRIDE * 2)

  private fit(body: Rig, gun: Rig | null) {
    if (this.body === body && this.gun === gun) return
    this.body = body
    this.gun = gun
    for (const name of ['local', 'one', 'two', 'three'] as const) this[name] = newPose(body)
    for (const name of ['held', 'part', 'spare', 'rest'] as const) this[name] = gun ? newPose(gun) : new Float32Array(0)
    this.names = [...body.bones, ...(gun?.bones ?? [])]
    this.world = new Float32Array(this.names.length * STRIDE)
    this.hold = body.bones.indexOf('wpn')
  }

  private spot(rig: Rig, local: Pose, bone: number): Three {
    const chain: number[] = []
    for (let each = bone; each >= 0; each = rig.parents[each]!) chain.unshift(each)
    const { lone } = this
    chain.forEach((each, index) => {
      if (index) attach(lone, index % 2 ? STRIDE : 0, lone, index % 2 ? 0 : STRIDE, local, each * STRIDE)
      else lone.set(local.subarray(each * STRIDE, (each + 1) * STRIDE))
    })
    return placeOf(lone, (chain.length - 1) % 2)
  }

  private facing(rig: Rig, local: Pose, bone: number): Four {
    this.spot(rig, local, bone)
    let depth = 0
    for (let each = bone; each >= 0; each = rig.parents[each]!) depth++
    return turnOf(this.lone, (depth - 1) % 2)
  }

  private grips(rig: Rig, local: Pose): [number, number] {
    const { at } = frameOf(rig)
    return ARMS.map(([, , hand, wanted]) => 1 - smooth(1.2, 4.5, long(minus(this.spot(rig, local, at[hand]!), this.spot(rig, local, at[wanted]!))))) as [number, number]
  }

  private pair(motion: Motion, stand: Clip, low: Clip, time: number, duck: number, out: Pose, which = 0): Pose {
    const share = (clip: Clip) => Math.min(time, clip.duration)
    if (duck >= 1 || low === stand) return sample(motion, duck >= 1 ? low : stand, share(duck >= 1 ? low : stand), out, which)
    sample(motion, stand, share(stand), out, which)
    if (duck <= 0 || !low.parts[which] || low.parts[which].rig !== stand.parts[which]?.rig) return out
    return blend(out, sample(motion, low, share(low), which ? this.spare : this.three, which), duck, out)
  }

  private walk(motion: Motion, { ahead, left, duck, beat, time }: Bearing, out: Pose) {
    const { clips } = motion
    const speed = Math.hypot(ahead, left)
    const [first, second, share] = heading(ahead, left, DIRS.length)
    const cycle = beat - Math.floor(beat)
    const still = (name: string, into: Pose) => {
      const clip = clips.get(name) ?? clips.get('idle')!
      return sample(motion, clip, clip.duration ? time % clip.duration : 0, into)
    }
    const going = (kind: string, into: Pose) => {
      const [one, two] = [clips.get(`${kind}_${DIRS[first]}`), clips.get(`${kind}_${DIRS[second]}`)]
      if (!one || !two) return still('idle', into)
      sample(motion, one, cycle * one.duration, into)
      return share > 0.001 ? blend(into, sample(motion, two, cycle * two.duration, this.three), share, into) : into
    }
    if (duck < 1) {
      if (speed < 1) still('idle', out)
      else if (speed < WALK) blend(still('idle', out), going('walk', this.two), speed / WALK, out)
      else if (speed >= RUN) going('run', out)
      else blend(going('walk', out), going('run', this.two), (speed - WALK) / (RUN - WALK), out)
    }
    if (duck <= 0) return
    const low = duck < 1 ? this.one : out
    if (speed < 1) still('idle_crouch', low)
    else if (speed >= SNEAK) going('crouch', low)
    else blend(still('idle_crouch', low), going('crouch', this.two), speed / SNEAK, low)
    if (duck < 1) blend(out, low, duck, out)
  }

  private fly(motion: Motion, { ahead, left, duck, air, landed, time }: Bearing, out: Pose) {
    const { clips } = motion
    const since = air ?? 0
    const weight = air === null ? 1 - smooth(0, 0.16, landed ?? 1) : smooth(0, 0.1, since)
    if (weight <= 0) return
    const speed = Math.hypot(ahead, left)
    const [first, second, share] = heading(ahead, left, SIDES.length)
    const jump = clips.get('jump_stand')
    const kind = air !== null && jump && since < jump.duration ? 'jump' : 'inair'
    const posed = (low: string, into: Pose) => {
      const at = (name: string, to: Pose) => {
        const clip = clips.get(`${kind}${low}_${name}`) ?? clips.get(`inair${low}_${name}`)
        if (!clip) return null
        return sample(motion, clip, kind === 'jump' ? Math.min(since, clip.duration) : time % (clip.duration || 1), to)
      }
      if (!at('stand', into)) return null
      const far = clamp(speed / (low ? SNEAK : RUN))
      if (far < 0.01 || !at(SIDES[first]!, this.three)) return into
      blend(into, this.three, far * (1 - share), into)
      return at(SIDES[second]!, this.three) ? blend(into, this.three, far * share, into) : into
    }
    if (!posed('', this.one)) return
    if (duck > 0 && posed('_crouch', this.two)) blend(this.one, this.two, duck, this.one)
    blend(out, this.one, weight, out)
  }

  private acts({ kind, set, shared, own }: Moves, { time, drawn, shot, load, stab, pin, plant }: Deeds, { dead, defusing, blind }: Bearing): Act[] {
    const acts: (Act & { since: number })[] = []
    const play = (from: Motion | null, name: string, since: number, { into = 0.12, out = 0.25, long = Infinity, at = since, isWhole = false, isLoose = false, isBlind = false, stays = false, low = `${name}_crouch`, most = 1 } = {}) => {
      const stand = from?.clips.get(name)
      if (!from || !stand || since < 0) return
      const ends = long < Infinity ? long : stand.duration
      const weight = Math.min(most, into ? since / into : 1, stays ? 1 : 1 - (since - ends + out) / out)
      if (weight > 0) acts.push({ from, stand, low: from.clips.get(low) ?? stand, time: at, weight, isWhole, isLoose, isBlind, since })
    }
    if (dead) {
      const names = dead.isHead ? HEADSHOTS : DEATHS
      play(shared, names[dead.turn % names.length]!, dead.since, { into: 0.1, stays: true, isWhole: true, isLoose: true })
      return acts
    }
    if (own) {
      play(own, 'draw', drawn, { into: 0, isLoose: drawn < 0.3 })
      if (load && load.since <= drawn && !(shot && shot.since <= load.since)) {
        const name = load.wasEmpty && own.clips.has('reload_empty') ? 'reload_empty' : 'reload'
        const clip = own.clips.get(name)
        if (clip) play(own, name, load.since, loading(clip, load.since, load.shells))
      }
      if (pin && pin.since <= drawn) {
        const { since, power, thrown } = pin
        const isLow = power <= UNDERHAND
        play(own, 'pullpin', since, { stays: true })
        if (thrown !== null) play(own, isLow ? 'throw_underhand' : 'throw_overhand', thrown, { into: 0.06, low: isLow ? 'crouch_throw_near' : 'crouch_throw_far' })
      }
      if (plant !== null) play(own, 'planting', plant, { into: 0.2, isWhole: true, isLoose: true })
    }
    if (stab && stab.since <= drawn) {
      const { since, kind: cut, turn } = stab
      const more = [1, 2, 3].map((each) => `${cut}${each}`).filter((name) => own?.clips.has(name))
      const name = cut === 'heavy_backstab' ? 'backstab_overhead' : cut === 'light_backstab' ? 'backstab' : cut.startsWith('heavy') ? 'frontstab' : turn % 2 ? 'frontswing_b' : 'frontswing'
      if (more.length) play(own, more[turn % more.length]!, since)
      else play(set, name, since, { into: 0.06, low: `${name}_crouching` })
    }
    if (defusing !== null && shared) {
      const enter = shared.clips.get(`defuse_enter_${kind}`)?.duration ?? 1
      const loop = shared.clips.get(`defuse_loop_${kind}`)?.duration ?? 2
      if (defusing < enter) play(shared, `defuse_enter_${kind}`, defusing, { into: 0.2, stays: true, isLoose: true, low: `defuse_crouch_enter_${kind}` })
      else play(shared, `defuse_loop_${kind}`, defusing, { into: 0, at: (defusing - enter) % loop, stays: true, isLoose: true, low: `defuse_crouch_loop_${kind}` })
    }
    if (blind > 0.05) play(shared, 'flashed', time, { into: 0, at: 0, stays: true, isBlind: true, most: clamp(blind), low: 'flashed_crouch' })
    return acts.sort((one, two) => two.since - one.since)
  }

  pose(moves: Moves, bearing: Bearing, deeds: Deeds): Pose {
    const { set, shared, own } = moves
    const body = set.rigs[0]!
    const gun = own?.rigs[1] ?? null
    this.fit(body, gun)
    const { local, one, world, held, hold } = this
    const { at, upper, torso, flesh, blind } = frameOf(body)
    const { duck, dead, pitch, time, air, landed, hurt } = bearing
    this.walk(set, bearing, local)
    this.fly(set, bearing, local)
    const idle = own?.clips.get('idle')
    if (gun) held.set(this.rest)
    if (own && idle?.isAdditive) {
      const low = own.clips.get('idle_crouch') ?? idle
      add(local, this.pair(own, idle, low, 0, duck, one), 1, local)
      if (gun && idle.parts[1]?.rig === gun) add(held, this.pair(own, idle, low, 0, duck, this.part, 1), 1, held)
    }
    let grips = this.grips(body, local)
    let [aim, tight] = [1, 1]
    for (const { from, stand, low, time: since, weight, isWhole, isLoose, isBlind } of this.acts(moves, deeds, bearing)) {
      this.pair(from, stand, low, since, duck, one)
      const grip = this.grips(body, one)
      grips = isBlind ? [grips[0], grips[1] * (1 - weight)] : [mix(grips[0], grip[0], weight), mix(grips[1], grip[1], weight)]
      if (isBlind) {
        blend(local, one, weight, local, blind)
      } else if (isWhole) {
        blend(local, one, weight, local)
        aim *= 1 - weight
      } else {
        const [pelvis, spine] = [at.pelvis!, at.spine_0!]
        const wanted = nearer(this.facing(body, local, spine), this.facing(body, one, spine), weight)
        const under = this.facing(body, local, pelvis)
        blend(local, one, weight, local, upper)
        local.set(times(back(under), wanted), spine * STRIDE + 3)
      }
      if (isLoose) tight *= 1 - weight
      if (gun && stand.parts[1]?.rig === gun) blend(held, this.pair(from, stand, low, since, duck, this.part, 1), weight, held)
    }
    if (!dead) {
      this.extras(moves, deeds, local, upper)
      const breath = shared?.clips.get('breathing')
      if (breath && shared) add(local, sample(shared, breath, time % breath.duration, one), 1, local, torso)
      const flinch = hurt && shared?.clips.get(hurt.isHead ? 'flinch_head' : FLINCHES[hurt.turn % FLINCHES.length]!)
      if (hurt && flinch && shared && hurt.since < flinch.duration) add(local, sample(shared, flinch, hurt.since, one), 1, local, flesh)
      const jolt = air !== null ? ['start', air] as const : landed !== null ? ['land', landed] as const : null
      const hop = jolt && shared?.clips.get(`jump_additive_${jolt[0]}`)
      if (jolt && hop && shared && jolt[1] < hop.duration) add(local, sample(shared, hop, jolt[1], one), 1, local)
    }
    toWorld(body, local, world)
    this.plant(body, bearing, aim)
    if (aim > 0) this.aim(body, pitch * RADIANS * aim)
    ARMS.forEach(([up, down, hand, wanted], side) => {
      const grip = grips[side]! * tight
      reach(world, body, [at[up]!, at[down]!, at[hand]!], placeOf(world, at[wanted]!), turnOf(world, at[wanted]!), grip)
    })
    if (gun) toWorld(gun, held, world, body.bones.length, hold)
    return world
  }

  private extras({ own }: Moves, { shot, drawn }: Deeds, local: Pose, upper: Float32Array) {
    if (!own || !shot || shot.since > drawn) return
    const side = shot.left !== null && shot.left % 2 ? 'left' : 'right'
    const names = own.clips.has('shoot_left1') ? [...(shot.left !== null && shot.left < 2 ? [`shoot_${side}last`] : []), `shoot_${side}1`] : [...(shot.left === 0 ? ['shoot_empty'] : []), 'shoot']
    const clip = names.map((name) => own.clips.get(name)).find((each) => each !== undefined)
    if (!clip || shot.since >= clip.duration) return
    add(local, sample(own, clip, shot.since, this.one), 1, local, upper)
    if (this.gun && clip.parts[1]?.rig === this.gun) add(this.held, sample(own, clip, shot.since, this.part, 1), 1, this.held)
  }

  private aim(rig: Rig, pitch: number) {
    const { at } = frameOf(rig)
    const pivot = at.wpnPivot!
    const carried = belowOf(rig, pivot)
    let left = 1
    for (const [name, share] of LEAN) {
      const bone = at[name]
      if (bone === undefined) continue
      const by = about([0, 1, 0], pitch * share)
      const from = placeOf(this.world, bone)
      swing(this.world, belowOf(rig, bone), from, by)
      if (left > 1 - CARRIED) swing(this.world, carried, from, by)
      left -= share
    }
    swing(this.world, carried, placeOf(this.world, pivot), about([0, 1, 0], pitch * (1 - CARRIED)))
  }

  private plant(rig: Rig, { ground, air, dead }: Bearing, share: number) {
    if (!ground || air !== null || dead || share <= 0) return
    const { at } = frameOf(rig)
    const { world } = this
    const lifts = LEGS.map(([, , ankle]) => {
      const [x, y] = placeOf(world, at[ankle]!)
      return Math.max(-STEP_UP, Math.min(STEP_UP, ground(x, y)))
    })
    const sink = Math.min(0, ...lifts) * share
    if (sink < 0) for (const bone of belowOf(rig, at.pelvis!)) world[bone * STRIDE + 2]! += sink
    LEGS.forEach(([up, down, ankle], side) => {
      const lift = lifts[side]! * share - sink
      if (Math.abs(lift) < 0.05) return
      const [x, y, z] = placeOf(world, at[ankle]!)
      reach(world, rig, [at[up]!, at[down]!, at[ankle]!], [x, y, z + lift], null, 1)
    })
  }
}
