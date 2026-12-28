const CACHE = 'dsh-companion-v3'
const SHELL = ['/companion.html', '/companion.webmanifest', '/companion-icon.svg']

async function installShell() {
  // The first page loads its Vite bundles before this worker controls any requests.
  // Use the exact shell response we are going to store to discover its built assets.
  const [page] = SHELL
  const response = await fetch(page, { cache: 'reload' })
  if (response.status !== 200) throw Error('Could not load the companion shell')
  await cacheShell(await caches.open(CACHE), page, response, true)
}

async function cacheShell(cache, request, response, refreshAll = false) {
  const html = await response.clone().text()
  const assets = new Set(SHELL.slice(1))
  for (const tag of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    const path = /\s(?:src|href)\s*=\s*(["'])(\/assets\/[^"']+)\1/i.exec(tag[0])?.[2]
    if (path) assets.add(path)
  }
  // A live navigation can cross releases just like installation. Keep the old
  // shell usable until every dependency of the replacement is available.
  const paths = [...assets]
  const cached = refreshAll ? [] : await Promise.all(paths.map((path) => cache.match(path)))
  const missing = paths.filter((_, index) => !cached[index])
  if (missing.length) await cache.addAll(missing)
  await cache.put(request, response)
}

self.addEventListener('install', (event) => {
  event.waitUntil(installShell())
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
    event.waitUntil(caches.open(CACHE).then((cache) => url.pathname === SHELL[0]
      ? cacheShell(cache, event.request, copy)
      : cache.put(event.request, copy)).catch(() => {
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
