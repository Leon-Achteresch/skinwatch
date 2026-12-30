import { expect, test } from 'vitest'
import { Pace } from './pace'

const start = () => {
  const seen: number[] = []
  const pace = new Pace(() => seen.push(pace.level))
  const run = (ms: number) => {
    for (let frame = 0; frame < 50; frame++) pace.note(ms)
    return pace.level
  }
  return { run, seen }
}

test('a fast screen keeps the full look', () => {
  const { run, seen } = start()
  for (let turn = 0; turn < 5; turn++) expect(run(16)).toBe(0)
  expect(seen).toEqual([])
})

test('a smaller picture is tried even when the extras made no difference', () => {
  const { run } = start()
  expect([40, 40, 30, 24, 17].map(run)).toEqual([1, 2, 3, 4, 4])
})

test('the full look comes back when nothing helps, and nothing more is tried', () => {
  const { run, seen } = start()
  expect([40, 40, 40, 60, 60].map(run)).toEqual([1, 2, 0, 0, 0])
  expect(seen).toEqual([1, 2, 0])
})

test('a step that no longer helps goes back to the last one that did', () => {
  const { run } = start()
  expect([40, 34, 28, 28, 28].map(run)).toEqual([1, 2, 3, 2, 2])
})

test('a scene that gets heavy later starts from the level that was fast enough', () => {
  const { run } = start()
  expect([40, 17, 40, 17].map(run)).toEqual([1, 1, 2, 2])
})
