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
  ['the finished app in a browser', '/?http', true, 'new.js', true, true],
  ['the finished app while a newer one is already out', '/?http', true, 'newer.js', true, false],
  ['the app in development', '/?http', false, 'new.js', false, false],
  ['a program or the sample data', '/', true, 'new.js', false, false],
])('gets %s ready for a start without network: %#', async (_, address, finished, published, ready, keepsPage) => {
  history.replaceState(null, '', address)
  document.head.innerHTML = '<script type="module" src="/assets/new.js"></script>'
  const register = vi.fn(async () => undefined)
  const steps: string[] = []
  const add = vi.fn(async () => void steps.push('asset'))
  const put = vi.fn(async (_: string, page: Response) => void steps.push(await page.text()))
  const html = `<script type="module" src="/assets/${published}"></script>`
  vi.stubGlobal('fetch', async () => new Response(html))
  const asset = (name: string) => `${location.origin}/assets/${name}`
  await visit(CHROME)
  vi.stubGlobal('navigator', { userAgent: CHROME, serviceWorker: { register, ready: Promise.resolve() } })
  vi.stubGlobal('caches', { open: async () => ({ match: async (name: string) => (name === asset('known.js') ? {} : undefined), add, put }) })
  vi.stubEnv('PROD', finished)
  const loaded = [asset('known.js'), asset('new.js'), `${location.origin}/api/session`, 'https://bilder.example/assets/skin.png']
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(loaded.map((name) => ({ name }) as PerformanceEntry))
  await (await import('./install')).workOffline()
  expect(register.mock.calls).toEqual(ready ? [['/sw.js']] : [])
  expect(add.mock.calls).toEqual(ready ? [[asset('new.js')]] : [])
  expect(steps).toEqual([...(ready ? ['asset'] : []), ...(keepsPage ? [html] : [])])
  expect(put.mock.calls.map(([path]) => path)).toEqual(keepsPage ? ['/'] : [])
  document.head.innerHTML = ''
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
      add: async (path: string) => void store.set(path, await network(path)),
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
  let page: () => Promise<Response> = async () => file('neu')
  const app = startWorker(() => page())
  expect(await text(app.visit('/'))).toBe('neu')
  app.stores.pages!.set('/', file('alt'))
  expect(await text(app.visit('/impressum'))).toBe('neu')
  page = () => Promise.reject(new TypeError('offline'))
  expect(await text(app.visit('/'))).toBe('alt')
  for (const status of [404, 502]) {
    page = async () => file('kaputt', 'text/plain', status)
    expect(await text(app.visit('/'))).toBe('alt')
  }
})

test('leaves it to the running app to replace the kept page', async () => {
  const app = startWorker(async () => file('neu'))
  await (await app.send('install')).settled()
  expect([...app.stores.pages!.keys()]).toEqual(['/theme.js'])
  app.stores.pages!.set('/', file('alt'))
  await (await app.visit('/')).settled()
  expect(await app.stores.pages!.get('/')!.clone().text()).toBe('alt')
})

test('does not wait long for a slow network', async () => {
  vi.useFakeTimers()
  const app = startWorker((path) => (path === '/' ? new Promise(() => undefined) : Promise.resolve(file('farben', 'text/javascript'))))
  await (await app.send('install')).settled()
  app.stores.pages!.set('/', file('alt'))
  const visiting = app.visit('/')
  await vi.advanceTimersByTimeAsync(3_000)
  expect(await text(visiting)).toBe('alt')
  vi.useRealTimers()
})

test('starts with the kept colours at once and takes over new ones for the next start', async () => {
  let colours = file('alt', 'text/javascript')
  const app = startWorker(async () => colours)
  await (await app.send('install')).settled()
  const kept = () => app.stores.pages!.get('/theme.js')!.clone().text()
  const load = async () => {
    const visited = await app.visit('/theme.js', { mode: 'no-cors' })
    await visited.settled()
    return visited.response?.text()
  }
  colours = file('kaputt', 'text/plain', 404)
  expect([await load(), await kept()]).toEqual(['alt', 'alt'])
  colours = file('neu', 'text/javascript')
  expect([await load(), await kept()]).toEqual(['alt', 'neu'])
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
