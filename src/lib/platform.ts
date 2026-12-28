import { isTauri } from '@tauri-apps/api/core'
import { useSyncExternalStore } from 'react'

const query = new URLSearchParams(location.search)

export const host = isTauri() ? 'tauri' : import.meta.env.DEV && !query.has('http') ? 'mock' : 'http'
export const DEFAULT_SERVER: string = import.meta.env.VITE_SKINWATCH_SERVER ?? ''
export const modKey = /Mac/.test(navigator.userAgent) ? '⌘' : 'Strg'
export const shortcut = (key: string) => (modKey === '⌘' ? `⌘${key}` : `Strg ${key}`)

export interface ConnectionStatus {
  device: 'mac' | 'windows' | 'linux' | 'ios' | 'android' | 'browser'
  mode: 'remote' | 'none'
  online: boolean
}

const describe = ({ device, mode, online }: ConnectionStatus) => ({
  device,
  mode,
  online,
  offlineSince: null as number | null,
  native: device !== 'browser',
  desktop: device === 'mac' || device === 'windows' || device === 'linux',
})

let current = describe({ device: host === 'http' ? 'browser' : 'mac', mode: 'remote', online: true })
const listeners = new Set<() => void>()

function update(next: typeof current) {
  current = next
  for (const listener of listeners) listener()
}

export const getPlatform = () => current

const SHORT_DROP_MS = 2_000
let drop: ReturnType<typeof setTimeout> | undefined

function stopWaiting() {
  clearTimeout(drop)
  drop = undefined
}

export function setOnline(online: boolean) {
  if (online) {
    stopWaiting()
    if (!current.online) update({ ...current, online, offlineSince: null })
  } else if (current.online && !drop) {
    const offlineSince = Date.now()
    drop = setTimeout(() => {
      drop = undefined
      update({ ...current, online, offlineSince })
    }, SHORT_DROP_MS)
  }
}

export function setConnection(status: ConnectionStatus) {
  stopWaiting()
  update(describe({ ...status, online: true }))
  setOnline(status.online)
}

export const usePlatform = () =>
  useSyncExternalStore((onChange) => {
    listeners.add(onChange)
    return () => listeners.delete(onChange)
  }, getPlatform)
