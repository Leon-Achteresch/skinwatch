import { useQuery } from '@tanstack/react-query'
import type { ContractPick } from '@/bindings/ContractPick'
import type { SpecimenQuery } from '@/bindings/SpecimenQuery'
import { call } from './api'

const MOST_NAMES = 300

export const useInsights = (names: string[]) => {
  const wanted = [...new Set(names)].sort().slice(0, MOST_NAMES)
  return useQuery({
    queryKey: ['insights', wanted],
    queryFn: () => call('skin_insights', { names: wanted }),
    enabled: wanted.length > 0,
    placeholderData: (previous) => previous,
  })
}

export const useInsight = (name: string) =>
  useQuery({
    queryKey: ['insights', [name]],
    queryFn: () => call('skin_insights', { names: [name] }),
    select: ([insight]) => insight,
  })

export const useSpecimen = (query: SpecimenQuery, enabled = true) =>
  useQuery({
    queryKey: ['specimen', query],
    queryFn: () => call('specimen', { query }),
    enabled,
    placeholderData: (previous) => previous,
  })

export const useBargains = () => useQuery({ queryKey: ['bargains'], queryFn: () => call('list_bargains') })

export const useSwaps = () => useQuery({ queryKey: ['swaps'], queryFn: () => call('swap_options') })

export const useContract = (picks: ContractPick[]) =>
  useQuery({
    queryKey: ['contract', picks],
    queryFn: () => call('check_contract', { picks }),
    enabled: picks.length > 0,
    placeholderData: (previous) => (picks.length ? previous : undefined),
  })

export const useBuildPlan = (name: string, enabled: boolean) =>
  useQuery({ queryKey: ['build-plan', name], queryFn: () => call('build_plan', { name }), enabled })

export const useTradeUpIdeas = (maxCostCents: number | null) =>
  useQuery({
    queryKey: ['trade-up-ideas', maxCostCents],
    queryFn: () => call('find_trade_ups', { maxCostCents }),
    placeholderData: (previous) => previous,
  })

export const useCaseValues = () => useQuery({ queryKey: ['case-values'], queryFn: () => call('case_values') })
