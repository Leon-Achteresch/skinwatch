import type { CatalogItem } from '@/bindings/CatalogItem'

const KEY = 'skinwatch.recent'
const LIMIT = 6

const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

function toItem(value: unknown): CatalogItem[] {
  if (typeof value !== 'object' || value === null) return []
  const { name, imageUrl, category, rarityColor } = value as Record<string, unknown>
  if (typeof name !== 'string' || !name) return []
  return [{ name, imageUrl: textOrNull(imageUrl), category: textOrNull(category), rarityColor: textOrNull(rarityColor) }]
}

export function readRecent(): CatalogItem[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(stored)) return []
    return [...new Map(stored.flatMap(toItem).map((item) => [item.name, item])).values()].slice(0, LIMIT)
  } catch {
    return []
  }
}

export function rememberItem(item: CatalogItem) {
  const items = [item, ...readRecent().filter(({ name }) => name !== item.name)].slice(0, LIMIT)
  try {
    localStorage.setItem(KEY, JSON.stringify(items))
  } catch {
    return
  }
}
