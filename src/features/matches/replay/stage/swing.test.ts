import { expect, it } from 'vitest'
import { STRAIGHT, type Swing, swingOf } from './swing'

const wallBehind = (room: number, elsewhere: (swing: Swing) => number) => (swing: Swing) => (swing === STRAIGHT ? room : elsewhere(swing))

it('stays behind the player while there is room', () => {
  expect(swingOf(() => 114, STRAIGHT, 114)).toBe(STRAIGHT)
  expect(swingOf(wallBehind(80, () => 114), STRAIGHT, 114)).toBe(STRAIGHT)
  expect(swingOf(wallBehind(46, () => 114), STRAIGHT, 46)).toBe(STRAIGHT)
})

it('takes the first free side when a wall is behind', () => {
  const [turn, lift] = swingOf(wallBehind(12, ([turn]) => (turn < 0 ? 114 : 20)), STRAIGHT, 114)
  expect(turn).toBeLessThan(0)
  expect(lift).toBeGreaterThan(0)
})

it('takes the widest place when every side is tight', () => {
  const swing = swingOf(wallBehind(8, ([turn, lift]) => 20 + turn * 10 + lift), STRAIGHT, 114)
  expect(swing[0]).toBeGreaterThan(1.8)
})

it('keeps its side and only returns with room to spare', () => {
  const aside = swingOf(wallBehind(12, ([turn]) => (turn < 0 ? 114 : 20)), STRAIGHT, 114)
  expect(swingOf(wallBehind(90, () => 114), aside, 114)).toBe(aside)
  expect(swingOf(wallBehind(110, () => 114), aside, 114)).toBe(STRAIGHT)
})
