import { ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, type Texture, Vector3 } from 'three'
import { type Behind, chance } from '../stage/puffs'
import { type Cell, FIRE } from '../stage/spread'
import { type Cut, cutOf, type FireBook, type Bed, type Spark, type Stop } from './fire'
import { Flames } from './flames'

const BEDS = ['core', 'tongue', 'rim', 'floor'] as const
const STEPS = 64
const MOST = 1_400
const GAMMA = 2.2
const CLOSE = 34
const ENDS = 0.9
const LAST = 0.35
const YOUNG = 1.3
const OUTER = 0.35
const FAR = 250
const CORE = { each: 1.05, most: 88, life: [0.95, 1.6], size: [30, 48], rise: 30, power: 4.4, veil: 0.35 } as const
const TONGUE = { each: 0.85, most: 70, life: [0.95, 1.3], size: [32, 52], rise: 36, power: 2.2, veil: 0.45 } as const
const RIM = { each: 1.7, most: 90, life: [0.5, 1.4], size: [18, 28], long: [30, 52], veil: 0.4 } as const
const RIMS = { t: 4.6, ct: 1.5 } as const
const FLOOR = { each: 0.42, most: 34, life: [1.3, 2.2], size: [30, 50], power: 2, veil: 0 } as const
const HOTTER = { ct: { core: [0.1, 0.96] }, t: {} } as const
const GONE = [0, 0, 0.5, 0.72] as const
const GONE_FLAT = [0, 0, 0.24, 0.45] as const

export interface Ground {
  plan: NonNullable<FireBook['ground']>
  sheets: Record<Bed, Texture>
}

export interface Burning {
  cells: readonly Cell[]
  side: 't' | 'ct'
  time: number
  left: number
  seed: number
  reachAt: (time: number) => number
  clearTo: (x: number, y: number, z: number) => number
}

interface Piece {
  cell: Cell
  part: number
  age: number
  seed: number
}

type Loose<T> = { -readonly [Key in keyof T]: T[Key] }

const mix = (from: number, to: number, part: number) => from + (to - from) * part
const clamp = (value: number) => Math.min(1, Math.max(0, value))
const ease = (part: number) => part * part * (3 - 2 * part)

export function shadeAt(stops: readonly Stop[], at: number): [number, number, number] {
  const next = stops.findIndex(([place]) => place > at)
  const [one, two] = next === 0 ? [stops[0]!, stops[0]!] : next < 0 ? [stops.at(-1)!, stops.at(-1)!] : [stops[next - 1]!, stops[next]!]
  const part = two[0] > one[0] ? (at - one[0]) / (two[0] - one[0]) : 0
  return [1, 2, 3].map((axis) => (mix(one[axis]!, two[axis]!, part) / 255) ** GAMMA) as [number, number, number]
}

function rampsOf({ ramps }: Ground['plan']) {
  const rows = (['t', 'ct'] as const).flatMap((side) => BEDS.map((bed) => {
    const [more, times] = (HOTTER[side] as Partial<Record<Bed, readonly [number, number]>>)[bed] ?? [0, 1]
    return Array.from({ length: STEPS }, (_, step) => [...shadeAt(ramps[side][bed], (step / (STEPS - 1)) * times + (step ? more : 0)), 1])
  }))
  const data = Uint16Array.from(rows.flat(2), DataUtils.toHalfFloat)
  const texture = new DataTexture(data, STEPS, rows.length, RGBAFormat, HalfFloatType)
  Object.assign(texture, { minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, needsUpdate: true })
  return texture
}

export function edgesOf(cells: readonly Cell[], size = FIRE): Cell[] {
  const keyOf = (x: number, y: number) => `${Math.round((x - cells[0]!.x) / size)},${Math.round((y - cells[0]!.y) / size)}`
  const known = new Set(cells.map(({ x, y }) => keyOf(x, y)))
  return cells.filter(({ x, y }) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !known.has(keyOf(x + dx! * size, y + dy! * size))))
}

export class Carpet {
  readonly flames: Flames
  private readonly ramps: DataTexture
  private readonly edges = new WeakMap<readonly Cell[], Cell[]>()
  private readonly at = new Vector3()
  private readonly tail = new Vector3()
  private readonly spark: Loose<Spark> = { at: this.at, tail: null, head: 0, end: 0, turn: 0, sheet: 'core', cut: [0, 0, 1, 1], next: [0, 0, 1, 1], blend: 0, color: [1, 1, 1], last: [1, 1, 1], alpha: 1, isAdded: true, isGlow: false, flow: [1, 0], limits: GONE, soft: 12 }

  constructor(private readonly ground: Ground, behind: Behind, readonly away: Texture | null, private readonly share = 1) {
    this.ramps = rampsOf(ground.plan)
    this.flames = new Flames(BEDS, BEDS.map((bed) => ground.sheets[bed]), behind, { most: MOST, ramps: this.ramps, away })
  }

  begin() {
    this.flames.begin([1, 1, 1])
  }

  end() {
    this.flames.end()
  }

  private *pieces({ cells, time, left, seed, reachAt }: Burning, { each, most, life }: { each: number; most: number; life: readonly [number, number] }, salt: number, outer = 1): Generator<Piece> {
    const count = Math.ceil(Math.min(most, cells.length * each) * this.share)
    for (let slot = 0; slot < count; slot++) {
      const own = seed + salt * 131.7 + slot * 3.31
      const long = mix(...life, chance(own))
      const since = time + chance(own + 0.7) * long
      const round = Math.floor(since / long)
      const age = since - round * long
      const born = time - age
      if (born < 0 || left + age < LAST) continue
      const reach = reachAt(born)
      let burning = cells.length
      while (burning > 1 && cells[burning - 1]!.far > reach) burning--
      const dice = own + round * 7.13
      yield { cell: cells[Math.floor((1 - outer * chance(dice)) * burning)] ?? cells[0]!, part: age / long, age, seed: dice }
    }
  }

  private put(bed: Bed, burning: Burning, { part, seed }: Piece, { power, veil }: { power: number; veil: number }, alpha: number, tint: readonly [number, number, number], isUpright = true) {
    const { spark, at, ground } = this
    const clear = alpha > 0.01 ? burning.clearTo(at.x, at.y, at.z) : 0
    if (alpha * clear < 0.01) return
    const { rows } = ground.plan.sheets[bed]
    Object.assign(spark, cutOf(rows, Math.floor(chance(seed + 2.9) * rows.length), part))
    if (isUpright && chance(seed + 3.7) > 0.5) for (const which of ['cut', 'next'] as const) {
      const [x0, y0, x1, y1] = spark[which]
      spark[which] = [x1, y0, x0, y1] satisfies Cut
    }
    spark.sheet = bed
    spark.ramp = (BEDS.indexOf(bed) + (burning.side === 't' ? 0 : BEDS.length) + 0.5) / (BEDS.length * 2)
    spark.color = spark.last = [tint[0] * power, tint[1] * power, tint[2] * power]
    spark.alpha = alpha * clear
    spark.veil = veil
    this.flames.add(spark)
  }

  burn(burning: Burning) {
    const { cells, left } = burning
    const { at, tail, spark } = this
    if (!cells.length) return
    const strong = clamp(left / ENDS)
    spark.flow = [1, 0]
    spark.isFlat = false
    spark.tail = null
    spark.soft = 12
    spark.limits = GONE
    const near = ({ far }: Cell) => 1.1 - 0.6 * clamp((far - 25) / (FAR - 25))
    for (const piece of this.pieces(burning, CORE, 1)) {
      const { cell, part, age, seed } = piece
      const size = mix(...CORE.size, chance(seed + 1.1)) * near(cell) * mix(0.6, 1.2, ease(part)) * mix(0.6, 1, strong)
      at.set(cell.x + (chance(seed + 1.7) - 0.5) * CLOSE, cell.y + (chance(seed + 2.3) - 0.5) * CLOSE, cell.z + size * 0.4 - 5 + CORE.rise * age)
      spark.head = spark.end = size
      spark.turn = (chance(seed + 4.1) - 0.5) * 1.1
      const warm = chance(seed + 5.3)
      const hot = mix(2.1, 0.9, clamp(cell.far / 120))
      this.put('core', burning, piece, CORE, 0.36 * strong * clamp(part / 0.12) * ease(clamp((1 - part) / 0.5)), [hot, hot * mix(1, 0.7, warm), hot * mix(1, 0.25, warm)])
    }
    for (const piece of this.pieces(burning, TONGUE, 2)) {
      const { cell, part, age, seed } = piece
      const size = mix(...TONGUE.size, chance(seed + 1.1)) * near(cell) * mix(0.5, 1, Math.sqrt(part)) * mix(0.6, 1, strong)
      at.set(cell.x + (chance(seed + 1.7) - 0.5) * CLOSE, cell.y + (chance(seed + 2.3) - 0.5) * CLOSE, cell.z + size * 0.4 - 5 + TONGUE.rise * age)
      spark.head = spark.end = size
      spark.turn = (chance(seed + 4.1) - 0.5) * 0.9
      const dim = mix(0.2, 1, chance(seed + 5.3))
      this.put('tongue', burning, piece, TONGUE, 0.8 * strong * clamp(part / 0.1) * clamp((1 - part) / 0.15), [dim, dim, dim])
    }
    let edges = this.edges.get(cells)
    if (!edges) this.edges.set(cells, (edges = edgesOf(cells)))
    const rim = burning.time < YOUNG ? burning : { ...burning, cells: edges }
    const look = { power: RIMS[burning.side], veil: RIM.veil }
    for (const piece of this.pieces(rim, RIM, 3, burning.time < YOUNG ? OUTER : 1)) {
      const { cell, part, age, seed } = piece
      const size = mix(...RIM.size, chance(seed + 1.1)) * mix(0.5, 1, part ** 0.4) * mix(0.6, 1, strong)
      const long = mix(...RIM.long, chance(seed + 1.4)) * mix(0.45, 1, ease(part))
      at.set(cell.x + (chance(seed + 1.7) - 0.5) * CLOSE, cell.y + (chance(seed + 2.3) - 0.5) * CLOSE, cell.z + long * 0.8 + 8 * age)
      spark.tail = tail.set((chance(seed + 4.1) - 0.5) * 16, (chance(seed + 4.7) - 0.5) * 16, -long)
      spark.head = size
      spark.end = size * 0.8
      this.put('rim', burning, piece, look, 0.9 * strong * clamp(part / 0.1) * ease(clamp((1 - part) / 0.4)), [1, 1, 1])
    }
    spark.isFlat = true
    spark.soft = 5
    spark.limits = GONE_FLAT
    for (const piece of this.pieces(burning, FLOOR, 4)) {
      const { cell, part, seed } = piece
      const size = mix(...FLOOR.size, chance(seed + 1.1)) * mix(0.7, 1.1, part) * strong
      const turn = chance(seed + 4.1) * Math.PI * 2
      spark.tail = tail.set(Math.cos(turn), Math.sin(turn), 0).multiplyScalar(size * 2)
      at.set(cell.x, cell.y, cell.z + 3).addScaledVector(tail, -0.5)
      spark.head = spark.end = size
      const dim = mix(0.12, 1, chance(seed + 5.3))
      this.put('floor', burning, piece, FLOOR, 0.85 * strong * clamp(part / 0.07) * clamp((1 - part) / 0.16), [dim, dim * 0.96, dim * 0.96], false)
    }
  }

  dispose() {
    this.flames.dispose()
    this.ramps.dispose()
  }
}
