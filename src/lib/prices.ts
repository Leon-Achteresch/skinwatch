import { useSyncExternalStore } from 'react'
import type { PriceSource } from '@/bindings/PriceSource'

const KEY = 'skinwatch.prices'
const listeners = new Set<() => void>()
const source = (): PriceSource => (localStorage.getItem(KEY) === 'markets' ? 'markets' : 'steam')

const notify = () => {
  for (const listener of listeners) listener()
}

export function setPriceSource(next: PriceSource) {
  if (next === 'steam') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, next)
  notify()
}

window.addEventListener('storage', notify)

export const usePriceSource = () =>
  useSyncExternalStore((onChange) => {
    listeners.add(onChange)
    return () => listeners.delete(onChange)
  }, source)
