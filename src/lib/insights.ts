import { useQuery } from '@tanstack/react-query'
import type { ContractPick } from '@/bindings/ContractPick'
import type { FloatQuery } from '@/bindings/FloatQuery'
import type { PriceSource } from '@/bindings/PriceSource'
import type { SpecimenQuery } from '@/bindings/SpecimenQuery'
import { call } from './api'
import { usePriceSource } from './prices'

const MOST_NAMES = 300
const OFFERS_STAY_MS = 5 * 60_000
const SALES_STAY_MS = 60 * 60_000

export const useInsights = (names: string[]) => {
  const wanted = [...new Set(names)].slice(0, MOST_NAMES).sort()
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

export const useFloatOffers = (query: FloatQuery, enabled: boolean) =>
  useQuery({
    queryKey: ['float-offers', query],
    queryFn: () => call('float_offers', { query }),
    enabled,
    staleTime: OFFERS_STAY_MS,
    placeholderData: (previous) => (previous && enabled ? previous : undefined),
  })

export const useFloatSales = (name: string, enabled: boolean) =>
  useQuery({ queryKey: ['float-sales', name], queryFn: () => call('float_sales', { name }), enabled, staleTime: SALES_STAY_MS })

export const useBargains = () => useQuery({ queryKey: ['bargains'], queryFn: () => call('list_bargains') })

export const useSwaps = () => useQuery({ queryKey: ['swaps'], queryFn: () => call('swap_options') })

export const useContract = (picks: ContractPick[], prices: PriceSource) =>
  useQuery({
    queryKey: ['contract', prices, picks],
    queryFn: () => call('check_contract', { picks, prices }),
    enabled: picks.length > 0,
    placeholderData: (previous) => (picks.length ? previous : undefined),
  })

export const useBuildPlan = (name: string, enabled: boolean) =>
  useQuery({ queryKey: ['build-plan', name], queryFn: () => call('build_plan', { name }), enabled })

export const useTradeUpIdeas = (maxCostCents: number | null) => {
  const prices = usePriceSource()
  return useQuery({
    queryKey: ['trade-up-ideas', prices, maxCostCents],
    queryFn: () => call('find_trade_ups', { maxCostCents, prices }),
    placeholderData: (previous) => previous,
  })
}

export const useCases = (enabled = true) => {
  const prices = usePriceSource()
  return useQuery({ queryKey: ['cases', prices], queryFn: () => call('list_cases', { prices }), enabled, placeholderData: (previous) => previous })
}
