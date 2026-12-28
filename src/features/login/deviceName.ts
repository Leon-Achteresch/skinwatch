import { getPlatform } from '@/lib/platform'

export function guessDeviceName(): string {
  const { userAgent, maxTouchPoints } = navigator
  const { device } = getPlatform()
  if (device === 'mac') return 'Mac'
  if (device === 'windows') return 'Windows-PC'
  if (device === 'linux') return 'Linux-PC'
  if (/iPhone|iPod/.test(userAgent)) return 'iPhone'
  if (userAgent.includes('iPad') || (userAgent.includes('Macintosh') && maxTouchPoints > 1)) return 'iPad'
  if (userAgent.includes('Android')) return userAgent.includes('Mobile') ? 'Android-Handy' : 'Android-Tablet'
  return device === 'ios' ? 'iPhone' : 'Browser'
}
