import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Contract } from '@/bindings/Contract'
import type { ContractOutcome } from '@/bindings/ContractOutcome'

const byValue = (a: ContractOutcome, b: ContractOutcome) => (b.netCents ?? 0) - (a.netCents ?? 0)

export const outcomesOf = ({ outcomes }: Contract): CatalogItem[] => [...outcomes].sort(byValue).map(({ item }) => item)

export const bestOutcome = ({ outcomes }: Contract): ContractOutcome | undefined => [...outcomes].sort(byValue)[0]

export const isWorthIt = (contract: Contract | null) => (contract?.expectedCents ?? 0) > 0
