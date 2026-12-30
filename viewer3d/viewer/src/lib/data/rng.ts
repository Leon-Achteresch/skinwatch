import type { RollPlan } from './catalog'

export type RandomFloat = (lo: number, hi: number) => number

export function valveRandom(seed: number): RandomFloat {
  const NTAB = 32, IA = 16807, IM = 2147483647, IQ = 127773, IR = 2836
  const NDIV = 1 + Math.trunc((IM - 1) / NTAB), AM = 1 / IM, RNMX = 1 - 1.2e-7
  let idum = seed < 0 ? seed : -seed
  let iy = 0
  const iv = new Array<number>(NTAB).fill(0)
  const next = () => {
    let k: number
    if (idum <= 0 || !iy) {
      idum = -idum < 1 ? 1 : -idum
      for (let j = NTAB + 7; j >= 0; j--) {
        k = Math.trunc(idum / IQ)
        idum = IA * (idum - k * IQ) - IR * k
        if (idum < 0) idum += IM
        if (j < NTAB) iv[j] = idum
      }
      iy = iv[0]!
    }
    k = Math.trunc(idum / IQ)
    idum = IA * (idum - k * IQ) - IR * k
    if (idum < 0) idum += IM
    let j = Math.trunc(iy / NDIV)
    if (j >= NTAB || j < 0) j = (j % NTAB) & 0x7fffffff
    iy = iv[j]!
    iv[j] = idum
    return iy
  }
  const f = Math.fround
  return (lo, hi) => f(f(Math.min(f(AM * next()), RNMX) * f(f(hi) - f(lo))) + f(lo))
}

export function kitRollValues(seed: number, { rolls, fixed }: RollPlan): Record<string, number | number[]> {
  const random = valveRandom(seed)
  return Object.fromEntries(rolls.map((roll) => {
    const length = roll.min?.length ?? (/^g_v/.test(roll.var) ? 2 : 1)
    const values = Array.from({ length }, (_, i) => {
      const rolled = random(roll.min?.[i] ?? 0, roll.max?.[i] ?? 1)
      return roll.fixed || !roll.min ? fixed[roll.var]![i] ?? 0 : rolled
    })
    return [roll.var, length === 1 ? values[0]! : values]
  }))
}

const CLASSIC_GLOVE_ROLLS: [string, number[], number[]][] = [
  ['g_fPatternTexCoordOffset', [0, 0], [1, 1]],
  ['g_fPatternTexCoordRotation', [0], [360]],
  ['g_fGrungeTexCoordOffset', [0, 0], [1, 1]],
  ['g_fGrungeTexCoordRotation', [0], [360]],
]

export function classicGloveRolls(seed: number, plan: RollPlan): [number[], number[], number[], number[]] {
  const random = valveRandom(seed)
  return CLASSIC_GLOVE_ROLLS.map(([name, min, max]) => {
    const roll = plan.rolls.find((each) => each.var === name)
    const keep = roll && (roll.fixed || !roll.min)
    return min.map((_, i) => {
      const rolled = random(roll?.min?.[i] ?? min[i]!, roll?.max?.[i] ?? max[i]!)
      return keep ? plan.fixed[name]![i] ?? 0 : rolled
    })
  }) as [number[], number[], number[], number[]]
}
