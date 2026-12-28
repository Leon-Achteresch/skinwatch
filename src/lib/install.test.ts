import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import worker from '../../public/sw.js?raw'
import type { ConnectionStatus } from './platform'

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
const safari = (version: string) =>
  `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Safari/605.1.15`

interface Visit {
  device?: ConnectionStatus['device']
  standalone?: boolean
  maxTouchPoints?: number
}

async function visit(userAgent: string, { device = 'browser', standalone = false, maxTouchPoints = 0 }: Visit = {}) {
  vi.resetModules()
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: standalone && query === '(display-mode: standalone)' }))
  const { setConnection } = await import('./platform')
  setConnection({ device, mode: 'remote', online: true })
  const { useInstall } = await import('./install')
  return renderHook(useInstall).result
}

function offer(outcome: 'accepted' | 'dismissed') {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  const prompt = vi.fn(async () => undefined)
  act(() => void window.dispatchEvent(Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) })))
  return { event, prompt }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  history.replaceState(null, '', '/')
})

test.each<[string, string, Visit, string | null, boolean]>([
  ['an iPhone', IPHONE, {}, 'ios', false],
  ['an iPad that calls itself a Mac', safari('18.5'), { maxTouchPoints: 5 }, 'ios', false],
  ['Safari on a Mac', safari('17.0'), {}, 'safari', false],
  ['a Safari without a dock button', safari('16.6'), {}, null, false],
  ['Chrome before it offers anything', CHROME, {}, null, false],
  ['the app on the home screen', IPHONE, { standalone: true }, null, true],
  ['the program on the Mac', safari('18.5'), { device: 'mac' }, null, false],
])('knows the way to install in %s', async (_, userAgent, visitor, way, installed) => {
  expect((await visit(userAgent, visitor)).current).toMatchObject({ way, installed })
})

test('asks with the question of the browser and notices the installed app', async () => {
  const app = await visit(CHROME)
  const { event, prompt } = offer('accepted')
  expect(event.defaultPrevented).toBe(true)
  expect(app.current.way).toBe('prompt')
  await act(async () => expect(await app.current.install()).toBe(true))
  expect(prompt).toHaveBeenCalledOnce()
  expect(app.current).toMatchObject({ way: null, installed: false })
  act(() => void window.dispatchEvent(new Event('appinstalled')))
  expect(app.current).toMatchObject({ way: null, installed: true })
})

test('takes a no for an answer', async () => {
  const app = await visit(CHROME)
  const { prompt } = offer('dismissed')
  await act(async () => expect(await app.current.install()).toBe(false))
  expect(app.current.way).toBeNull()
  expect(await app.current.install()).toBe(false)
  expect(prompt).toHaveBeenCalledOnce()
})

test.each([
  ['the finished app in a browser', '/?http', true, true],
  ['the app in development', '/?http', false, false],
  ['a program or the sample data', '/', true, false],
])('gets %s ready for a start without network: %#', async (_, address, finished, ready) => {
  history.replaceState(null, '', address)
  const register = vi.fn(async () => undefined)
  const add = vi.fn(async () => undefined)
  const asset = (name: string) => `${location.origin}/assets/${name}`
  await visit(CHROME)
  vi.stubGlobal('navigator', { userAgent: CHROME, serviceWorker: { register, ready: Promise.resolve() } })
  vi.stubGlobal('caches', { open: async () => ({ match: async (name: string) => (name === asset('known.js') ? {} : undefined), add }) })
  vi.stubEnv('PROD', finished)
  const loaded = [asset('known.js'), asset('new.js'), `${location.origin}/api/session`, 'https://bilder.example/assets/skin.png']
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(loaded.map((name) => ({ name }) as PerformanceEntry))
  await (await import('./install')).workOffline()
  expect(register.mock.calls).toEqual(ready ? [['/sw.js']] : [])
  expect(add.mock.calls).toEqual(ready ? [[asset('new.js')]] : [])
})

type Handler = (event: object) => void

function startWorker(network: (path: string) => Promise<Response>) {
  const handlers: Record<string, Handler> = {}
  const stores: Record<string, Map<string, Response>> = {}
  const nameOf = (request: string | { url: string }) => (typeof request === 'string' ? request : new URL(request.url).pathname)
  const open = async (name: string) => {
    const store = (stores[name] ??= new Map())
    return {
      match: async (request: string | { url: string }) => store.get(nameOf(request))?.clone(),
      put: async (request: string | { url: string }, response: Response) => void store.set(nameOf(request), response),
      keys: async () => [...store.keys()],
      delete: async (name: string) => store.delete(name),
      addAll: async (paths: string[]) => {
        for (const path of paths) store.set(path, await network(path))
      },
    }
  }
  const scope = {
    location,
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() },
    addEventListener: (name: string, handler: Handler) => void (handlers[name] = handler),
  }
  new Function('self', 'caches', 'fetch', worker)(scope, { open }, (request: string | { url: string }) => network(nameOf(request)))
  const send = async (name: string, event: object = {}) => {
    const waiting: unknown[] = []
    let answer: Promise<Response> | undefined
    handlers[name]!({ ...event, waitUntil: (work: unknown) => waiting.push(work), respondWith: (next: Promise<Response>) => (answer = next) })
    const response = await answer
    return { response, settled: () => Promise.all(waiting) }
  }
  const visit = (path: string, request: object = { mode: 'navigate' }) =>
    send('fetch', { request: { method: 'GET', url: new URL(path, location.origin).href, ...request } })
  return { send, visit, stores }
}

const file = (text: string, type = 'text/html', status = 200) => new Response(text, { status, headers: { 'content-type': type } })
const text = async (visited: Promise<{ response: Response | undefined }>) => (await visited).response?.text()

test('shows the newest page, and the kept one without network or with a broken server', async () => {
  let page: () => Promise<Response> = async () => file('alt')
  const app = startWorker((path) => (path === '/theme.js' ? Promise.resolve(file('farben', 'text/javascript')) : page()))
  await (await app.send('install')).settled()

  page = async () => file('neu')
  const visited = await app.visit('/impressum')
  expect(await visited.response?.text()).toBe('neu')
  await visited.settled()
  page = () => Promise.reject(new TypeError('offline'))
  expect(await text(app.visit('/'))).toBe('neu')
  page = async () => file('kaputt', 'text/html', 502)
  expect(await text(app.visit('/'))).toBe('neu')
  page = async () => file('{}', 'application/json')
  await (await app.visit('/')).settled()
  expect(await app.stores.pages!.get('/')!.clone().text()).toBe('neu')
})

test('does not wait long for a slow network, but takes the new page over for the next start', async () => {
  vi.useFakeTimers()
  let arrive: (page: Response) => void = () => undefined
  let slow = false
  const app = startWorker((path) => (slow && path === '/' ? new Promise((resolve) => (arrive = resolve)) : Promise.resolve(file('alt'))))
  await (await app.send('install')).settled()
  slow = true
  const visiting = app.visit('/')
  await vi.advanceTimersByTimeAsync(3_000)
  const visited = await visiting
  expect(await visited.response?.text()).toBe('alt')
  arrive(file('neu'))
  await visited.settled()
  expect(await app.stores.pages!.get('/')!.clone().text()).toBe('neu')
  vi.useRealTimers()
})

test('loads a file of the app once and never keeps more than 200', async () => {
  const network = vi.fn(async (path: string) => (path.includes('weg') ? file('{}', 'application/json', 404) : file(path, 'text/javascript')))
  const app = startWorker(network)
  for (let index = 0; index < 205; index++) await (await app.visit(`/assets/${index}.js`, { mode: 'cors' })).settled()
  expect(app.stores.assets!.size).toBe(200)
  expect([...app.stores.assets!.keys()][0]).toBe('/assets/5.js')
  network.mockClear()
  expect(await text(app.visit('/assets/204.js', { mode: 'cors' }))).toBe('/assets/204.js')
  expect(network).not.toHaveBeenCalled()
  const missing = await app.visit('/assets/weg.js', { mode: 'cors' })
  await missing.settled()
  expect(missing.response?.status).toBe(404)
  expect(app.stores.assets!.has('/assets/weg.js')).toBe(false)
})

test.each([
  ['/api/get_state', { method: 'POST', mode: 'cors' }],
  ['/api/events', { mode: 'cors' }],
  ['/api/steam/return', { mode: 'navigate' }],
  ['/3d/viewer.html', { mode: 'navigate' }],
  ['/steam/image.png', { mode: 'no-cors' }],
  ['/icon-192.png', { mode: 'no-cors' }],
  ['https://bilder.example/assets/skin.png', { mode: 'no-cors' }],
])('leaves %s to the browser', async (address, request) => {
  const network = vi.fn(async () => file('nie'))
  const app = startWorker(network)
  const { response } = await app.visit(address, request)
  expect(response).toBeUndefined()
  expect(network).not.toHaveBeenCalled()
  expect(app.stores).toEqual({})
})
