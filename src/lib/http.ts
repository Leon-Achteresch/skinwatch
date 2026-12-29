import type { AppState } from '@/bindings/AppState'
import type { SteamAccount } from '@/bindings/SteamAccount'
import type { AppError, Backend, Events, LegalPage, Login, Recover } from './api'
import type { ConnectionStatus } from './platform'
import { parseUrl } from './url'

const RETRY_MS = 3_000
const TIMEOUT_MS = 90_000
const LOGIN_LIMIT_MS = 15 * 60_000
const LOGIN_RETRIES = 5

async function request(path: string, body?: unknown): Promise<unknown> {
  let response: Response
  let data: unknown
  try {
    response = await fetch(path, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body !== undefined && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    data = await response.json()
  } catch {
    throw { code: 'offline', message: 'Der Server ist nicht erreichbar. Prüf dein Internet.' } satisfies AppError
  }
  if (!response.ok) throw data
  return data
}

interface Opened {
  item: string
  view: string
}

const session = (mode: ConnectionStatus['mode']): ConnectionStatus => ({ device: 'browser', mode, online: true })

async function enter(path: string, { email, password, deviceName, ...rest }: Login | Recover) {
  await request(path, { email, password, deviceName, ...('code' in rest && { code: rest.code }) })
  return session('remote')
}

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return null
}

function openTab(url: string) {
  if (parseUrl(url)?.protocol !== 'https:') {
    throw { code: 'invalid_url', message: 'Diese Adresse ist nicht sicher.' } satisfies AppError
  }
  window.open(url, '_blank', 'noopener,noreferrer')
  return null
}

async function steamLogin(send: (path: string, body: unknown) => Promise<unknown>) {
  const tab = window.open('', '_blank')
  if (!tab) {
    throw {
      code: 'popup_blocked',
      message: 'Dein Browser hat das Steam-Fenster blockiert. Erlaube Pop-ups für Skinwatch und versuch es noch einmal.',
    } satisfies AppError
  }
  try {
    tab.opener = null
    const { id, url } = (await send('/api/steam_begin_login', {})) as { id: string; url: string }
    if (parseUrl(url)?.origin !== 'https://steamcommunity.com') {
      throw { code: 'invalid_url', message: 'Diese Adresse ist nicht sicher.' } satisfies AppError
    }
    tab.location.href = url
    const started = Date.now()
    let failures = 0
    while (Date.now() - started < LOGIN_LIMIT_MS) {
      try {
        const account = (await send('/api/steam_await_login', { id })) as SteamAccount | null
        if (account) return account
        failures = 0
      } catch (error) {
        if ((error as AppError).code !== 'offline' || failures >= LOGIN_RETRIES) throw error
        failures += 1
        await new Promise((resolve) => setTimeout(resolve, 1_000 * failures))
      }
    }
    throw {
      code: 'login_timeout',
      message: 'Die Anmeldung bei Steam hat zu lange gedauert. Versuche es noch einmal.',
    } satisfies AppError
  } finally {
    tab.close()
  }
}

export function createHttpBackend(): Backend {
  const handlers = new Map<keyof Events, Set<(payload: never) => void>>()
  let source: EventSource | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let interrupted = false
  let steamId: string | undefined

  const emit = <K extends keyof Events>(name: K, payload: Events[K]) => {
    if (name === 'state-changed') steamId = (payload as AppState).account?.steamId
    for (const handler of handlers.get(name) ?? []) handler(payload as never)
  }
  const send = async (path: string, body?: unknown) => {
    try {
      return await request(path, body)
    } catch (error) {
      if ((error as AppError).code === 'unpaired') {
        disconnect()
        source = null
        emit('session', session('none'))
      }
      throw error
    }
  }
  const listen = (name: keyof Events) =>
    source?.addEventListener(name, (event) => emit(name, JSON.parse((event as MessageEvent<string>).data)))
  const disconnect = () => {
    source?.close()
    clearTimeout(retry)
  }
  const connect = () => {
    disconnect()
    const next = new EventSource('/api/events')
    source = next
    for (const name of handlers.keys()) listen(name)
    next.onopen = () => {
      if (interrupted) emit('connection', true)
      interrupted = false
    }
    next.onerror = () => {
      interrupted = true
      emit('connection', false)
      if (next.readyState === EventSource.CLOSED) retry = setTimeout(connect, RETRY_MS)
    }
    void send('/api/session').catch(() => undefined)
  }

  navigator.serviceWorker?.addEventListener('message', ({ data }: MessageEvent<Partial<Opened> | null>) => {
    if (typeof data?.item === 'string') emit('open-item', data.item)
    else if (typeof data?.view === 'string') emit('open-view', data.view)
  })
  document.addEventListener('visibilitychange', () => {
    if (!source) return
    if (document.visibilityState === 'visible') return connect()
    interrupted = true
    disconnect()
  })

  return {
    call: async (name, ...args) => {
      if (name === 'open_url') return openTab((args[0] as { url: string }).url) as never
      if (name === 'steam_login') return (await steamLogin(send)) as never
      if (name === 'open_inventory_page') {
        if (!steamId) throw { code: 'no_account', message: 'Verbinde zuerst dein Steam-Profil.' } satisfies AppError
        return openTab(`https://steamcommunity.com/inventory/${steamId}/730/2?l=english&count=2000`) as never
      }
      if (name === 'connection_login') return enter('/api/login', args[0] as Login) as never
      if (name === 'connection_register') return enter('/api/register', args[0] as Login) as never
      if (name === 'connection_recover') return enter('/api/recover', args[0] as Recover) as never
      if (name === 'get_legal') return request('/api/legal') as never
      if (name === 'open_page') {
        window.open(`/${(args[0] as { page: LegalPage }).page}`, '_blank', 'noopener')
        return null as never
      }
      if (name === 'export_account') {
        const day = new Date().toISOString().slice(0, 10)
        return download(`skinwatch-daten-${day}.json`, await send('/api/export_account', {})) as never
      }
      if (name === 'connection_close' || name === 'delete_account') {
        await send(name === 'delete_account' ? '/api/delete_account' : '/api/logout', args[0] ?? {})
        disconnect()
        source = null
        return session('none') as never
      }
      const result = await send(`/api/${name}`, args[0] ?? {})
      if (name === 'get_state') steamId = (result as AppState).account?.steamId
      return result as never
    },
    on: async (name, handler) => {
      const known = handlers.get(name)
      const set = known ?? new Set()
      set.add(handler as never)
      handlers.set(name, set)
      if (name !== 'session' && !source) connect()
      else if (!known) listen(name)
      return () => void set.delete(handler as never)
    },
  }
}
