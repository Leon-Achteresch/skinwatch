import { useSyncExternalStore } from 'react'
import { call } from './api'
import { host } from './platform'

export const THEMES = ['dark', 'light', 'system'] as const
export type Theme = (typeof THEMES)[number]

const KEY = 'skinwatch.theme'
const BACKGROUND = { dark: '#101012', light: '#f5f5f6' }
const listeners = new Set<() => void>()
const prefersLight = matchMedia('(prefers-color-scheme: light)')

const read = (): Theme => THEMES.find((theme) => theme === localStorage.getItem(KEY)) ?? 'dark'

function apply() {
  const theme = read()
  const shown = theme === 'system' ? (prefersLight.matches ? 'light' : 'dark') : theme
  document.documentElement.dataset.theme = shown
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BACKGROUND[shown])
  for (const listener of listeners) listener()
}

function tellDevice() {
  if (host === 'tauri') void call('set_theme', { theme: read() }).catch(() => undefined)
}

export function setTheme(theme: Theme) {
  localStorage.setItem(KEY, theme)
  apply()
  tellDevice()
}

export function followTheme() {
  apply()
  tellDevice()
  prefersLight.addEventListener('change', apply)
  window.addEventListener('storage', apply)
}

export const useTheme = () =>
  useSyncExternalStore((onChange) => {
    listeners.add(onChange)
    return () => listeners.delete(onChange)
  }, read)
