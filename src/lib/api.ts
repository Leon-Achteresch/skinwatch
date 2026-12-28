import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { AlertEvent } from '@/bindings/AlertEvent'
import type { AppState } from '@/bindings/AppState'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Comparison } from '@/bindings/Comparison'
import type { FeeProfile } from '@/bindings/FeeProfile'
import type { History } from '@/bindings/History'
import type { Inventory } from '@/bindings/Inventory'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutDraft } from '@/bindings/LoadoutDraft'
import type { LoadoutOption } from '@/bindings/LoadoutOption'
import type { NewWatchEntry } from '@/bindings/NewWatchEntry'
import type { Plan } from '@/bindings/Plan'
import type { PlanOptions } from '@/bindings/PlanOptions'
import type { Settings } from '@/bindings/Settings'
import type { Skin } from '@/bindings/Skin'
import type { SkinHit } from '@/bindings/SkinHit'
import type { SlotGroup } from '@/bindings/SlotGroup'
import type { SteamAccount } from '@/bindings/SteamAccount'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { createHttpBackend } from './http'
import type { PhonePairing, PhoneStatus } from './phone'
import { type ConnectionStatus, host, setUnpaired } from './platform'

export interface Login {
  server: string
  email: string
  password: string
  deviceName: string
}

export interface CopiedLists {
  entries: number
  loadouts: number
  missed: number
}

export interface Commands {
  get_state: { args: undefined; result: AppState }
  refresh_prices: { args: undefined; result: null }
  search_items: { args: { query: string; limit: number }; result: CatalogItem[] }
  search_skins: { args: { query: string; limit: number }; result: SkinHit[] }
  get_skin: { args: { name: string }; result: Skin }
  open_item: { args: { name: string }; result: null }
  compare_item: { args: { name: string; quantity: number }; result: Comparison }
  item_history: { args: { name: string; days: number }; result: History }
  list_entries: { args: undefined; result: WatchEntry[] }
  add_entry: { args: { entry: NewWatchEntry }; result: WatchEntry }
  update_entry: { args: { entry: WatchEntry }; result: WatchEntry }
  remove_entry: { args: { id: number }; result: null }
  compute_plan: { args: { options: PlanOptions }; result: Plan }
  list_loadouts: { args: undefined; result: Loadout[] }
  save_loadout: { args: { loadout: LoadoutDraft }; result: Loadout }
  remove_loadout: { args: { id: number }; result: null }
  loadout_options: { args: { group: SlotGroup; weapon: string | null }; result: LoadoutOption[] }
  get_inventory: { args: undefined; result: Inventory }
  refresh_inventory: { args: undefined; result: Inventory }
  import_inventory: { args: { json: string }; result: Inventory }
  open_inventory_page: { args: undefined; result: null }
  steam_login: { args: undefined; result: SteamAccount }
  steam_cancel_login: { args: undefined; result: null }
  steam_set_profile: { args: { input: string }; result: SteamAccount }
  steam_logout: { args: undefined; result: null }
  set_market_enabled: { args: { id: string; enabled: boolean }; result: null }
  set_market_key: { args: { id: string; key: string | null }; result: null }
  set_market_fees: { args: { id: string; fees: FeeProfile | null }; result: null }
  update_settings: { args: { settings: Settings }; result: Settings }
  list_alerts: { args: undefined; result: AlertEvent[] }
  mark_alerts_seen: { args: undefined; result: null }
  open_url: { args: { url: string }; result: null }
  show_main_window: { args: undefined; result: null }
  phone_status: { args: undefined; result: PhoneStatus }
  phone_set_enabled: { args: { enabled: boolean }; result: PhoneStatus }
  phone_create_pairing: { args: undefined; result: PhonePairing }
  phone_revoke: { args: { id: string }; result: PhoneStatus }
  connection_status: { args: undefined; result: ConnectionStatus }
  connection_open: { args: { link: string; deviceName: string }; result: ConnectionStatus }
  connection_login: { args: Login; result: ConnectionStatus }
  connection_has_login: { args: undefined; result: boolean }
  connection_copied: { args: undefined; result: CopiedLists | null }
  connection_close: { args: undefined; result: ConnectionStatus }
}

export interface Events {
  'state-changed': AppState
  'prices-updated': null
  'inventory-updated': null
  'entries-updated': null
  'loadouts-updated': null
  alert: AlertEvent
  'open-item': string
  'open-pairing': string
  'lists-copied': null
  connection: boolean
  unpaired: null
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
    if (errorCode(error) === 'unpaired') setUnpaired(true)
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
