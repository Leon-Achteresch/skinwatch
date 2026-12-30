import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { AlertEvent } from '@/bindings/AlertEvent'
import type { AppState } from '@/bindings/AppState'
import type { Bargain } from '@/bindings/Bargain'
import type { BuildPlan } from '@/bindings/BuildPlan'
import type { CaseReturn } from '@/bindings/CaseReturn'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Comparison } from '@/bindings/Comparison'
import type { Contract } from '@/bindings/Contract'
import type { ContractPick } from '@/bindings/ContractPick'
import type { Depot } from '@/bindings/Depot'
import type { FeeProfile } from '@/bindings/FeeProfile'
import type { FloatPieces } from '@/bindings/FloatPieces'
import type { FloatQuery } from '@/bindings/FloatQuery'
import type { History } from '@/bindings/History'
import type { Inventory } from '@/bindings/Inventory'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutDraft } from '@/bindings/LoadoutDraft'
import type { LoadoutOption } from '@/bindings/LoadoutOption'
import type { Look } from '@/bindings/Look'
import type { LookAnswer } from '@/bindings/LookAnswer'
import type { LookDraft } from '@/bindings/LookDraft'
import type { MapStudy } from '@/bindings/MapStudy'
import type { MatchCard } from '@/bindings/MatchCard'
import type { MatchDetails } from '@/bindings/MatchDetails'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchReview } from '@/bindings/MatchReview'
import type { NewPurchase } from '@/bindings/NewPurchase'
import type { NewWatchEntry } from '@/bindings/NewWatchEntry'
import type { Notice } from '@/bindings/Notice'
import type { Plan } from '@/bindings/Plan'
import type { PlanOptions } from '@/bindings/PlanOptions'
import type { PriceSource } from '@/bindings/PriceSource'
import type { Profile } from '@/bindings/Profile'
import type { ProfileDraft } from '@/bindings/ProfileDraft'
import type { Pros } from '@/bindings/Pros'
import type { Settings } from '@/bindings/Settings'
import type { ShownSkin } from '@/bindings/ShownSkin'
import type { SiteDeal } from '@/bindings/SiteDeal'
import type { SiteWish } from '@/bindings/SiteWish'
import type { Skin } from '@/bindings/Skin'
import type { SkinHit } from '@/bindings/SkinHit'
import type { SkinInsight } from '@/bindings/SkinInsight'
import type { SkinMatch } from '@/bindings/SkinMatch'
import type { SlotGroup } from '@/bindings/SlotGroup'
import type { Specimen } from '@/bindings/Specimen'
import type { SpecimenQuery } from '@/bindings/SpecimenQuery'
import type { SteamAccount } from '@/bindings/SteamAccount'
import type { Swap } from '@/bindings/Swap'
import type { Topic } from '@/bindings/Topic'
import type { TradeUp } from '@/bindings/TradeUp'
import type { TradeUpDraft } from '@/bindings/TradeUpDraft'
import type { Training } from '@/bindings/Training'
import type { WatchEntry } from '@/bindings/WatchEntry'
import type { WornSkin } from '@/bindings/WornSkin'
import { createHttpBackend } from './http'
import { type ConnectionStatus, getPlatform, host, setConnection } from './platform'

export interface Login {
  server: string
  email: string
  password: string
  deviceName: string
}

export type Recover = Login & { code: string }

export interface CopiedLists {
  entries: number
  loadouts: number
  inventory: boolean
  missed: number
}

export interface MatchLoading {
  available: boolean
  active: boolean
  loading: boolean
  since: number | null
  lookedAt: number | null
  loaded: number
  problem: 'access' | 'steam' | null
  matches: number
  replays: number
}

export interface Device {
  id: string
  name: string
  createdAt: number
  lastSeenAt: number
  current: boolean
  push: boolean
  ai?: boolean
}

export interface Account {
  email: string | null
  url: string
  devices: Device[]
  selfService: boolean
  recoveryAt: number | null
}

export interface Legal {
  operator: string
  hosting: string
}

export type LegalPage = 'impressum' | 'datenschutz'

export interface PushTarget {
  endpoint: string
  p256dh: string
  auth: string
}

export interface ServiceStatus {
  available: boolean
  active: boolean
  deliveredAt: number | null
  markets: number
}

export interface UpdateStatus {
  checking: boolean
  failed: boolean
  ready: string | null
}

export interface MatchWish {
  group: SlotGroup
  weapon: string | null
  to: string[]
  colors: string[]
  maxCents: number | null
  limit: number
}

export interface MatchDraft {
  report: MatchReport
  replay: string | null
  playedAt: number | null
  reference: boolean
  title: string | null
}

export interface SteamMatches {
  found: number
  loaded: number
  failed: number
}

export interface Commands {
  get_state: { args: undefined; result: AppState }
  refresh_prices: { args: undefined; result: null }
  search_items: { args: { query: string; limit: number }; result: CatalogItem[] }
  search_skins: { args: { query: string; limit: number }; result: SkinHit[] }
  get_skin: { args: { name: string }; result: Skin }
  worn_skins: { args: { skins: WornSkin[] }; result: (ShownSkin | null)[] }
  open_item: { args: { name: string }; result: null }
  compare_item: { args: { name: string; quantity: number }; result: Comparison }
  item_history: { args: { name: string; days: number }; result: History }
  skin_insights: { args: { names: string[] }; result: SkinInsight[] }
  specimen: { args: { query: SpecimenQuery }; result: Specimen }
  float_offers: { args: { query: FloatQuery }; result: FloatPieces }
  float_sales: { args: { name: string }; result: FloatPieces }
  list_bargains: { args: undefined; result: Bargain[] }
  swap_options: { args: undefined; result: Swap[] }
  check_contract: { args: { picks: ContractPick[]; prices: PriceSource }; result: Contract }
  build_plan: { args: { name: string }; result: BuildPlan | null }
  list_cases: { args: { prices: PriceSource }; result: CaseReturn[] }
  list_entries: { args: undefined; result: WatchEntry[] }
  add_entry: { args: { entry: NewWatchEntry }; result: WatchEntry }
  update_entry: { args: { entry: WatchEntry }; result: WatchEntry }
  remove_entry: { args: { id: number }; result: null }
  compute_plan: { args: { options: PlanOptions }; result: Plan }
  list_loadouts: { args: undefined; result: Loadout[] }
  save_loadout: { args: { loadout: LoadoutDraft }; result: Loadout }
  remove_loadout: { args: { id: number }; result: null }
  match_skins: { args: { wish: MatchWish }; result: SkinMatch[] }
  one_site_deals: { args: { buy: SiteWish[]; sell: SiteWish[]; instantOnly: boolean }; result: SiteDeal[] }
  list_matches: { args: undefined; result: MatchCard[] }
  save_match: { args: { match: MatchDraft }; result: MatchCard }
  get_match: { args: { id: string }; result: MatchDetails }
  get_replay: { args: { id: string }; result: string }
  remove_match: { args: { id: string }; result: null }
  set_match_player: { args: { id: string; player: number | null }; result: MatchCard }
  get_training: { args: { map: string | null }; result: Training }
  save_match_review: { args: { id: string; review: MatchReview }; result: MatchCard }
  study_map: { args: { map: string }; result: MapStudy }
  pro_values: { args: undefined; result: Pros }
  match_knowledge: { args: undefined; result: Topic[] }
  load_steam_matches: { args: { ask: boolean }; result: SteamMatches }
  match_loading: { args: undefined; result: MatchLoading }
  start_match_loading: { args: { access: string; code: string; agreed: boolean }; result: MatchLoading }
  stop_match_loading: { args: undefined; result: MatchLoading }
  list_looks: { args: undefined; result: Look[] }
  save_look: { args: { look: LookDraft }; result: Look }
  answer_look: { args: { answer: LookAnswer }; result: Look }
  remove_look: { args: { id: number }; result: null }
  save_look_picture: { args: { id: number; version: number; weapon: string; picture: string }; result: null }
  look_picture: { args: { id: number; weapon: string }; result: string | null }
  loadout_options: { args: { group: SlotGroup; weapon: string | null }; result: LoadoutOption[] }
  list_trade_ups: { args: { prices: PriceSource }; result: TradeUp[] }
  save_trade_up: { args: { tradeUp: TradeUpDraft; prices: PriceSource }; result: TradeUp }
  remove_trade_up: { args: { id: number }; result: null }
  find_trade_ups: { args: { maxCostCents: number | null; prices: PriceSource }; result: Contract[] }
  get_inventory: { args: undefined; result: Inventory }
  refresh_inventory: { args: undefined; result: Inventory }
  import_inventory: { args: { json: string; complete?: boolean }; result: Inventory }
  load_own_inventory: { args: undefined; result: Inventory }
  open_inventory_page: { args: undefined; result: null }
  get_depot: { args: undefined; result: Depot }
  set_purchase: { args: { assetId: string; purchase: NewPurchase | null }; result: null }
  settle_purchase: { args: { id: number; soldCents: number | null }; result: null }
  steam_login: { args: undefined; result: SteamAccount }
  steam_cancel_login: { args: undefined; result: null }
  steam_set_profile: { args: { input: string }; result: SteamAccount }
  steam_logout: { args: undefined; result: null }
  set_market_enabled: { args: { id: string; enabled: boolean }; result: null }
  set_market_registered: { args: { id: string; registered: boolean }; result: null }
  set_market_key: { args: { id: string; key: string | null }; result: null }
  set_market_fees: { args: { id: string; fees: FeeProfile | null }; result: null }
  update_settings: { args: { settings: Settings }; result: Settings }
  list_alerts: { args: undefined; result: AlertEvent[] }
  list_notices: { args: undefined; result: Notice[] }
  mark_alerts_seen: { args: undefined; result: null }
  open_url: { args: { url: string }; result: null }
  show_main_window: { args: undefined; result: null }
  viewer_link: { args: undefined; result: { url: string } }
  get_account: { args: undefined; result: Account }
  remove_device: { args: { id: string }; result: Account }
  sign_out_others: { args: undefined; result: Account }
  create_ai_key: { args: { name: string }; result: { token: string; account: Account } }
  change_password: { args: { current: string; next: string; signOutOthers: boolean }; result: Account }
  change_email: { args: { password: string; email: string }; result: Account }
  create_recovery_code: { args: { password: string }; result: { code: string } }
  delete_account: { args: { password: string }; result: ConnectionStatus }
  export_account: { args: undefined; result: null }
  get_profile: { args: undefined; result: Profile }
  save_profile: { args: { profile: ProfileDraft }; result: Profile }
  earn_badges: { args: { ids: string[] }; result: Profile }
  get_legal: { args: undefined; result: Legal }
  save_legal: { args: { legal: Legal }; result: Legal }
  open_page: { args: { page: LegalPage; server?: string }; result: null }
  set_theme: { args: { theme: 'dark' | 'light' | 'system' }; result: null }
  push_key: { args: undefined; result: { key: string } }
  push_subscribe: { args: { target: PushTarget }; result: Account }
  push_unsubscribe: { args: undefined; result: Account }
  push_test: { args: undefined; result: null }
  service_status: { args: undefined; result: ServiceStatus }
  service_set_active: { args: { active: boolean }; result: ServiceStatus }
  update_status: { args: undefined; result: UpdateStatus | null }
  update_check: { args: undefined; result: UpdateStatus | null }
  update_restart: { args: undefined; result: null }
  connection_status: { args: undefined; result: ConnectionStatus }
  connection_login: { args: Login; result: ConnectionStatus }
  connection_register: { args: Login; result: ConnectionStatus }
  connection_recover: { args: Recover; result: ConnectionStatus }
  connection_copied: { args: undefined; result: CopiedLists | null }
  connection_close: { args: undefined; result: ConnectionStatus }
}

export interface Events {
  'state-changed': AppState
  'prices-updated': null
  'inventory-updated': null
  'entries-updated': null
  'loadouts-updated': null
  'looks-updated': null
  'matches-updated': null
  'steam-matches': { ready: number; total: number } | null
  'match-loading': MatchLoading
  'trade-ups-updated': null
  'profile-updated': null
  alert: AlertEvent
  notice: Notice
  'open-item': string
  'open-view': string
  'lists-copied': null
  'service-changed': null
  'update-changed': null
  connection: boolean
  session: ConnectionStatus
}

export interface AppError {
  code: string
  message: string
}

type CommandName = keyof Commands
type Args<K extends CommandName> = Commands[K]['args'] extends undefined ? [] : [Commands[K]['args']]

export interface Backend {
  call<K extends CommandName>(name: K, ...args: Args<K>): Promise<Commands[K]['result']>
  on<K extends keyof Events>(name: K, handler: (payload: Events[K]) => void): Promise<() => void>
}

const tauriBackend: Backend = {
  call: (name, ...args) => invoke('call', { name, args: args[0] ?? {} }),
  on: (name, handler) => listen(name, (event) => handler(event.payload as never)),
}

let backend: Promise<Backend> =
  host === 'tauri'
    ? Promise.resolve(tauriBackend)
    : import.meta.env.DEV && host === 'mock'
      ? import('./mock').then((module) => module.createMockBackend())
      : Promise.resolve(createHttpBackend())
backend.catch(() => undefined)

export function setBackend(next: Backend) {
  backend = Promise.resolve(next)
}

export async function call<K extends CommandName>(name: K, ...args: Args<K>): Promise<Commands[K]['result']> {
  try {
    return await (await backend).call(name, ...args)
  } catch (error) {
    if (errorCode(error) === 'unpaired') setConnection({ ...getPlatform(), mode: 'none' })
    throw error
  }
}

export async function on<K extends keyof Events>(name: K, handler: (payload: Events[K]) => void) {
  return (await backend).on(name, handler)
}

export const errorCode = (error: unknown) => (error as Partial<AppError> | null)?.code

export function errorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) return String(error.message)
  return typeof error === 'string' ? error : 'Unbekannter Fehler'
}
