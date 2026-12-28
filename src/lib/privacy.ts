import { useSyncExternalStore } from 'react'

const KEY = 'skinwatch.private'
const listeners = new Set<() => void>()
const isPrivate = () => localStorage.getItem(KEY) === 'yes'

function apply() {
  document.documentElement.toggleAttribute('data-private', isPrivate())
  for (const listener of listeners) listener()
}

export function setPrivate(hides: boolean) {
  if (hides) localStorage.setItem(KEY, 'yes')
  else localStorage.removeItem(KEY)
  apply()
}

apply()
window.addEventListener('storage', apply)

export const usePrivate = () =>
  useSyncExternalStore((onChange) => {
    listeners.add(onChange)
    return () => listeners.delete(onChange)
  }, isPrivate)
