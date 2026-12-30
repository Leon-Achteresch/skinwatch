import { expect, test } from 'vitest'
import { Pace } from './pace'

const start = () => {
  const seen: number[] = []
  const pace = new Pace(() => seen.push(pace.level))
  const run = (ms: number, times = 1) => {
    for (let frame = 0; frame < 50 * times; frame++) pace.note(ms)
    return pace.level
  }
  return { run, seen }
}

test('a fast screen keeps the full look', () => {
  const { run, seen } = start()
  expect(run(16, 40)).toBe(0)
  expect(seen).toEqual([])
})

test('a slow screen gets a smaller picture until it is fast enough', () => {
  const { run } = start()
  expect([40, 34, 28, 24, 19].map((ms) => run(ms))).toEqual([1, 2, 3, 4, 4])
})

test('the full look comes back when nothing helps, and nothing more is tried', () => {
  const { run, seen } = start()
  expect([40, 40, 40, 60, 60].map((ms) => run(ms))).toEqual([1, 2, 0, 0, 0])
  expect(seen).toEqual([1, 2, 0])
})

test('a step that no longer helps goes back to the last one that did', () => {
  const { run } = start()
  expect([40, 34, 28, 28, 28, 28].map((ms) => run(ms))).toEqual([1, 2, 3, 4, 2, 2])
})

test('a scene that gets heavy later starts from the level that was fast enough', () => {
  const { run } = start()
  expect([40, 19, 40, 19].map((ms) => run(ms))).toEqual([1, 1, 2, 2])
})

test('the sharp picture comes back step by step once the machine has time again', () => {
  const { run, seen } = start()
  expect([40, 34, 28].map((ms) => run(ms))).toEqual([1, 2, 3])
  expect(run(16.7, 5)).toBe(3)
  expect(run(16.7)).toBe(2)
  expect(run(16.7, 12)).toBe(0)
  expect(seen).toEqual([1, 2, 3, 2, 1, 0])
})

test('a try that is too much is taken back and repeated later and later', () => {
  const { run, seen } = start()
  expect([run(30), run(16.7, 6), run(24)]).toEqual([1, 0, 1])
  expect(run(16.7, 11)).toBe(1)
  expect([run(16.7), run(24)]).toEqual([0, 1])
  expect(run(16.7, 23)).toBe(1)
  expect(run(16.7)).toBe(0)
  expect(seen).toEqual([1, 0, 1, 0, 1, 0])
})

test('a try that is only just fast enough is taken back as well', () => {
  const { run } = start()
  expect([run(30), run(16.7, 6), run(19.5), run(16.7, 11), run(16.7)]).toEqual([1, 0, 1, 1, 0])
})

test('a try that has proved itself survives a slower moment', () => {
  const { run } = start()
  expect([run(30), run(16.7, 6), run(16.7, 6), run(19.5), run(16.7, 40)]).toEqual([1, 0, 0, 0, 0])
})

test('a try that never works is asked for less and less', () => {
  const { run, seen } = start()
  run(30)
  for (let turn = 0; turn < 2_000; turn++) run(seen.at(-1) === 0 ? 19.5 : 16.7)
  expect(seen.filter((level) => level === 0)).toHaveLength(8)
})

test('just fast enough is no reason to ask for more', () => {
  const { run } = start()
  expect([run(30), run(19.5, 60)]).toEqual([1, 1])
})

test('one unlucky moment does not stop the search', () => {
  const { run } = start()
  expect([40, 44, 26, 19].map((ms) => run(ms))).toEqual([1, 2, 3, 3])
})

test('after a long while a slow machine is asked again', () => {
  const { run } = start()
  expect(run(40, 3)).toBe(0)
  expect(run(40, 59)).toBe(0)
  expect([40, 30, 19].map((ms) => run(ms))).toEqual([1, 2, 2])
})

test('a machine that nothing helps is still asked now and then', () => {
  const { run, seen } = start()
  run(40, 3_000)
  expect(seen.filter((level) => level === 1)).toHaveLength(9)
})

test('one fast moment does not start the search again', () => {
  const { run, seen } = start()
  expect(run(40, 3)).toBe(0)
  for (let turn = 0; turn < 29; turn++) run(turn % 2 ? 40 : 16, 2)
  expect(seen).toEqual([1, 2, 0])
})

test('a machine that was too slow for everything recovers as well', () => {
  const { run } = start()
  expect([60, 50, 42, 36, 30, 26].map((ms) => run(ms))).toEqual([1, 2, 3, 4, 5, 5])
  expect(run(16.7, 6)).toBe(4)
})
