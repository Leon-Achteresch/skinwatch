const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' })
const signedEuro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', signDisplay: 'exceptZero' })
const percent = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 })
const count = new Intl.NumberFormat('de-DE')
const relative = new Intl.RelativeTimeFormat('de-DE', { numeric: 'auto' })

export const formatMoney = (cents: number) => euro.format(cents / 100)
export const formatPayout = (cents: number) => (cents === 0 ? 'unter 1 Cent' : formatMoney(cents))
const roundEuro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
export const formatRoundMoney = (cents: number) => (cents >= 10_000 ? roundEuro : euro).format(cents / 100)
export const formatSignedMoney = (cents: number) => signedEuro.format(cents / 100)
export const formatBps = (bps: number) => `${percent.format(bps / 100)} %`
export const formatCount = (value: number) => count.format(value)
const trend = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })
export const formatTrend = (bps: number) => trend.format(bps / 10_000)
const share = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 1 })
export const formatShare = (value: number) => share.format(value)
const dollar = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD' })
export const formatDollar = (cents: number) => dollar.format(cents / 100)

export function parseMoney(input: string): number | null {
  const cleaned = input.replace(/[\s€]/g, '')
  if (!cleaned) return null
  const hasThousands = /^[1-9]\d{0,2}(\.\d{3})+(,\d*)?$/.test(cleaned)
  const [, whole, decimals = ''] = /^(\d+)(?:[.,](\d{0,2}))?$/.exec(hasThousands ? cleaned.replaceAll('.', '') : cleaned) ?? []
  if (!whole) return Number.NaN
  return Number(whole) * 100 + Number(decimals.padEnd(2, '0'))
}

export function formatAgo(at: number, now = Date.now()): string {
  const seconds = Math.round((at - now) / 1000)
  if (Math.abs(seconds) < 60) return 'gerade eben'
  const minutes = Math.round(seconds / 60)
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return relative.format(hours, 'hour')
  return relative.format(Math.round(hours / 24), 'day')
}

const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })
const dayAndClock = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export function formatSince(at: number, now = Date.now()): string {
  const today = new Date(at).toDateString() === new Date(now).toDateString()
  return `seit ${(today ? clock : dayAndClock).format(at)}`
}

const WEAR = /\s\((Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\)$/
const WEAR_SHORT: Record<string, string> = {
  'Factory New': 'FN',
  'Minimal Wear': 'MW',
  'Field-Tested': 'FT',
  'Well-Worn': 'WW',
  'Battle-Scarred': 'BS',
}

export function splitName(name: string): { title: string; subtitle: string | null; wear: string | null } {
  const wear = name.match(WEAR)?.[1]
  const base = name.replace(WEAR, '')
  const [first, ...rest] = base.split(' | ')
  if (!rest.length) return { title: base, subtitle: base.startsWith('★') ? 'Messer, ohne Lackierung' : null, wear: wear ? WEAR_SHORT[wear]! : null }
  return { title: rest.join(' | '), subtitle: first!, wear: wear ? WEAR_SHORT[wear]! : null }
}
