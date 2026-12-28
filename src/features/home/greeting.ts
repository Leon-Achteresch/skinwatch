export function greeting(now = new Date()): string {
  const hour = now.getHours()
  if (hour < 5) return 'Noch wach'
  if (hour < 11) return 'Guten Morgen'
  return hour < 18 ? 'Hallo' : 'Guten Abend'
}
