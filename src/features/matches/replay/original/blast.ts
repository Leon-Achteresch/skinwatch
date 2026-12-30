import { type DataTexture, Matrix4, Quaternion, type Texture, Vector3 } from 'three'
import { chance } from '../stage/chance'
import type { Behind, Rgb } from '../stage/puffs'
import { burn, type FireBook } from './fire'
import { Flames, rampSheet, shadeAt } from './flames'

const SOFT = 30
const HOT = 4.7
const GLOW = 0.2
const UP = new Vector3(0, 0, 1)

export interface Powder {
  plan: NonNullable<FireBook['blast']>
  sheets: Texture[]
}

export interface Burst {
  at: Vector3
  size: number
  time: number
  seed: number
  light: Rgb
  clear: number
}

export class Blasts {
  readonly flames: Flames
  private readonly plan: Powder['plan']
  private readonly ramps: DataTexture

  constructor({ plan, sheets }: Powder, behind: Behind) {
    this.plan = plan
    this.ramps = rampSheet(plan.ramps.map((stops) => (at) => shadeAt(stops, at)))
    this.flames = new Flames(Object.keys(plan.sheets), sheets, behind, { ramps: this.ramps, isHot: true })
  }

  begin() {
    this.flames.begin([1, 1, 1])
  }

  end() {
    this.flames.end()
  }

  burst({ at, size, time, seed, light, clear }: Burst) {
    const { plan, flames } = this
    const frame = new Matrix4().compose(at, new Quaternion().setFromAxisAngle(UP, chance(seed) * Math.PI * 2), new Vector3(size, size, size))
    const lit = ([red, green, blue]: Readonly<Rgb>): Rgb => [red * light[0], green * light[1], blue * light[2]]
    const heat = (by: number) => ([red, green, blue]: Readonly<Rgb>): Rgb => [red * by, green * by, blue * by]
    burn(plan, plan, time, seed, frame, frame, {
      spark: (spark) => {
        const { head, end, ramp = 0, isAdded, isGlow, isOwn, color, last, alpha } = spark
        const tone = isAdded ? heat(ramp ? (isGlow ? HOT * GLOW : HOT) : 1) : isOwn ? (color: Rgb) => color : lit
        flames.add({
          ...spark, head: head * size, end: end * size, soft: Math.min(SOFT, head * 0.7) * size, ramp: ramp && (ramp - 0.5) / plan.ramps.length, alpha: alpha * clear,
          color: tone(color), last: tone(last),
        })
      },
      lamp: () => {},
      casing: () => {},
    })
  }

  dispose() {
    this.flames.dispose()
    this.ramps.dispose()
  }
}
