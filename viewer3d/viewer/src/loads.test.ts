import { expect, it, vi } from 'vitest'
import { newestOnly, type Request, Unknown } from './loads'

const wish = (name: string): Request => ({ id: name, name, options: {} })

it('zeigt und meldet nur den neuesten Auftrag, auch wenn ein älterer später fertig wird', async () => {
  const plans = new Map<string, (plan: string) => void>()
  const show = vi.fn(async () => {})
  const send = vi.fn()
  const load = newestOnly(({ name }) => new Promise<string>((resolve) => plans.set(name, resolve)), show, send)
  const old = load(wish('Asiimov'))
  const newest = load(wish('Redline'))
  plans.get('Redline')!('Redline')
  await newest
  plans.get('Asiimov')!('Asiimov')
  await old
  expect(show.mock.calls).toEqual([['Redline']])
  expect(send.mock.calls).toEqual([[{ type: 'cs3d:loaded', id: 'Redline' }]])
})

it('unterscheidet unbekannte Namen von fehlenden Dateien', async () => {
  const send = vi.fn()
  await newestOnly(async () => { throw new Unknown('x') }, async () => {}, send)(wish('a'))
  await newestOnly(async () => 1, async () => { throw new Error('weg') }, send)(wish('b'))
  expect(send.mock.calls.map(([{ id, code }]) => [id, code])).toEqual([['a', 'unknown'], ['b', 'files']])
})
