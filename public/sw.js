const PAGES = 'pages'
const ASSETS = 'assets'
const MOST_ASSETS = 200
const PATIENCE_MS = 3_000
const ONLY_ONLINE = /^\/(api|3d|steam)(\/|$)/

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(caches.open(PAGES).then((cache) => cache.addAll(['/', '/theme.js'])))
})

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const { method, mode, url } = event.request
  const { origin, pathname } = new URL(url)
  if (method !== 'GET' || origin !== self.location.origin || ONLY_ONLINE.test(pathname)) return
  if (pathname.startsWith('/assets/')) event.respondWith(assetFor(event))
  else if (mode === 'navigate') event.respondWith(freshOrKept(event, '/', 'text/html', PATIENCE_MS))
  else if (pathname === '/theme.js') event.respondWith(freshOrKept(event, pathname, 'javascript', 0))
})

async function freshOrKept(event, key, type, patience) {
  const cache = await caches.open(PAGES)
  const kept = await cache.match(key)
  const fresh = fetch(event.request).then((response) => {
    if (response.status >= 500 && kept) return kept
    const belongs = response.ok && response.headers.get('content-type')?.includes(type)
    if (belongs) event.waitUntil(cache.put(key, response.clone()))
    return response
  })
  if (!kept) return fresh
  event.waitUntil(fresh.catch(() => undefined))
  const waited = new Promise((resolve) => setTimeout(resolve, patience, kept))
  return Promise.race([fresh, waited]).catch(() => kept)
}

async function assetFor(event) {
  const cache = await caches.open(ASSETS)
  const kept = await cache.match(event.request)
  if (kept) return kept
  const response = await fetch(event.request)
  if (response.ok) event.waitUntil(keep(cache, event.request, response.clone()))
  return response
}

async function keep(cache, request, response) {
  await cache.put(request, response)
  const known = await cache.keys()
  await Promise.all(known.slice(0, -MOST_ASSETS).map((old) => cache.delete(old)))
}

self.addEventListener('push', (event) => {
  const { title, body, tag, item, view } = event.data.json()
  const options = { body, tag, icon: '/icon-192.png', badge: '/badge-96.png', data: { item, view } }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(showApp(event.notification.data))
})

async function showApp({ item, view }) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const app = windows.find(({ url }) => new URL(url).pathname === '/')
  if (!app) return self.clients.openWindow(item ? `/?item=${encodeURIComponent(item)}` : `/#${view ?? ''}`)
  if (item || view) app.postMessage(item ? { item } : { view })
  return app.focus()
}
