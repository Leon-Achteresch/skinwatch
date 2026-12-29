import type { Contract } from '@/bindings/Contract'
import type { ContractOutcome } from '@/bindings/ContractOutcome'
import type { ContractPick } from '@/bindings/ContractPick'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { splitName } from '@/lib/format'
import { groupBy } from '@/lib/group'

export const CONTRACT_SIZE = 10

export interface Slot extends ContractPick {
  id: number
}

let nextId = 0

export const slotOf = ({ name, floatValue, owned }: ContractPick): Slot => ({ name, floatValue, owned, id: nextId++ })

export const pickOf = ({ name, floatValue, owned }: Slot): ContractPick => ({ name, floatValue, owned })

export const fillUp = (slots: Slot[], pick: ContractPick, size: number): Slot[] => [
  ...slots,
  ...Array.from({ length: Math.max(0, size - slots.length) }, () => slotOf(pick)),
]

export const picksOf = ({ inputs }: Contract): ContractPick[] =>
  inputs.map(({ item, floatValue, floatKnown }) => ({ name: item.name, floatValue: floatKnown ? floatValue : null, owned: false }))

export const isWin = ({ netCents }: ContractOutcome, costCents: number | null) => netCents !== null && costCents !== null && netCents > costCents

export function titleOf(picks: { name: string }[]): string {
  const [first, ...others] = [...groupBy(picks, ({ name }) => name)].sort(([, a], [, b]) => b.length - a.length)
  if (!first) return ''
  const { title, subtitle, wear } = splitName(first[0])
  return `${first[1].length} × ${[subtitle, title, wear].filter(Boolean).join(' ')}${others.length ? ` und ${others.length} mehr` : ''}`.slice(0, 60)
}

export const isContractSkin = (name: string) => / \((Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\)$/.test(name) && !name.startsWith('★')

export function ownedPicks(items: InventoryItem[], selection: ReadonlyMap<string, number>): ContractPick[] {
  return items
    .flatMap(({ assetId, item, quantity, floatValue }) => {
      const amount = isContractSkin(item.name) ? Math.min(selection.get(assetId) ?? 0, quantity) : 0
      return Array.from({ length: amount }, () => ({ name: item.name, floatValue, owned: true }))
    })
    .slice(0, CONTRACT_SIZE)
}

export function worstCents({ outcomes, costCents }: Contract): number | null {
  const values = outcomes.flatMap(({ netCents }) => netCents ?? [])
  return costCents === null || !values.length || values.length < outcomes.length ? null : Math.min(...values) - costCents
}

export const chanceAfter = (chance: number, contracts: number) => 1 - (1 - chance) ** contracts

export function parseFloatInput(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'))
  return text.trim() === '' || !(value >= 0 && value <= 1) ? null : value
}
