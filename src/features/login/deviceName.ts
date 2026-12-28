import { getPlatform } from '@/lib/platform'

const BROWSERS = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
] as const
const SYSTEMS = [
  [/Macintosh/, 'Mac'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'Chromebook'],
  [/Linux/, 'Linux'],
] as const

export function guessDeviceName(): string {
  const { userAgent, maxTouchPoints } = navigator
  const { device } = getPlatform()
  if (device === 'mac') return 'Mac'
  if (device === 'windows') return 'Windows-PC'
  if (device === 'linux') return 'Linux-PC'
  if (/iPhone|iPod/.test(userAgent)) return 'iPhone'
  if (userAgent.includes('iPad') || (userAgent.includes('Macintosh') && maxTouchPoints > 1)) return 'iPad'
  if (userAgent.includes('Android')) return userAgent.includes('Mobile') ? 'Android-Handy' : 'Android-Tablet'
  if (device === 'ios') return 'iPhone'
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Browser'
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1]
  return system ? `${browser} auf ${system}` : browser
}
