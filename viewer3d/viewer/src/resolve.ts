import type { AgentEntry } from './lib/data/agents'
import { VANILLA, type CatalogIndex } from './lib/data/catalog'

export interface Choice {
  item: string
  kit: string
  stattrak: boolean
}

const MARKS = /^[★\s]*(?:(StatTrak™|Souvenir)\s+)?[★\s]*/u
const WEAR = /\s*\((?:Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\)\s*$/

const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export function skinFinder({ items, skins }: CatalogIndex) {
  const byName = new Map<string, Omit<Choice, 'stattrak'>>()
  const byIndex = new Map<string, Omit<Choice, 'stattrak'>>()
  for (const [item, { displayName, defindex, type }] of Object.entries(items)) {
    if (type !== 'Knife') continue
    byName.set(fold(displayName), { item, kit: VANILLA })
    byIndex.set(`${defindex}:0`, { item, kit: VANILLA })
  }
  for (const { item, kit, name, paintIndex } of skins) {
    const owner = items[item]!
    if (!owner || kit === VANILLA) continue
    byName.set(fold(`${owner.displayName} | ${name}`), { item, kit })
    byIndex.set(`${owner.defindex}:${paintIndex}`, { item, kit })
  }
  return {
    byName(name: string): Choice | null {
      const stattrak = MARKS.exec(name)?.[1] === 'StatTrak™'
      const key = fold(name.replace(MARKS, '').replace(WEAR, ''))
      const found = byName.get(key) ?? byName.get(`${key} phase 1`)
      return found ? { ...found, stattrak } : null
    },
    byIndex(defindex: number, paintIndex: number): Choice | null {
      const found = byIndex.get(`${defindex}:${paintIndex}`)
      return found ? { ...found, stattrak: false } : null
    },
  }
}

export function findAgent(agents: AgentEntry[], name: string): AgentEntry | null {
  const [key, short] = [fold(name), fold(name.split(' | ')[0]!)]
  return agents.find((agent) => fold(agent.name) === key) ?? agents.find((agent) => fold(agent.name.split(' | ')[0]!) === short) ?? null
}
