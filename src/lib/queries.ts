import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import type { WornSkin } from '@/bindings/WornSkin'
import type { AppState } from '@/bindings/AppState'
import type { PlanOptions } from '@/bindings/PlanOptions'
import type { SiteWish } from '@/bindings/SiteWish'
import type { SlotGroup } from '@/bindings/SlotGroup'
import { call, type Commands, errorCode, type Events, type MatchWish, on } from './api'
import { acceptAnyPhase } from './labels'
import { getPlatform, host, setOnline } from './platform'
import { usePriceSource } from './prices'

const ANY_ITEM = 'ak-47'
const SEARCH_LIMIT = 30
const OLD_INVENTORY_MS = 6 * 3_600_000

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  })

export const useAppState = () => useQuery({ queryKey: ['state'], queryFn: () => call('get_state') })
export const belongsToOwner = (state?: AppState) => state !== undefined && state.isOwner !== false
export function useRegistered(): ReadonlySet<string> {
  const markets = useAppState().data?.markets
  return useMemo(() => new Set(markets?.filter(({ registered }) => registered).map(({ info }) => info.id)), [markets])
}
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
export const useFreshInventory = (enabled: boolean) =>
  useQuery({
    queryKey: ['fresh-inventory'],
    queryFn: async () => {
      const { fetchedAt } = await call('get_inventory')
      if (fetchedAt !== null && Date.now() - fetchedAt > OLD_INVENTORY_MS) await call('refresh_inventory').catch(() => null)
      return null
    },
    enabled,
    staleTime: 15 * 60_000,
    refetchOnWindowFocus: true,
  })
export const useDepot = (enabled = true) => useQuery({ queryKey: ['depot'], queryFn: () => call('get_depot'), enabled })
export const useAlerts = () => useQuery({ queryKey: ['alerts'], queryFn: () => call('list_alerts') })
export const useNotices = () => useQuery({ queryKey: ['notices'], queryFn: () => call('list_notices') })
export const usePlan = (options: PlanOptions, enabled = true) =>
  useQuery({
    queryKey: ['plan', options],
    queryFn: () => call('compute_plan', { options }),
    placeholderData: (previous) => previous,
    enabled,
  })
export const useLoadouts = () => useQuery({ queryKey: ['loadouts'], queryFn: () => call('list_loadouts') })
export const useLooks = () => useQuery({ queryKey: ['looks'], queryFn: () => call('list_looks') })
export const useMatches = (wish: MatchWish, enabled: boolean) =>
  useQuery({ queryKey: ['matches', wish], queryFn: () => call('match_skins', { wish }), placeholderData: (previous) => previous, enabled })
const GAMES = ['games', 'game', 'training', 'map-study']
export const useGames = () => useQuery({ queryKey: ['games'], queryFn: () => call('list_matches') })
export const useMatchLoading = () => useQuery({ queryKey: ['match-loading'], queryFn: () => call('match_loading') })
export const useSteamGames = (enabled: boolean) =>
  useQuery({ queryKey: ['steam-games'], queryFn: () => call('load_steam_matches', { ask: false }), enabled: enabled && getPlatform().desktop })
export const useSteamProgress = () => useQuery<Events['steam-matches']>({ queryKey: ['steam-progress'], queryFn: () => null, enabled: false, initialData: null, gcTime: Infinity }).data
export const useGame = (id: string) => useQuery({ queryKey: ['game', id], queryFn: () => call('get_match', { id }) })
export const useReplay = (id: string) =>
  useQuery({ queryKey: ['replay', id], queryFn: () => call('get_replay', { id }), staleTime: Infinity, gcTime: 60_000 })
export const useWornSkins = (id: string, skins: readonly WornSkin[]) =>
  useQuery({ queryKey: ['worn-skins', id], queryFn: () => call('worn_skins', { skins: skins.map(({ weapon, paint, wear }) => ({ weapon, paint, wear })) }), enabled: skins.length > 0, staleTime: Infinity, gcTime: 60_000, retry: false })
export const useTraining = (map: string | null) =>
  useQuery({ queryKey: ['training', map], queryFn: () => call('get_training', { map }), placeholderData: (previous) => previous })
export const useMapStudy = (map: string) =>
  useQuery({ queryKey: ['map-study', map], queryFn: () => call('study_map', { map }), placeholderData: (previous) => previous })
export const usePros = () => useQuery({ queryKey: ['pros'], queryFn: () => call('pro_values'), staleTime: Infinity })
export const useKnowledge = () => useQuery({ queryKey: ['knowledge'], queryFn: () => call('match_knowledge'), staleTime: Infinity })
export const useSiteDeals = (buy: SiteWish[], sell: SiteWish[], instantOnly: boolean, enabled: boolean) =>
  useQuery({
    queryKey: ['one-site', buy, sell, instantOnly],
    queryFn: () => call('one_site_deals', { buy, sell, instantOnly }),
    placeholderData: (previous) => previous,
    enabled: enabled && buy.length + sell.length > 0,
  })
export const useTradeUps = () => {
  const prices = usePriceSource()
  return useQuery({ queryKey: ['trade-ups', prices], queryFn: () => call('list_trade_ups', { prices }), placeholderData: (previous) => previous })
}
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

export const useAccount = () => useQuery({ queryKey: ['account'], queryFn: () => call('get_account') })
export const useProfile = () => useQuery({ queryKey: ['profile'], queryFn: () => call('get_profile') })
export const useLegal = () => useQuery({ queryKey: ['legal'], queryFn: () => call('get_legal') })
export const useService = () => useQuery({ queryKey: ['service'], queryFn: () => call('service_status') })

export const useUpdate = () => useQuery({ queryKey: ['update'], queryFn: () => call('update_status'), enabled: getPlatform().desktop })

const PRICED = ['depot', 'plan', 'comparison', 'skin', 'search', 'loadouts', 'loadout-options', 'trade-ups', 'trade-up-ideas', 'insights', 'specimen', 'bargains', 'swaps', 'contract', 'build-plan', 'cases', 'looks', 'matches', 'one-site']
const LISTED = ['entries', 'plan', 'bargains', 'swaps']
const OWNED = ['inventory', 'depot', 'insights', 'cases', 'looks']
const RELOADS_ONLY_ON_SUCCESS: (keyof Commands)[] = ['refresh_inventory', 'import_inventory', 'load_own_inventory']
const AFFECTED: Partial<Record<keyof Commands, string[]>> = {
  add_entry: LISTED,
  update_entry: LISTED,
  remove_entry: [...LISTED, 'alerts'],
  save_loadout: ['loadouts'],
  remove_loadout: ['loadouts'],
  answer_look: ['looks'],
  remove_look: ['looks'],
  save_match: GAMES,
  remove_match: GAMES,
  set_match_player: GAMES,
  load_steam_matches: GAMES,
  stop_match_loading: ['match-loading'],
  save_trade_up: ['trade-ups'],
  remove_trade_up: ['trade-ups'],
  refresh_inventory: OWNED,
  import_inventory: OWNED,
  load_own_inventory: OWNED,
  set_purchase: ['inventory', 'depot'],
  settle_purchase: ['depot'],
  steam_login: ['state', 'match-loading', ...OWNED],
  steam_set_profile: ['state', 'match-loading', ...OWNED],
  steam_logout: ['state', 'match-loading', ...OWNED],
  set_market_enabled: ['state', 'inventory', ...PRICED],
  set_market_registered: ['state', 'plan', 'one-site'],
  set_market_key: ['state', 'float-offers'],
  set_market_fees: ['state', 'inventory', ...PRICED],
  update_settings: ['state'],
  mark_alerts_seen: ['state', 'alerts', 'notices'],
  remove_device: ['account'],
  sign_out_others: ['account'],
  change_password: ['account'],
  change_email: ['account'],
  create_recovery_code: ['account'],
  push_subscribe: ['account'],
  push_unsubscribe: ['account'],
  save_profile: ['profile'],
  earn_badges: ['profile'],
  save_legal: ['legal'],
  service_set_active: ['service'],
  update_check: ['update'],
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
      on('state-changed', (state) => {
        const known = client.getQueryData<AppState>(['state'])
        client.setQueryData(['state'], state)
        if (known && state.unseenAlerts > known.unseenAlerts) invalidate('alerts', 'notices')
      }),
      on('prices-updated', () => {
        invalidate('history', ...PRICED)
        void client.invalidateQueries({ queryKey: ['inventory'], predicate: ({ state }) => state.status !== 'error' })
      }),
      on('inventory-updated', () => invalidate(...OWNED)),
      on('entries-updated', () => invalidate(...LISTED)),
      on('loadouts-updated', () => invalidate('loadouts')),
      on('looks-updated', () => invalidate('looks')),
      on('matches-updated', () => invalidate(...GAMES)),
      on('steam-matches', (progress) => client.setQueryData(['steam-progress'], progress)),
      on('match-loading', (loading) => client.setQueryData(['match-loading'], loading)),
      on('trade-ups-updated', () => invalidate('trade-ups')),
      on('profile-updated', () => invalidate('profile')),
      on('alert', () => invalidate('alerts', 'state')),
      on('notice', () => invalidate('notices', 'state')),
      on('service-changed', () => invalidate('service')),
      on('update-changed', () => invalidate('update')),
    ]
    return () => {
      for (const subscription of subscriptions) void subscription.then((stop) => stop())
    }
  }, [client])
}
