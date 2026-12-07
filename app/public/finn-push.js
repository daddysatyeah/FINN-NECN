const worker = globalThis
const build = worker.finnPublicBuild

if (build) {
  const cachePrefix = 'finn-public-build-'
  const cacheName = cachePrefix + build.version
  const publicFiles = new Set(build.paths)

  worker.addEventListener('activate', (event) => {
    event.waitUntil(caches.keys().then((names) => Promise.all(names
      .filter((name) => name.startsWith(cachePrefix) && name !== cacheName)
      .map((name) => caches.delete(name)))).catch(() => undefined))
  })

  async function publicAsset(request) {
    const cache = await caches.open(cacheName).catch(() => null)
    const stored = await cache?.match(request.url).catch(() => undefined)
    if (stored) return stored
    const response = await fetch(request, { credentials: 'omit' })
    const mime = response.headers.get('Content-Type') || ''
    const cacheControl = response.headers.get('Cache-Control') || ''
    const assetType = request.destination === 'style' ? /^text\/css\b/i : /^(?:application|text)\/(?:javascript|ecmascript)\b/i
    if (cache && response.status === 200 && response.type === 'basic' && !response.redirected && assetType.test(mime) &&
      !/\b(?:private|no-store)\b/i.test(cacheControl) && !/\b(?:cookie|authorization)\b/i.test(response.headers.get('Vary') || '')) {
      await cache.put(request.url, response.clone()).catch(() => undefined)
    }
    return response
  }

  worker.addEventListener('fetch', (event) => {
    const { request } = event
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.origin !== worker.location.origin || url.search || request.headers.has('Range')) return
    if (publicFiles.has(url.pathname) && ['script', 'style'].includes(request.destination)) {
      event.respondWith(publicAsset(request))
    } else if (request.mode === 'navigate' && url.pathname === '/') {
      event.respondWith(fetch(request, { cache: 'no-store' }).catch(() => new Response(
        '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FINN is offline</title><h1>FINN is offline</h1><p>Reconnect and try again.</p><p><a href="/">Try again</a></p></html>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'" } },
      )))
    }
  })
}

function alertPayload(event) {
  let payload
  try { payload = event.data?.json() } catch { return null }
  if (!payload || typeof payload.tag !== 'string' || !/^finn-[0-9]{1,19}$/.test(payload.tag)) return null
  if (typeof payload.path === 'string' && /^\/reports\/[A-Za-z0-9_-]{8,80}$/.test(payload.path)) {
    return { title: 'New lost complaint', body: 'A lost complaint was published on FINN.', path: payload.path, tag: payload.tag }
  }
  if (payload.path === '/notifications') {
    return { title: 'FINN update', body: 'Open FINN to view your update.', path: payload.path, tag: payload.tag }
  }
  return null
}

worker.addEventListener('push', (event) => {
  const message = alertPayload(event)
  if (!message) return
  event.waitUntil(worker.registration.showNotification(message.title, {
    body: message.body, tag: message.tag, icon: '/icons/finn-192.png', data: { path: message.path },
  }))
})

worker.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = event.notification.data?.path
  if (path !== '/notifications' && (typeof path !== 'string' || !/^\/reports\/[A-Za-z0-9_-]{8,80}$/.test(path))) return
  const target = new URL(path, worker.location.origin).href
  event.waitUntil(worker.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
    const existing = windows.find(({ url }) => url === target)
    if (existing) return existing.focus()
    return worker.clients.openWindow(target)
  }))
})
