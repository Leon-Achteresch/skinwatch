import { QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { forgetLastKnown, keepLastKnown, showLastKnown } from './lastKnown'
import { createQueryClient } from './queries'

function start() {
  const client = createQueryClient()
  showLastKnown(client)
  const stop = keepLastKnown(client)
  return { client, stop }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

test('shows after a restart what was known last, but nothing that was only looked up', async () => {
  const first = start()
  first.client.setQueryData(['state'], { lastRefreshAt: 1 })
  first.client.setQueryData(['inventory'], { items: ['a'] })
  first.client.setQueryData(['search', 'search_items', 'ak'], ['b'])
  await vi.advanceTimersByTimeAsync(3_000)
  first.stop()

  const second = start()
  expect(second.client.getQueryData(['state'])).toEqual({ lastRefreshAt: 1 })
  expect(second.client.getQueryData(['inventory'])).toEqual({ items: ['a'] })
  expect(second.client.getQueryData(['search', 'search_items', 'ak'])).toBeUndefined()
})

test('keeps the last data over a failed reload and a long time without looking at it', async () => {
  start().client.setQueryData(['entries'], ['alt'])
  await vi.advanceTimersByTimeAsync(3_000)

  const { client } = start()
  const failing = new QueryObserver(client, { queryKey: ['entries'], queryFn: () => Promise.reject({ code: 'offline' }) })
  const leave = failing.subscribe(() => undefined)
  await failing.refetch()
  leave()
  await vi.advanceTimersByTimeAsync(3_600_000)
  client.setQueryData(['state'], { lastRefreshAt: 2 })
  await vi.advanceTimersByTimeAsync(3_000)
  expect(start().client.getQueryData(['entries'])).toEqual(['alt'])
})

test('keeps only the newest plan', async () => {
  const { client } = start()
  client.setQueryData(['plan', { deposit: true }], 'alt', { updatedAt: 1 })
  client.setQueryData(['plan', { deposit: false }], 'neu', { updatedAt: 2 })
  await vi.advanceTimersByTimeAsync(3_000)
  const again = start().client
  expect(again.getQueriesData({ queryKey: ['plan'] })).toEqual([[['plan', { deposit: false }], 'neu']])
})

test('starts empty with a broken or a forgotten store', async () => {
  localStorage.setItem('skinwatch.last', '{')
  expect(start().client.getQueryCache().getAll()).toEqual([])
  expect(localStorage).toHaveLength(0)

  start().client.setQueryData(['state'], {})
  await vi.advanceTimersByTimeAsync(3_000)
  expect(localStorage).toHaveLength(1)
  forgetLastKnown()
  expect(start().client.getQueryData(['state'])).toBeUndefined()
})
