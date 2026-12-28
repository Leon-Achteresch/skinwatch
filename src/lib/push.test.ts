import { act, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import worker from '../../public/sw.js?raw'
import { setConnection } from './platform'
import { type Push, usePush } from './push'

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/604.1'
const TARGET = { endpoint: 'https://push.example/neu', p256dh: 'schloss', auth: 'geheimnis' }

const old = { unsubscribe: vi.fn(async () => true) }
const pushManager = { getSubscription: vi.fn(), subscribe: vi.fn() }
const serviceWorker = {
  register: vi.fn(async () => undefined),
  ready: Promise.resolve({ pushManager }),
  getRegistration: async () => ({ pushManager }),
}

function browser({ userAgent = DESKTOP, permission = 'default', answer = 'granted', worker = true, manager = true, standalone = false } = {}) {
  const notification = { permission, requestPermission: vi.fn(async () => (notification.permission = answer)) }
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints: 0, serviceWorker: worker ? serviceWorker : undefined })
  vi.stubGlobal('Notification', notification)
  vi.stubGlobal('matchMedia', () => ({ matches: standalone }))
  if (manager) vi.stubGlobal('PushManager', class {})
  return notification
}

function open() {
  let push: Push
  const Probe = () => {
    push = usePush()
    return null
  }
  return { ...renderWithBackend(createElement(Probe)), push: () => push }
}

beforeEach(() => {
  vi.stubEnv('DEV', false)
  setConnection({ device: 'browser', mode: 'remote', online: true })
  pushManager.getSubscription.mockResolvedValue(old)
  pushManager.subscribe.mockResolvedValue({
    toJSON: () => ({ endpoint: TARGET.endpoint, keys: { p256dh: TARGET.p256dh, auth: TARGET.auth } }),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

test.each<[string, Parameters<typeof browser>[0], Push['problem']]>([
  ['a browser that can do it', {}, null],
  ['an iPhone before installing', { userAgent: IPHONE, manager: false }, 'install'],
  ['the installed app on the iPhone', { userAgent: IPHONE, standalone: true }, null],
  ['a browser without push', { manager: false }, 'unsupported'],
  ['a page without a safe connection', { worker: false }, 'unsupported'],
  ['a browser that said no', { permission: 'denied' }, 'denied'],
])('knows what is in the way in %s', (_, given, problem) => {
  browser(given)
  expect(open().push()).toMatchObject({ problem, enabled: false })
})

test('leaves the programs to their own notifications', () => {
  browser()
  setConnection({ device: 'mac', mode: 'remote', online: true })
  expect(open().push().problem).toBe('unsupported')
})

test('turns the notifications of this browser on and off', async () => {
  browser()
  const { call, push } = open()
  await act(() => push().enable())
  expect(serviceWorker.register).toHaveBeenCalledWith('/sw.js')
  expect(old.unsubscribe).toHaveBeenCalledOnce()
  expect(pushManager.subscribe).toHaveBeenCalledExactlyOnceWith({ userVisibleOnly: true, applicationServerKey: expect.any(String) })
  expect(call).toHaveBeenCalledWith('push_subscribe', { target: TARGET })
  await waitFor(() => expect(push()).toMatchObject({ enabled: true, busy: false, problem: null }))

  await act(() => push().disable())
  expect(call).toHaveBeenCalledWith('push_unsubscribe')
  expect(old.unsubscribe).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(push().enabled).toBe(false))
})

test('sends nothing when the browser may not show notifications', async () => {
  browser({ answer: 'denied' })
  const { call, push } = open()
  await act(() => push().enable())
  expect(pushManager.subscribe).not.toHaveBeenCalled()
  expect(call).not.toHaveBeenCalledWith('push_subscribe', expect.anything())
  await waitFor(() => expect(push()).toMatchObject({ enabled: false, problem: 'denied' }))
})

test('says in plain words when the push service of the browser refuses', async () => {
  browser()
  pushManager.subscribe.mockRejectedValue(new DOMException('Registration failed', 'AbortError'))
  const { call, push } = open()
  await act(async () =>
    expect(await push().enable().catch((error: unknown) => error)).toEqual({
      code: 'push_failed',
      message: 'Dein Browser nimmt gerade keine Mitteilungen an. Versuch es später noch einmal.',
    }),
  )
  expect(call).not.toHaveBeenCalledWith('push_subscribe', expect.anything())
})

function startWorker(windows: { url: string }[]) {
  const handlers: Record<string, (event: object) => void> = {}
  const showNotification = vi.fn(async () => undefined)
  const openWindow = vi.fn(async () => undefined)
  const scope = {
    location,
    registration: { showNotification },
    clients: { matchAll: async () => windows, openWindow },
    addEventListener: (name: string, handler: (event: object) => void) => void (handlers[name] = handler),
  }
  new Function('self', worker)(scope)
  const send = (name: string, event: object) =>
    new Promise((resolve) => handlers[name]!({ ...event, waitUntil: (work: Promise<unknown>) => resolve(work) }))
  return { send, showNotification, openWindow }
}

test('shows what the server sends', async () => {
  const { send, showNotification } = startWorker([])
  const message = { title: 'AWP Asiimov', body: 'Jetzt 93,31 €', tag: 'alert:1', item: 'AWP | Asiimov (Field-Tested)', view: null }
  await send('push', { data: { json: () => message } })
  expect(showNotification).toHaveBeenCalledExactlyOnceWith('AWP Asiimov', {
    body: 'Jetzt 93,31 €',
    tag: 'alert:1',
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    data: { item: 'AWP | Asiimov (Field-Tested)', view: null },
  })
})

test.each([
  [{ item: '★ Karambit | Doppler (Factory New)', view: null }, { item: '★ Karambit | Doppler (Factory New)' }, '/?item=%E2%98%85%20Karambit%20%7C%20Doppler%20(Factory%20New)'],
  [{ item: null, view: 'inventory' }, { view: 'inventory' }, '/#inventory'],
  [{ item: null, view: null }, null, '/#'],
])('a click on %j opens the right place, in the running app or in a new one', async (data, told, address) => {
  const close = vi.fn()
  const app = { url: `${location.origin}/?web#plan`, focus: vi.fn(async () => undefined), postMessage: vi.fn() }
  const running = startWorker([{ url: `${location.origin}/datenschutz` }, app])
  await running.send('notificationclick', { notification: { close, data } })
  expect(close).toHaveBeenCalledOnce()
  expect(app.focus).toHaveBeenCalledOnce()
  expect(app.postMessage.mock.calls).toEqual(told ? [[told]] : [])
  expect(running.openWindow).not.toHaveBeenCalled()

  const closed = startWorker([{ url: `${location.origin}/datenschutz` }])
  await closed.send('notificationclick', { notification: { close, data } })
  expect(closed.openWindow).toHaveBeenCalledExactlyOnceWith(address)
})
