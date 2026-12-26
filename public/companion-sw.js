const CACHE = 'dsh-companion-v2'
const SHELL = ['/companion.html', '/companion.webmanifest', '/companion-icon.svg']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key !== CACHE && /^dsh-companion-v\d+$/.test(key)).map((key) => caches.delete(key)),
  )))
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  const shellRequest = SHELL.includes(url.pathname)
  const assetRequest = url.pathname.startsWith('/assets/')
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || (!shellRequest && !assetRequest)) return
  event.respondWith(fetch(event.request).then((response) => {
    // Only a complete successful response may replace the known-good offline copy.
    if (response.status !== 200) return response
    const copy = response.clone()
    // Keep the worker alive through the write without holding up the online response.
    event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {
      // Offline storage is best effort (for example, when the cache quota is full).
    }))
    return response
  }).catch(async () => {
    const cache = await caches.open(CACHE)
    const response = await cache.match(event.request)
    if (response) return response
    if (event.request.mode === 'navigate' && url.pathname === '/companion.html') {
      const shell = await cache.match('/companion.html')
      if (shell) return shell
    }
    return Response.error()
  }))
})
