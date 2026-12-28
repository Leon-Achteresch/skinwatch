import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createHttpBackend, pairDevice } from './http'
import { setConnection } from './platform'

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
  setConnection({ device: 'browser', mode: 'remote', server: null, online: true })
  await expect(backend.call('get_state')).rejects.toMatchObject({ code: 'offline', message: expect.stringContaining('im selben WLAN') })
  setConnection({ device: 'browser', mode: 'remote', server: 'skinwatch.example.de', online: true })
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

test('asks for pairing on 401, stops the stream and starts it again afterwards', async () => {
  const backend = createHttpBackend()
  const unpaired = vi.fn()
  await backend.on('unpaired', unpaired)
  expect(FakeEventSource.all).toHaveLength(0)
  fetchMock.mockImplementation(reply({ code: 'unpaired', message: 'Dieses Gerät ist nicht gekoppelt.' }, 401))
  await backend.on('prices-updated', vi.fn())
  latest().fail(2)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(unpaired).toHaveBeenCalled()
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

test('pairs with code and device name', async () => {
  await pairDevice('ABCD-EFGH-JKMN', 'iPhone')
  expect(fetchMock.mock.lastCall).toMatchObject(['/pair', { method: 'POST', body: '{"code":"ABCD-EFGH-JKMN","deviceName":"iPhone"}' }])
})

test('logs in without handing the password to anything but the login', async () => {
  vi.stubGlobal('isSecureContext', true)
  const backend = createHttpBackend()
  setConnection({ device: 'browser', mode: 'remote', server: 'skinwatch.example.de', online: true })
  const login = { server: 'boese.example', email: 'ich@example.org', password: 'geheim', deviceName: 'Mac' }
  expect(await backend.call('connection_login', login)).toMatchObject({ mode: 'remote', server: 'skinwatch.example.de' })
  expect(fetchMock.mock.calls).toMatchObject([
    ['/api/login', { method: 'POST', body: '{"email":"ich@example.org","password":"geheim","deviceName":"Mac"}' }],
  ])
  fetchMock.mockImplementation(reply({ code: 'invalid_login', message: 'E-Mail oder Passwort stimmt nicht.' }, 403))
  await expect(backend.call('connection_login', login)).rejects.toMatchObject({ code: 'invalid_login' })
})

test('offers the login only when the server has one and the page is safe', async () => {
  const backend = createHttpBackend()
  vi.stubGlobal('isSecureContext', true)
  fetchMock.mockImplementation(reply({ code: 'unpaired', message: 'Nicht gekoppelt', login: true }, 401))
  expect(await backend.call('connection_has_login')).toBe(true)
  vi.stubGlobal('isSecureContext', false)
  expect(await backend.call('connection_has_login')).toBe(false)
  vi.stubGlobal('isSecureContext', true)
  fetchMock.mockImplementation(reply({ code: 'unpaired', message: 'Nicht gekoppelt', login: false }, 401))
  expect(await backend.call('connection_has_login')).toBe(false)
})

test('signs out on the server and closes the stream', async () => {
  const backend = createHttpBackend()
  await backend.on('prices-updated', vi.fn())
  await backend.call('connection_close')
  expect(fetchMock.mock.lastCall).toMatchObject(['/api/logout', { method: 'POST' }])
  expect(latest().readyState).toBe(FakeEventSource.CLOSED)
})
