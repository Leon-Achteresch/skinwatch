import { getPlatform } from '@/lib/platform'
import { parseUrl } from '@/lib/url'

const CODE = /#pair=([^&\s]+)/

export const readCode = (input: string) => CODE.exec(input)?.[1] ?? input.trim()

export function takePairingCode(): string | null {
  const code = CODE.exec(location.hash)?.[1] ?? null
  if (code) history.replaceState(null, '', location.pathname + location.search)
  return code
}

export const appLink = (code: string) => `skinwatch://pair?link=${encodeURIComponent(`${location.origin}/#pair=${code}`)}`

export function serverOf(link: string): string | null {
  const url = parseUrl(link)
  if (!url) return null
  if (url.protocol === 'skinwatch:') return serverOf(url.searchParams.get('link') ?? '')
  return /^https?:$/.test(url.protocol) && CODE.test(url.hash) ? url.host : null
}

export const isApplePhone = () => /iPhone|iPod/.test(navigator.userAgent)

export function guessDeviceName(): string {
  const { userAgent, maxTouchPoints } = navigator
  const { device } = getPlatform()
  if (device === 'mac') return 'Mac'
  if (device === 'windows') return 'Windows-PC'
  if (device === 'linux') return 'Linux-PC'
  if (isApplePhone()) return 'iPhone'
  if (userAgent.includes('iPad') || (userAgent.includes('Macintosh') && maxTouchPoints > 1)) return 'iPad'
  if (userAgent.includes('Android')) return userAgent.includes('Mobile') ? 'Android-Handy' : 'Android-Tablet'
  return device === 'ios' ? 'iPhone' : 'Browser'
}
