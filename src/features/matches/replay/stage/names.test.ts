import { describe, expect, it } from 'vitest'
import { lifted, type Name } from './names'

const name = (x: number, y: number, far: number): Name => ({ x, y, half: 30, far })

describe('Namen über den Figuren', () => {
  it('lässt freie Namen an ihrem Platz', () => {
    expect(lifted([name(100, 100, 5), name(300, 100, 9), name(100, 160, 2)])).toEqual([0, 0, 0])
  })

  it('schiebt den ferneren Namen über den näheren', () => {
    const lifts = lifted([name(110, 98, 900), name(100, 100, 200)])
    expect(lifts[1]).toBe(0)
    expect(98 - lifts[0]!).toBeLessThanOrEqual(82)
  })

  it('stapelt viele Namen ohne Berührung', () => {
    const names = Array.from({ length: 6 }, (_, index) => name(100 + index * 4, 100 + index * 3, index))
    const tops = lifted(names).map((lift, index) => names[index]!.y - lift).sort((a, b) => a - b)
    for (let index = 1; index < tops.length; index++) expect(tops[index]! - tops[index - 1]!).toBeGreaterThanOrEqual(18)
  })
})
