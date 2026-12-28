import { isTauri } from '@tauri-apps/api/core'
import { useSyncExternalStore } from 'react'

const query = new URLSearchParams(location.search)

export const host = isTauri() ? 'tauri' : import.meta.env.DEV && !query.has('http') ? 'mock' : 'http'
export const DEFAULT_SERVER: string = import.meta.env.VITE_SKINWATCH_SERVER ?? ''
export const modKey = /Mac/.test(navigator.userAgent) ? '⌘' : 'Strg'
export const shortcut = (key: string) => (modKey === '⌘' ? `⌘${key}` : `Strg ${key}`)

export interface ConnectionStatus {
  device: 'mac' | 'windows' | 'linux' | 'ios' | 'android' | 'browser'
  mode: 'local' | 'remote' | 'none'
  server: string | null
  online: boolean
}

const describe = (status: ConnectionStatus) => {
  const native = status.device !== 'browser'
  return {
    ...status,
    offlineSince: null as number | null,
    unpaired: false,
    native,
    desktop: native && status.device !== 'ios' && status.device !== 'android',
    local: status.mode === 'local',
    home: !native && status.server === null,
    serverName: status.server ?? 'deinem Computer',
  }
}

let current = describe(
  host === 'http'
    ? { device: 'browser', mode: 'remote', server: isSecureContext ? location.hostname : null, online: true }
    : { device: 'mac', mode: 'local', server: null, online: true },
)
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

export function setUnpaired(unpaired: boolean) {
  if (unpaired !== current.unpaired) update({ ...current, unpaired })
}

export const usePlatform = () =>
  useSyncExternalStore((onChange) => {
    listeners.add(onChange)
    return () => listeners.delete(onChange)
  }, getPlatform)
