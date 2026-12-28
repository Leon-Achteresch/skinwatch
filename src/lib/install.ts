import { useSyncExternalStore } from 'react'
import { guessDeviceName } from '@/features/login/deviceName'
import { getPlatform, host } from './platform'

export interface Install {
  installed: boolean
  way: 'prompt' | 'ios' | 'safari' | null
  install: () => Promise<boolean>
}

interface InstallOffer extends Event {
  prompt: () => Promise<unknown>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const SAFARI = /Macintosh.* Version\/(\d+)\S* Safari\/\S+$/
const FIRST_SAFARI_WITH_DOCK = 17

let offer: InstallOffer | null = null
let justInstalled = false
const listeners = new Set<() => void>()

function change(next: InstallOffer | null, installed = justInstalled) {
  offer = next
  justInstalled = installed
  for (const listener of listeners) listener()
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  change(event as InstallOffer)
})
window.addEventListener('appinstalled', () => change(null, true))

const subscribe = (onChange: () => void) => {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}

export const runsInstalled = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

const isInstalled = () => justInstalled || runsInstalled()

function wayToInstall(): Install['way'] {
  if (getPlatform().native || isInstalled()) return null
  if (offer) return 'prompt'
  if (guessDeviceName().startsWith('iP')) return 'ios'
  return Number(SAFARI.exec(navigator.userAgent)?.[1]) >= FIRST_SAFARI_WITH_DOCK ? 'safari' : null
}

async function install() {
  const asked = offer
  if (!asked) return false
  await asked.prompt()
  const { outcome } = await asked.userChoice
  change(null)
  return outcome === 'accepted'
}

export function useInstall(): Install {
  const way = useSyncExternalStore(subscribe, wayToInstall)
  const installed = useSyncExternalStore(subscribe, isInstalled)
  return { installed, way, install }
}

export async function workOffline() {
  if (!import.meta.env.PROD || host !== 'http' || !navigator.serviceWorker) return
  await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const [assets, pages] = await Promise.all([caches.open('assets'), caches.open('pages')])
  const loaded = performance.getEntriesByType('resource').filter(({ name }) => name.startsWith(`${location.origin}/assets/`))
  await Promise.all(loaded.map(async ({ name }) => (await assets.match(name)) ?? assets.add(name)))
  const page = await fetch('/')
  const running = document.querySelector('script[type=module]')?.getAttribute('src')
  if (running && (await page.clone().text()).includes(running)) await pages.put('/', page)
}
