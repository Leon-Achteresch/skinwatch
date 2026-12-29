import type { InventoryItem } from '@/bindings/InventoryItem'
import type { ShownSticker } from '@/bindings/ShownSticker'
import type { SkinVariant } from '@/bindings/SkinVariant'
import type { SlotGroup } from '@/bindings/SlotGroup'
import { weaponsFor } from '@/features/loadout/slots'
import { pickVariant, possibleFloats, wearNamed, WEARS } from '@/lib/skins'

export const SPOTS = [
  { id: 'weapon', label: 'Waffe', group: 'rifle' },
  { id: 'knife', label: 'Messer', group: 'knife' },
  { id: 'gloves', label: 'Handschuhe', group: 'gloves' },
  { id: 'agent', label: 'Agent', group: 'agent' },
] as const satisfies { id: string; label: string; group: SlotGroup }[]

export type Spot = (typeof SPOTS)[number]['id']
export type Held = 'weapon' | 'knife'

export interface Piece {
  name: string
  float: number | null
  seed: number
  stickers?: ShownSticker[]
  nameTag?: string | null
}

export interface Outfit {
  held: Held
  pieces: Record<Spot, Piece>
}

export const MAX_SEED = 1000

export const pieceOf = (name: string, float: number | null = null, seed: number | null = null): Piece => ({ name, float, seed: seed ?? 1 })

export const ownPiece = ({ item, floatValue, paintSeed, stickers, nameTag }: InventoryItem): Piece => ({ ...pieceOf(item.name, floatValue, paintSeed), stickers, nameTag })

const SCRAPED = 0.5

export function decorOptions({ stickers = [], nameTag }: Pick<Piece, 'stickers' | 'nameTag'>): Record<string, string> {
  const placed = stickers.map(({ name, scraped, spot }, slot) => ({ name, ...(spot ?? { slot, x: 0, y: 0, rotation: 0, wear: scraped ? SCRAPED : 0 }) }))
  return { ...(placed.length > 0 && { stickers: JSON.stringify(placed) }), ...(nameTag && { nametag: nameTag }) }
}

export const START: Outfit = {
  held: 'weapon',
  pieces: {
    weapon: pieceOf('AK-47 | Redline (Field-Tested)'),
    knife: pieceOf('★ Butterfly Knife | Fade (Factory New)'),
    gloves: pieceOf('★ Driver Gloves | King Snake (Field-Tested)'),
    agent: pieceOf('Sir Bloody Miami Darryl | The Professionals'),
  },
}

const bothTeams = (group: SlotGroup) => [...new Set([...weaponsFor(group, 't'), ...weaponsFor(group, 'ct')])]

export const WEAPON_GROUPS = [
  { label: 'Gewehre', weapons: bothTeams('rifle') },
  { label: 'Pistolen', weapons: [...bothTeams('startPistol'), ...bothTeams('pistol')] },
  { label: 'Mid-Tier', weapons: [...bothTeams('midTier'), ...bothTeams('zeus')] },
]

export const spotOf = (category: string | null): Spot =>
  category === 'Messer' ? 'knife' : category === 'Handschuhe' ? 'gloves' : category === 'Agent' ? 'agent' : 'weapon'

type Limits = { minFloat: number; maxFloat: number }

const EVERY_FLOAT: Limits = { minFloat: 0, maxFloat: 1 }

export function floatOf({ name, float }: Piece, limits: Limits | null): number {
  if (float !== null) return float
  const wear = wearNamed(name.match(/\(([^()]+)\)$/)?.[1] ?? null) ?? WEARS[0]
  const possible = possibleFloats(wear, limits ?? EVERY_FLOAT)
  return possible ? possible.from + (possible.to - possible.from) / 4 : (limits ?? EVERY_FLOAT).minFloat
}

export function withFloat(piece: Piece, current: SkinVariant, variants: SkinVariant[], limits: Limits, wanted: number): Piece {
  const float = Math.min(Math.max(wanted, limits.minFloat), limits.maxFloat)
  const wear = WEARS.find(({ to }) => float < to) ?? WEARS.at(-1)!
  const variant = pickVariant(variants, current, { edition: current.edition, phase: current.phase, wear: wear.name })
  return { ...piece, float, name: variant?.item.name ?? piece.name }
}

export type Look = 'hand' | 'alone' | 'agent'

export interface Scene {
  name: string
  options: Record<string, string>
}

type Shown = Omit<Piece, 'float'> & { float: number }

const worn = (role: string, { name, float, seed }: Shown) => ({
  [role]: name,
  [`${role}_float`]: float.toFixed(3),
  [`${role}_seed`]: String(seed),
})

export function sceneOf(look: Look, held: Shown, gloves: Shown | null, agent: string | null): Scene {
  const decor = decorOptions(held)
  const hands = gloves ? worn('loadout_gloves', gloves) : {}
  const own = { float: held.float.toFixed(3), seed: String(held.seed), ...decor }
  if (look === 'alone') return { name: held.name, options: { ...own, view: 'orbit' } }
  if (look === 'hand') return { name: held.name, options: { ...own, view: 'fpv', ...(agent && { loadout_agent: agent }), ...hands } }
  return { name: agent ?? START.pieces.agent.name, options: { view: 'orbit', ...decor, ...worn('loadout_weapon', held), ...hands } }
}

const KEY = 'skinwatch.tryon'

const isSticker = (value: unknown): value is ShownSticker => typeof (value as ShownSticker | null)?.name === 'string'

function toPiece(value: unknown): Piece | null {
  if (typeof value !== 'object' || value === null) return null
  const { name, float, seed, stickers, nameTag } = value as Record<string, unknown>
  if (typeof name !== 'string' || !name) return null
  return {
    name,
    float: typeof float === 'number' && float >= 0 && float <= 1 ? float : null,
    seed: Number.isInteger(seed) && (seed as number) >= 0 && (seed as number) <= MAX_SEED ? (seed as number) : 1,
    ...(Array.isArray(stickers) && { stickers: stickers.filter(isSticker) }),
    ...(typeof nameTag === 'string' && { nameTag }),
  }
}

export function readOutfit(): Outfit {
  try {
    const { held, pieces } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { held?: unknown; pieces?: Record<string, unknown> }
    const known = SPOTS.map(({ id }) => [id, toPiece(pieces?.[id]) ?? START.pieces[id]])
    return { held: held === 'knife' ? 'knife' : 'weapon', pieces: Object.fromEntries(known) as Outfit['pieces'] }
  } catch {
    return START
  }
}

export function rememberOutfit(outfit: Outfit) {
  try {
    localStorage.setItem(KEY, JSON.stringify(outfit))
  } catch {
    return
  }
}
