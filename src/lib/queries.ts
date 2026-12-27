import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { PlanOptions } from '@/bindings/PlanOptions'
import { call, type Commands, errorCode, on } from './api'
import type { PhonePairing } from './phone'
import { host, setOnline } from './platform'

const ANY_ITEM = 'ak-47'

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  })

export const useAppState = () => useQuery({ queryKey: ['state'], queryFn: () => call('get_state') })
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
export const useComparison = (name: string | null, quantity = 1) =>
  useQuery({
    queryKey: ['comparison', name, quantity],
    queryFn: () => call('compare_item', { name: name!, quantity }),
    enabled: name !== null,
  })
export const useHistory = (name: string, days: number) =>
  useQuery({ queryKey: ['history', name, days], queryFn: () => call('item_history', { name, days }) })
export const useSearch = (query: string) =>
  useQuery({
    queryKey: ['search', query],
    queryFn: async () => {
      const items = await call('search_items', { query, limit: 30 })
      if (items.length) return items
      const [anyItem] = await call('search_items', { query: ANY_ITEM, limit: 1 })
      return anyItem ? items : null
    },
    refetchInterval: ({ state }) => state.data === null && 2_000,
    enabled: query.trim().length >= 2,
    placeholderData: (previous) => previous,
  })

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
  refresh_inventory: ['inventory'],
  import_inventory: ['inventory'],
  steam_login: ['state', 'inventory'],
  steam_set_profile: ['state', 'inventory'],
  steam_logout: ['state', 'inventory'],
  set_market_enabled: ['state', 'plan', 'comparison', 'inventory'],
  set_market_key: ['state'],
  set_market_fees: ['state', 'plan', 'comparison', 'inventory'],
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
        invalidate('plan', 'comparison', 'history', 'search')
        void client.invalidateQueries({ queryKey: ['inventory'], predicate: ({ state }) => state.status !== 'error' })
      }),
      on('inventory-updated', () => invalidate('inventory')),
      on('entries-updated', () => invalidate('entries', 'plan')),
      on('alert', () => invalidate('alerts', 'state')),
    ]
    return () => {
      for (const subscription of subscriptions) void subscription.then((stop) => stop())
    }
  }, [client])
}
