import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createHttpBackend } from './http'

class FakeEventSource extends EventTarget {
  static readonly CLOSED = 2
  static all: FakeEventSource[] = []
  readyState = 0
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {
    super()
    FakeEventSource.all.push(this)
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  fail(readyState: number) {
    this.readyState = readyState
    this.onerror?.()
  }
  send(name: string, payload: unknown) {
    this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(payload) }))
  }
  close() {
    this.readyState = 2
  }
}

const reply = (body: unknown, status = 200) => async () => Response.json(body, { status })
const fetchMock = vi.fn<typeof fetch>()
const latest = () => FakeEventSource.all.at(-1)!
const showPage = (state: 'visible' | 'hidden') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  FakeEventSource.all = []
  fetchMock.mockReset().mockImplementation(reply(null))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('posts the arguments as JSON and always sends an object', async () => {
  fetchMock.mockImplementation(reply([{ name: 'Kilowatt Case' }]))
  const backend = createHttpBackend()
  expect(await backend.call('search_items', { query: 'case', limit: 5 })).toEqual([{ name: 'Kilowatt Case' }])
  expect(fetchMock.mock.lastCall).toMatchObject(['/api/search_items', { method: 'POST', body: '{"query":"case","limit":5}' }])
  await backend.call('list_entries')
  expect(fetchMock.mock.lastCall).toMatchObject(['/api/list_entries', { method: 'POST', body: '{}' }])
})

test('hands over the error of the server and explains a missing connection', async () => {
  const backend = createHttpBackend()
  fetchMock.mockImplementation(reply({ code: 'invalid_input', message: 'Falsche Angaben.' }, 400))
  await expect(backend.call('get_state')).rejects.toEqual({ code: 'invalid_input', message: 'Falsche Angaben.' })
  fetchMock.mockRejectedValue(new TypeError('Load failed'))
  await expect(backend.call('get_state')).rejects.toMatchObject({ code: 'offline', message: expect.stringContaining('Der Server') })
})

test('delivers events, also for names that are added later, and stops after unsubscribing', async () => {
  const backend = createHttpBackend()
  const prices = vi.fn()
  const items = vi.fn()
  const stop = await backend.on('prices-updated', prices)
  await backend.on('open-item', items)
  expect(FakeEventSource.all).toHaveLength(1)
  latest().send('prices-updated', null)
  latest().send('open-item', 'Kilowatt Case')
  expect(items).toHaveBeenCalledExactlyOnceWith('Kilowatt Case')
  stop()
  latest().send('prices-updated', null)
  expect(prices).toHaveBeenCalledExactlyOnceWith(null)
})

test('reports a lost connection, connects again and keeps the subscriptions', async () => {
  const backend = createHttpBackend()
  const connection = vi.fn()
  const prices = vi.fn()
  await backend.on('connection', connection)
  await backend.on('prices-updated', prices)
  latest().open()
  expect(connection).not.toHaveBeenCalled()
  latest().fail(2)
  expect(connection).toHaveBeenLastCalledWith(false)
  await vi.advanceTimersByTimeAsync(3_000)
  expect(FakeEventSource.all).toHaveLength(2)
  latest().open()
  expect(connection).toHaveBeenLastCalledWith(true)
  latest().send('prices-updated', null)
  expect(prices).toHaveBeenCalledOnce()
})

test('leaves the retry to the browser while it is still trying', async () => {
  const backend = createHttpBackend()
  await backend.on('prices-updated', vi.fn())
  latest().fail(0)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(FakeEventSource.all).toHaveLength(1)
})

test('disconnects in the background and refreshes when the page is visible again', async () => {
  const backend = createHttpBackend()
  const connection = vi.fn()
  await backend.on('connection', connection)
  latest().open()
  showPage('hidden')
  expect(latest().readyState).toBe(FakeEventSource.CLOSED)
  expect(connection).not.toHaveBeenCalled()
  showPage('visible')
  latest().open()
  expect(connection).toHaveBeenCalledExactlyOnceWith(true)
})

test('ends the session on 401, stops the stream and starts it again afterwards', async () => {
  const backend = createHttpBackend()
  const session = vi.fn()
  await backend.on('session', session)
  expect(FakeEventSource.all).toHaveLength(0)
  fetchMock.mockImplementation(reply({ code: 'unpaired', message: 'Du bist nicht angemeldet.' }, 401))
  await backend.on('prices-updated', vi.fn())
  latest().fail(2)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(session).toHaveBeenLastCalledWith({ device: 'browser', mode: 'none', online: true })
  expect(FakeEventSource.all).toHaveLength(1)

  fetchMock.mockImplementation(reply(null))
  await backend.on('entries-updated', vi.fn())
  expect(FakeEventSource.all).toHaveLength(2)
})

test('opens only https pages in a new tab without an opener', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const backend = createHttpBackend()
  await backend.call('open_url', { url: 'https://csfloat.com/item' })
  expect(open).toHaveBeenCalledExactlyOnceWith('https://csfloat.com/item', '_blank', 'noopener,noreferrer')
  for (const url of ['http://csfloat.com', 'javascript:alert(1)', '/api/get_state', '']) {
    await expect(backend.call('open_url', { url })).rejects.toMatchObject({ code: 'invalid_url' })
  }
  expect(open).toHaveBeenCalledOnce()
  expect(fetchMock).not.toHaveBeenCalled()
})

test('opens the inventory page of the connected account', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const backend = createHttpBackend()
  await expect(backend.call('open_inventory_page')).rejects.toMatchObject({ code: 'no_account' })
  fetchMock.mockImplementation(reply({ account: { steamId: '76561190000000000' } }))
  await backend.call('get_state')
  await backend.call('open_inventory_page')
  expect(open.mock.lastCall?.[0]).toBe('https://steamcommunity.com/inventory/76561190000000000/730/2?l=english&count=2000')
})

test.each([
  ['connection_login', '/api/login', 'invalid_login', 403],
  ['connection_register', '/api/register', 'account_exists', 409],
] as const)('%s hands the password to nothing but %s', async (command, path, code, status) => {
  const backend = createHttpBackend()
  const login = { server: 'boese.example', email: 'ich@example.org', password: 'geheim', deviceName: 'Mac' }
  expect(await backend.call(command, login)).toEqual({ device: 'browser', mode: 'remote', online: true })
  expect(fetchMock.mock.calls).toMatchObject([
    [path, { method: 'POST', body: '{"email":"ich@example.org","password":"geheim","deviceName":"Mac"}' }],
  ])
  fetchMock.mockImplementation(reply({ code, message: 'Das ging nicht.' }, status))
  await expect(backend.call(command, login)).rejects.toEqual({ code, message: 'Das ging nicht.' })
})

test('signs out on the server and closes the stream', async () => {
  const backend = createHttpBackend()
  await backend.on('prices-updated', vi.fn())
  expect(await backend.call('connection_close')).toMatchObject({ mode: 'none' })
  expect(fetchMock.mock.lastCall).toMatchObject(['/api/logout', { method: 'POST' }])
  expect(latest().readyState).toBe(FakeEventSource.CLOSED)
})

const steamPage = 'https://steamcommunity.com/openid/login?openid.mode=checkid_setup'
const fakeTab = () => {
  const tab = { opener: window as Window | null, location: { href: '' }, close: vi.fn() }
  vi.spyOn(window, 'open').mockReset().mockReturnValue(tab as unknown as Window)
  return tab
}

test('signs in with Steam in its own tab, waits through a short outage and closes the tab', async () => {
  const tab = fakeTab()
  const account = { steamId: '76561197960287930', name: 'Gabe' }
  fetchMock
    .mockImplementationOnce(reply({ id: 'eins', url: steamPage }))
    .mockImplementationOnce(reply(null))
    .mockRejectedValueOnce(new TypeError('Load failed'))
    .mockImplementationOnce(reply(account))
  const login = createHttpBackend().call('steam_login')
  expect(window.open).toHaveBeenCalledExactlyOnceWith('', '_blank')
  expect(tab.opener).toBeNull()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(await login).toEqual(account)
  expect(tab.location.href).toBe(steamPage)
  expect(fetchMock.mock.lastCall).toMatchObject(['/api/steam_await_login', { body: '{"id":"eins"}' }])
  expect(tab.close).toHaveBeenCalledOnce()
})

test('closes the Steam tab after a cancel and never opens a foreign page', async () => {
  const cancelled = fakeTab()
  fetchMock
    .mockImplementationOnce(reply({ id: 'eins', url: steamPage }))
    .mockImplementationOnce(reply({ code: 'login_cancelled', message: 'Abgebrochen.' }, 400))
  await expect(createHttpBackend().call('steam_login')).rejects.toMatchObject({ code: 'login_cancelled' })
  expect(cancelled.close).toHaveBeenCalledOnce()

  const foreign = fakeTab()
  fetchMock.mockImplementationOnce(reply({ id: 'zwei', url: 'https://steamcommunity.com.example.com/' }))
  await expect(createHttpBackend().call('steam_login')).rejects.toMatchObject({ code: 'invalid_url' })
  expect(foreign.location.href).toBe('')
  expect(foreign.close).toHaveBeenCalledOnce()
})

test('explains a blocked Steam tab without starting a login', async () => {
  vi.spyOn(window, 'open').mockReset().mockReturnValue(null)
  await expect(createHttpBackend().call('steam_login')).rejects.toMatchObject({ code: 'popup_blocked' })
  expect(fetchMock).not.toHaveBeenCalled()
})
