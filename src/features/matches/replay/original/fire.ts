import { Matrix4, Quaternion, Vector3 } from 'three'
import type { DrawCall } from 'viewer/lib/data/catalog'
import { type Pose, STRIDE } from './motion'

type Field = 'life' | 'radius' | 'turn' | 'alpha' | 'row' | 'long' | 'veil' | 'share' | 'force' | 'frame'
type Curve = readonly (readonly [number, number])[]
type Amount =
  | number
  | { from: number; to: number; bias?: number }
  | (({ of: 'point'; at: readonly [number, 0 | 1 | 2] } | { of: 'field'; at: Field } | { of: 'index' | 'order' | 'part' | 'age' }) & { times?: number; map?: readonly [number, number, number, number]; curve?: Curve })
type Three = readonly [number, number, number]
type Amounts = readonly [Amount, Amount, Amount]
type Pair = readonly [Amount, Amount]
interface Setting { do: 'set'; what: Field; to: Amount; how?: 'times' | 'plus'; isShared?: boolean }

type Start =
  | { do: 'ball'; radius: Pair; bias: Amounts; half: Amounts; speed: Pair; from: Amounts; to: Amounts }
  | { do: 'ring'; count?: Amount; radius: Amount; speed: Pair; isFlat?: boolean }
  | { do: 'dye'; from: Amounts; to: Amounts }
  | { do: 'row'; most: number }
  | { do: 'line'; from: Amounts; to: Amounts }
  | { do: 'push'; from: Amounts; to: Amounts }
  | { do: 'shift'; from: Amounts; to: Amounts }
  | { do: 'scale'; point: number }
  | Setting

type Run =
  | { do: 'move'; drag: Amount; fall: Amounts }
  | { do: 'lock' }
  | { do: 'fade' | 'rise'; time: Pair; isShare?: boolean }
  | { do: 'ramp'; what: Field; rate: number; end: number }
  | { do: 'grow'; from: Amount; to: Amount; bias: Amount }
  | { do: 'tint'; to: Amounts; start: number; end: number }
  | { do: 'lerp'; what: Field; to: Amount; end: number }
  | { do: 'whirl'; rate: Pair }
  | { do: 'cull'; part: number; start: number; end: number }
  | Setting

interface Look { sheet: string; ramp?: number; fit?: number; isAdded?: boolean; isOwn?: boolean; isGlow?: boolean; power: Amount; size?: Amount; alpha?: Amount; color?: Amounts; gone?: Pair; most?: Amount; least?: Amount }
type Draw =
  | ({ draw: 'sprite' } & Look)
  | ({ draw: 'trail'; flow: readonly [number, number]; head?: Amounts; tail?: Amounts; taper: Pair; long?: Amount; slow?: number; limit: readonly [number, number] } & Look)
  | { draw: 'light'; color: Amounts; power: Amount; reach: Amount }
  | { draw: 'model'; model: string; size?: Amount }

interface System { group?: number; most?: number; count?: Amount; pace?: readonly [number, number]; wait?: Amount; radius?: number; color?: Three; start?: Start[]; run?: Run[]; draw?: Draw[]; pick?: [number, Amount][]; kids?: string[] }

export type Cut = readonly [number, number, number, number]
export interface Shot { effect: string; hold: string; lasts: number; wait?: number; tag?: 'silenced' | 'unsilenced'; points?: Record<number, Three> }
export interface Hold { bone: string; at: Three; turn: readonly [number, number, number, number] }
export type View = 'hands' | 'body'

export interface Sheet { file: string; rows: Cut[][] }
export type Stop = readonly [at: number, red: number, green: number, blue: number]
export type Bed = 'core' | 'tongue' | 'rim' | 'floor'

interface Effects {
  systems: Record<string, System>
  sheets: Record<string, Sheet>
}

export interface FireBook extends Effects {
  guns: Record<string, Record<View, Record<string, Shot[]>> & { holds: Record<string, Hold> }>
  ground?: { ramps: Record<'t' | 'ct', Record<Bed, Stop[]>>; sheets: Record<Bed, Sheet> }
  blast?: { effect: string; ramps: Stop[][] } & Effects
  casings: Record<string, { glb: string; meshes: Record<string, DrawCall[]> }>
}

export type Limits = readonly [least: number, most: number, from: number, to: number]
export interface Spark {
  at: Vector3
  tail: Vector3 | null
  head: number
  end: number
  turn: number
  sheet: string
  cut: Cut
  next: Cut
  blend: number
  color: Three
  last: Three
  alpha: number
  isAdded: boolean
  isGlow: boolean
  isOwn?: boolean
  flow: readonly [number, number]
  limits: Limits
  ramp?: number
  soft?: number
  veil?: number
  isFlat?: boolean
}

export interface Hearth {
  spark: (spark: Spark) => void
  lamp: (at: Vector3, color: Three, power: number, reach: number) => void
  casing: (model: string, at: Vector3, size: number, spin: number, seed: number) => void
}

interface Grain {
  index: number
  order: number
  age: number
  part: number
  field: Record<Field, number>
  color: [number, number, number]
  at: Vector3
  speed: Vector3
}

type Dice = () => number
type Points = Record<number, Three>

const FULL: Cut = [0, 0, 1, 1]
const WHITE: Three = [255, 255, 255]
const UPRIGHT = [1, 0] as const
const FIRST: Record<Field, number> = { life: 1, radius: 5, turn: 0, alpha: 1, row: 0, long: 0.1, veil: 1, share: 0, force: 1, frame: 0 }
const DEGREES = Math.PI / 180
const [WARM, PLAIN] = [1.4, 2.2]
const [FLAME, GLOW] = [2.15, 0.6]
const LAMP = 1_150
const AMBER: Three = [1, 0.88, 0.5]

export function diceOf(seed: number): Dice {
  let state = Math.trunc(seed) | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))
const mix = (from: number, to: number, part: number) => from + (to - from) * part
const ease = (part: number) => part * part * (3 - 2 * part)
const leaned = (part: number, bias: number) => part / ((1 / bias - 2) * (1 - part) + 1)
const linear = (value: number, power = PLAIN) => (value / 255) ** power

function along(curve: Curve, at: number) {
  const next = curve.findIndex(([x]) => x > at)
  if (next === 0) return curve[0]![1]
  if (next < 0) return curve.at(-1)![1]
  const [[x0, y0], [x1, y1]] = [curve[next - 1]!, curve[next]!]
  return mix(y0, y1, (at - x0) / (x1 - x0))
}

function amount(value: Amount, dice: Dice, points: Points, grain?: Grain): number {
  if (typeof value === 'number') return value
  if ('from' in value) return mix(value.from, value.to, value.bias ? leaned(dice(), 0.5 + value.bias / 2) : dice())
  const { times = 1, map, curve } = value
  const read = value.of === 'point' ? (points[value.at[0]]?.[value.at[1]] ?? 0) : !grain ? 0 : value.of === 'field' ? grain.field[value.at] : grain[value.of]
  if (curve) return along(curve, read)
  return map ? mix(map[2], map[3], clamp((read - map[0]) / (map[1] - map[0]))) : read * times
}

function put({ field }: Grain, { what, how }: Setting, value: number) {
  field[what] = how === 'times' ? field[what] * value : how === 'plus' ? field[what] + value : value
}

function born({ start = [], radius, color = WHITE }: System, index: number, count: number, dice: Dice, shared: readonly number[], points: Points): Grain {
  const grain: Grain = { index, order: count > 1 ? index / (count - 1) : 0, age: 0, part: 0, field: { ...FIRST, ...(radius !== undefined && { radius }) }, color: [...color], at: new Vector3(), speed: new Vector3() }
  const read = (value: Amount) => amount(value, dice, points, grain)
  const between = (from: Amounts, to: Amounts, part?: number) => new Vector3(...([0, 1, 2].map((axis) => mix(read(from[axis]!), read(to[axis]!), part ?? dice())) as [number, number, number]))
  for (const [step, op] of start.entries()) switch (op.do) {
    case 'set': put(grain, op, op.isShared ? amount(op.to, () => shared[step]!, points, grain) : read(op.to)); break
    case 'row': grain.field.row = Math.floor(dice() * (op.most + 1)); break
    case 'dye': grain.color = between(op.from, op.to, dice()).toArray(); break
    case 'line': grain.at.add(between(op.from, op.to, grain.field.share)); break
    case 'shift': grain.at.add(between(op.from, op.to)); break
    case 'push': grain.speed.add(between(op.from, op.to)); break
    case 'scale': {
      const by = points[op.point]?.[0] ?? 1
      grain.field.radius *= by
      grain.at.multiplyScalar(by)
      grain.speed.multiplyScalar(by)
      break
    }
    case 'ring': {
      const angle = (index / Math.max(1, Math.round(read(op.count ?? count)))) * Math.PI * 2
      const [one, two] = [Math.cos(angle), Math.sin(angle)]
      const out = op.isFlat ? new Vector3(one, two, 0) : new Vector3(0, one, two)
      grain.at.addScaledVector(out, read(op.radius))
      grain.speed.addScaledVector(out, mix(read(op.speed[0]), read(op.speed[1]), dice()))
      break
    }
    case 'ball': {
      const way = between([-1, -1, -1], [1, 1, 1])
      for (const axis of [0, 1, 2] as const) way.setComponent(axis, (read(op.half[axis]) ? Math.abs(way.getComponent(axis)) : way.getComponent(axis)) * read(op.bias[axis]))
      way.normalize()
      grain.at.addScaledVector(way, mix(read(op.radius[0]), read(op.radius[1]), dice()))
      grain.speed.addScaledVector(way, mix(read(op.speed[0]), read(op.speed[1]), dice())).add(between(op.from, op.to))
    }
  }
  return grain
}

function* chosen({ systems }: Pick<Effects, 'systems'>, name: string, dice: Dice): Generator<System> {
  const system = systems[name]
  if (!system) return
  yield system
  const { kids = [], pick = [] } = system
  const left = new Set(kids.map((_, index) => index))
  for (const [group, count] of pick) {
    const all = kids.flatMap((kid, index) => (systems[kid]?.group === group ? [index] : []))
    for (let take = Math.round(amount(count, dice, {})); take > 0 && all.length; take--) all.splice(Math.floor(dice() * all.length), 1)
    for (const index of all) left.delete(index)
  }
  for (const index of left) yield* chosen({ systems }, kids[index]!, dice)
}

export function cutOf(rows: readonly Cut[][], row: number, frame: number) {
  const frames = rows[row % Math.max(1, rows.length)] ?? [FULL]
  const at = clamp(frame) * (frames.length - 1)
  const one = Math.floor(at)
  return { cut: frames[one]!, next: frames[Math.min(one + 1, frames.length - 1)]!, blend: at - one }
}

const pictureOf = (sheets: Effects['sheets'], { sheet, fit }: Look, { field: { row, frame }, part }: Grain) => ({ sheet, ...cutOf(sheets[sheet]?.rows ?? [], row, fit ? part * fit : frame) })

export function burn(book: Effects, { effect, wait = 0, points = {} }: Pick<Shot, 'effect' | 'wait' | 'points'>, since: number, seed: number, now: Matrix4, then: Matrix4, hearth: Hearth) {
  const roots = diceOf(seed)
  let number = 0
  for (const system of chosen(book, effect, roots)) {
    number++
    const { most = 0, count = 0, pace: [each, every] = [1, 0], wait: later = 0, start = [], run = [], draw = [] } = system
    if (!most) continue
    const shares = diceOf(seed + number * 7_919)
    const shared = start.map(() => shares())
    const many = Math.min(most, Math.round(amount(count, shares, points)))
    const age = since - wait - amount(later, shares, points)
    if (age < 0) continue
    for (let index = 0; index < many; index++) {
      const dice = diceOf(seed + number * 7_919 + (index + 1) * 104_729)
      const grain = born(system, index, many, dice, shared, points)
      const { field } = grain
      const own = age - Math.floor(index / each) * every
      if (own < 0 || own >= field.life) continue
      show(book, { run, draw }, grain, own, dice, points, seed + index, now, then, hearth)
    }
  }
}

function show(book: Effects, { run, draw }: { run: Run[]; draw: Draw[] }, grain: Grain, age: number, dice: Dice, points: Points, seed: number, now: Matrix4, then: Matrix4, hearth: Hearth) {
  const { field, color, at, speed } = grain
  const { life, radius } = field
  grain.age = age
  grain.part = age / life
  const read = (value: Amount) => amount(value, dice, points, grain)
  const three = (value: Amounts | undefined): Three => (value ? [read(value[0]), read(value[1]), read(value[2])] : WHITE)
  const frame = run.some((op) => op.do === 'lock') ? now : then
  let spin = 0
  let isMoving = false
  const fall = new Vector3()
  let slow = 0
  for (const op of run) {
    if (op.do === 'set') put(grain, op, read(op.to))
    else if (op.do === 'move') {
      isMoving = true
      slow = -Math.log(Math.max(1e-4, 1 - read(op.drag))) * 30
      fall.set(...three(op.fall))
    } else if (op.do === 'fade' || op.do === 'rise') {
      const time = Math.max(1e-4, mix(read(op.time[0]), read(op.time[1]), dice()) * (op.isShare ? life : 1))
      field.alpha *= ease(clamp((op.do === 'rise' ? age : life - age) / time))
    } else if (op.do === 'ramp') field[op.what] += op.rate * Math.min(age, op.end * life)
    else if (op.do === 'grow') field.radius = radius * mix(read(op.from), read(op.to), leaned(grain.part, read(op.bias)))
    else if (op.do === 'tint') {
      const part = clamp((grain.part - op.start) / (op.end - op.start))
      for (const [axis, value] of three(op.to).entries()) color[axis] = mix(color[axis]!, value, part)
    } else if (op.do === 'lerp') field[op.what] = mix(field[op.what], read(op.to), clamp(grain.part / op.end))
    else if (op.do === 'cull') {
      if (dice() < op.part && grain.part > mix(op.start, op.end, dice())) return
    } else if (op.do === 'whirl') spin = mix(read(op.rate[0]), read(op.rate[1]), dice()) * DEGREES * age
  }
  const gone = isMoving ? Math.exp(-slow * age) : 1
  const slid = !isMoving ? 0 : slow > 1e-3 ? (1 - gone) / slow : age
  const sunk = !isMoving ? 0 : slow > 1e-3 ? (age - slid) / slow : (age * age) / 2
  const place = at.clone().addScaledVector(speed, slid).applyMatrix4(frame).addScaledVector(fall, sunk)
  const origin = new Vector3().setFromMatrixPosition(frame)
  const pace = speed.clone().applyMatrix4(frame).sub(origin).multiplyScalar(gone).addScaledVector(fall, slid)
  for (const one of draw) {
    if (one.draw === 'model') hearth.casing(one.model, place, field.radius * read(one.size ?? 1), spin, seed)
    else if (one.draw === 'light') hearth.lamp(place, three(one.color).map((value, axis) => linear(value) * linear(color[axis]!) * AMBER[axis]!) as unknown as Three, LAMP * Math.cbrt(read(one.power) * field.alpha), field.radius * read(one.reach))
    else {
      const curve = one.isAdded ? WARM : PLAIN
      const power = one.isAdded ? FLAME * read(one.power) ** (WARM / PLAIN) * (one.isGlow ? GLOW : 1) : read(one.power)
      const tone = three(one.color)
      const shade = (by: Three) => color.map((value, axis) => linear(value, curve) * linear(tone[axis]!, curve) * linear(by[axis]!, curve) * power) as unknown as Three
      const wide = field.radius * read(one.size ?? 1)
      const alpha = clamp(field.alpha * field.veil * read(one.alpha ?? 1))
      const limits: Limits = [read(one.least ?? 0), read(one.most ?? 0), read(one.gone?.[0] ?? 0), read(one.gone?.[1] ?? 0)]
      const base = { at: place, alpha, limits, isAdded: !!one.isAdded, isGlow: !!one.isGlow, isOwn: one.isOwn, ramp: one.ramp, ...pictureOf(book.sheets, one, grain) }
      if (one.draw === 'sprite') {
        const plain = shade(WHITE)
        hearth.spark({ ...base, tail: null, head: wide, end: wide, turn: field.turn * DEGREES, color: plain, last: plain, flow: UPRIGHT })
        continue
      }
      const quick = pace.length()
      const long = Math.min(one.limit[1], Math.max(one.limit[0], quick * field.long * read(one.long ?? 1) * (one.slow ? clamp(age / one.slow) : 1)))
      if (quick < 1e-3 || long < 1e-3) continue
      hearth.spark({
        ...base, tail: pace.clone().multiplyScalar(-long / quick), head: (wide * read(one.taper[0])) / 2, end: (wide * read(one.taper[1])) / 2, turn: 0,
        color: shade(three(one.head)), last: shade(three(one.tail)), flow: one.flow,
      })
    }
  }
}

const ONE = new Vector3(1, 1, 1)

export function gripOf(names: readonly string[], world: Pose, { bone, at, turn }: Hold): Matrix4 | null {
  const from = names.indexOf(bone) * STRIDE
  if (from < 0) return null
  const spot = new Vector3().fromArray(world, from)
  return new Matrix4().compose(spot, new Quaternion().fromArray(world, from + 3), ONE).multiply(new Matrix4().compose(spot.set(...at), new Quaternion(...turn), ONE))
}

export function shotsOf({ guns }: FireBook, item: string, view: View, isLeft: boolean, isSilenced: boolean): readonly Shot[] {
  const clips = guns[item]?.[view]
  const shots = clips?.[isLeft ? 'shoot_left1' : 'shoot_right1'] ?? clips?.shoot1 ?? clips?.shoot ?? []
  return shots.filter(({ tag }) => !tag || (tag === 'silenced') === isSilenced)
}
