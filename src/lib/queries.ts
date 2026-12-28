import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import type { PlanOptions } from '@/bindings/PlanOptions'
import type { SlotGroup } from '@/bindings/SlotGroup'
import { call, type Commands, errorCode, on } from './api'
import { acceptAnyPhase } from './labels'
import type { PhonePairing } from './phone'
import { host, setOnline } from './platform'

const ANY_ITEM = 'ak-47'
const SEARCH_LIMIT = 30

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  })

export const useAppState = () => useQuery({ queryKey: ['state'], queryFn: () => call('get_state') })
export function useMarketIds(): ReadonlyMap<string, string> {
  const markets = useAppState().data?.markets
  return useMemo(() => new Map(markets?.map(({ info }) => [info.name, info.id])), [markets])
}
export const useEntries = () => useQuery({ queryKey: ['entries'], queryFn: () => call('list_entries') })
export const useInventory = (enabled = true) =>
  useQuery({
    queryKey: ['inventory'],
    queryFn: async () => {
      const inventory = await call('get_inventory')
      return inventory.fetchedAt === null ? call('refresh_inventory') : inventory
    },
    enabled,
    retry: (count, error) => errorCode(error) === 'busy' && count < 30,
    retryDelay: 1_500,
  })
export const useStoredInventory = () =>
  useQuery({ queryKey: ['inventory', 'stored'], queryFn: () => call('get_inventory') })
export const useAlerts = () => useQuery({ queryKey: ['alerts'], queryFn: () => call('list_alerts') })
export const usePlan = (options: PlanOptions) =>
  useQuery({
    queryKey: ['plan', options],
    queryFn: () => call('compute_plan', { options }),
    placeholderData: (previous) => previous,
  })
export const useLoadouts = () => useQuery({ queryKey: ['loadouts'], queryFn: () => call('list_loadouts') })
export const useLoadoutOptions = (group: SlotGroup, weapon: string | null) =>
  useQuery({ queryKey: ['loadout-options', group, weapon], queryFn: () => call('loadout_options', { group, weapon }) })
export const useComparison = (name: string | null, quantity = 1) =>
  useQuery({
    queryKey: ['comparison', name, quantity],
    queryFn: () => call('compare_item', { name: name!, quantity }),
    select: acceptAnyPhase,
    enabled: name !== null,
  })
export const useHistory = (name: string, days: number) =>
  useQuery({ queryKey: ['history', name, days], queryFn: () => call('item_history', { name, days }) })
export const useSkin = (name: string) =>
  useQuery({
    queryKey: ['skin', name],
    queryFn: () => call('get_skin', { name }),
    placeholderData: (previous) => previous,
  })

type SearchCommand = 'search_items' | 'search_skins'

const search = <K extends SearchCommand>(command: K, query: string) =>
  (call as (name: K, args: Commands[K]['args']) => Promise<Commands[K]['result']>)(command, { query, limit: SEARCH_LIMIT })

const useSearchWith = <K extends SearchCommand>(command: K, query: string) =>
  useQuery({
    queryKey: ['search', command, query],
    queryFn: async (): Promise<Commands[K]['result'] | null> => {
      const found: Commands[K]['result'] = await search(command, query)
      if (found.length) return found
      const [anyItem] = await call('search_items', { query: ANY_ITEM, limit: 1 })
      return anyItem ? found : null
    },
    refetchInterval: ({ state }) => state.data === null && 2_000,
    enabled: query.trim().length >= 2,
    placeholderData: (previous) => previous,
  })

export const useSearch = (query: string) => useSearchWith('search_items', query)
export const useSkinSearch = (query: string) => useSearchWith('search_skins', query)

export const usePhone = (pairing: PhonePairing | undefined, knownIds: string[]) =>
  useQuery({
    queryKey: ['phone'],
    queryFn: () => call('phone_status'),
    refetchInterval: ({ state }) =>
      pairing && Date.now() < pairing.expiresAt && state.data?.devices.every(({ id }) => knownIds.includes(id)) ? 2_000 : false,
  })

const RELOADS_ONLY_ON_SUCCESS: (keyof Commands)[] = ['refresh_inventory', 'import_inventory']
const AFFECTED: Partial<Record<keyof Commands, string[]>> = {
  add_entry: ['entries', 'plan'],
  update_entry: ['entries', 'plan'],
  remove_entry: ['entries', 'plan', 'alerts'],
  save_loadout: ['loadouts'],
  remove_loadout: ['loadouts'],
  refresh_inventory: ['inventory'],
  import_inventory: ['inventory'],
  steam_login: ['state', 'inventory'],
  steam_set_profile: ['state', 'inventory'],
  steam_logout: ['state', 'inventory'],
  set_market_enabled: ['state', 'plan', 'comparison', 'inventory', 'skin', 'search', 'loadouts', 'loadout-options'],
  set_market_key: ['state'],
  set_market_fees: ['state', 'plan', 'comparison', 'inventory', 'skin', 'search', 'loadouts', 'loadout-options'],
  update_settings: ['state'],
  mark_alerts_seen: ['state', 'alerts'],
  phone_set_enabled: ['phone'],
  phone_revoke: ['phone'],
}

export function useCommand<K extends keyof Commands>(name: K) {
  const client = useQueryClient()
  return useMutation<Commands[K]['result'], unknown, Commands[K]['args']>({
    mutationFn: (args) => (call as (name: K, args?: unknown) => Promise<Commands[K]['result']>)(name, args),
    onSettled: (_, error) => {
      if (error && RELOADS_ONLY_ON_SUCCESS.includes(name)) return
      return Promise.all((AFFECTED[name] ?? []).map((key) => client.invalidateQueries({ queryKey: [key] })))
    },
  })
}

export function useReconnect() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => call('get_state'),
    onSuccess: () => {
      setOnline(true)
      return client.invalidateQueries()
    },
  })
}

export function useLiveUpdates() {
  const client = useQueryClient()
  useEffect(() => {
    const invalidate = (...keys: string[]) => {
      for (const key of keys) void client.invalidateQueries({ queryKey: [key] })
    }
    const connection = on('connection', (online) => {
      setOnline(online)
      if (online) void client.invalidateQueries()
    })
    if (host !== 'http') {
      void connection.then(() => call('connection_status')).then(({ online }) => setOnline(online), () => undefined)
    }
    const subscriptions = [
      connection,
      on('state-changed', (state) => client.setQueryData(['state'], state)),
      on('prices-updated', () => {
        invalidate('plan', 'comparison', 'history', 'search', 'skin', 'loadouts', 'loadout-options')
        void client.invalidateQueries({ queryKey: ['inventory'], predicate: ({ state }) => state.status !== 'error' })
      }),
      on('inventory-updated', () => invalidate('inventory')),
      on('entries-updated', () => invalidate('entries', 'plan')),
      on('loadouts-updated', () => invalidate('loadouts')),
      on('alert', () => invalidate('alerts', 'state')),
    ]
    return () => {
      for (const subscription of subscriptions) void subscription.then((stop) => stop())
    }
  }, [client])
}
