import { type BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, type Material, Matrix4, PointLight, Quaternion, Vector3 } from 'three'
import { chance } from '../stage/chance'
import { type Behind, nothingBehind, type Rgb } from '../stage/puffs'
import type { Around } from '../world/shading'
import { burn, type Hearth as Sink, type Hold, shotsOf, type View } from './fire'
import { Flames } from './flames'
import type { Hearth } from './wardrobe'

const MOST = 80
const KEPT = 400
const FALL = 600
const HIT = 245
const BOUNCE = 0.35
const RESTS = 0.35
const LYING = 0.35
const SMOKE = 2.6
const ONWARD = new Vector3(1, 0, 0)

export interface Volley {
  key: string
  item: string
  view: View
  isLeft: boolean
  isSilenced: boolean
  since: number
  seed: number
  floor: number
  clear: number
}

export type Grip = (hold: Hold, isShell: boolean) => Matrix4 | null
export type Back = (seconds: number) => Matrix4

function longest({ boundingBox }: BufferGeometry) {
  const { x, y, z } = boundingBox!.getSize(new Vector3())
  return x > y && x > z ? ONWARD : y > z ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1)
}

export class Blaze {
  readonly close = new Group()
  readonly front = new Group()
  readonly world = new Group()
  private readonly lamp = new PointLight(0xffffff, 0, 80, 1)
  private hearth: Hearth | null = null
  private flames: Record<View, Flames> | null = null
  private readonly casings = new Map<string, { mesh: InstancedMesh; long: Vector3 }>()
  private readonly kept = new Map<string, Map<string, Matrix4>>()
  private floor = 0
  private clear = 1
  private readonly sinks: Record<View, Sink>

  constructor(private readonly behind: Behind, private readonly light: (material: Material) => Material) {
    this.close.add(this.lamp)
    const casing: Sink['casing'] = (model, at, size, spin, seed) => this.drop(model, at, size, spin, seed)
    this.sinks = {
      hands: {
        spark: (spark) => this.flames!.hands.add(spark),
        lamp: (at, color, power, reach) => {
          if (power <= this.lamp.intensity) return
          this.lamp.position.copy(at)
          this.lamp.color.setRGB(...color)
          this.lamp.intensity = power
          this.lamp.distance = reach
        },
        casing,
      },
      body: { spark: (spark) => this.flames!.body.add({ ...spark, alpha: spark.alpha * this.clear }), lamp: () => {}, casing },
    }
  }

  has(item: string | null) {
    return item !== null && !!this.hearth?.book.guns[item]
  }

  private equip(hearth: Hearth) {
    this.hearth = hearth
    const { names, sheets } = hearth
    this.flames = { hands: new Flames(names, sheets, nothingBehind()), body: new Flames(names, sheets, this.behind) }
    this.close.add(this.flames.hands.mesh)
    this.front.add(this.flames.body.mesh)
    for (const [name, { geometry, material }] of hearth.casings) {
      geometry.computeBoundingBox()
      const mesh = new InstancedMesh(geometry, this.light(material), MOST)
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.count = 0
      this.casings.set(name, { mesh, long: longest(geometry) })
      this.world.add(mesh)
    }
  }

  begin(hearth: Hearth | null, { uAbove, uBelow }: Around) {
    if (hearth && !this.hearth) this.equip(hearth)
    this.lamp.intensity = 0
    const [above, below] = [uAbove.value.toArray(), uBelow.value.toArray()]
    const shade = above.map((value, axis) => (value + below[axis]!) * SMOKE) as unknown as Rgb
    this.flames?.hands.begin(shade)
    this.flames?.body.begin(shade)
    for (const { mesh } of this.casings.values()) mesh.count = 0
    if (this.kept.size > KEPT) this.kept.clear()
  }

  fire({ key, item, view, isLeft, isSilenced, since, seed, floor, clear }: Volley, grip: Grip | null, back: Back) {
    const book = this.hearth?.book
    const gun = book?.guns[item]
    if (!book || !gun) return
    let kept = this.kept.get(key)
    if (!kept) this.kept.set(key, (kept = new Map()))
    this.floor = floor
    this.clear = clear
    for (const shot of shotsOf(book, item, view, isLeft, isSilenced)) {
      const age = since - (shot.wait ?? 0)
      const hold = gun.holds[shot.hold]
      if (age < 0 || age > shot.lasts || !hold) continue
      const isShell = shot.hold.startsWith('shell')
      const now = grip?.(hold, isShell)
      let then = kept.get(shot.hold)
      if (!then) {
        if (!now) continue
        kept.set(shot.hold, (then = back(shot.wait ?? 0).multiply(now)))
      }
      burn(book, shot, since, seed, now ?? then, then, this.sinks[view])
    }
  }

  private drop(model: string, at: Vector3, size: number, spin: number, seed: number) {
    const casing = this.casings.get(model)
    if (!casing || casing.mesh.count >= MOST) return
    const deep = this.floor + RESTS - at.z
    const rest = deep > 0 ? (Math.sqrt(HIT * HIT + 2 * FALL * deep) - HIT) / FALL : 0
    if (deep > 0) at.z = this.floor + RESTS + Math.max(0, HIT * BOUNCE * rest - (FALL * rest * rest) / 2)
    const axis = new Vector3(chance(seed) - 0.5, chance(seed + 1) - 0.5, chance(seed + 2) - 0.5).normalize()
    const aside = chance(seed + 3) * Math.PI * 2
    const turn = new Quaternion().setFromAxisAngle(axis, spin + aside)
    if (rest) turn.slerp(new Quaternion().setFromUnitVectors(casing.long, new Vector3(Math.cos(aside), Math.sin(aside), 0)), Math.min(1, rest / LYING))
    casing.mesh.setMatrixAt(casing.mesh.count++, new Matrix4().compose(at, turn, new Vector3(size, size, size)))
  }

  end() {
    this.flames?.hands.end()
    this.flames?.body.end()
    for (const { mesh } of this.casings.values()) {
      mesh.visible = mesh.count > 0
      mesh.instanceMatrix.needsUpdate = mesh.visible
    }
  }

  dispose() {
    this.flames?.hands.dispose()
    this.flames?.body.dispose()
    for (const { mesh } of this.casings.values()) mesh.dispose()
  }
}
