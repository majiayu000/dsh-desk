import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../public/companion-sw.js', import.meta.url), 'utf8')
const origin = 'https://example.test'
const keyOf = (request) => new URL(typeof request === 'string' ? request : request.url, origin).href

function worker(serve = async () => { throw Error('offline') }, installFile = (path) => new Response('companion ' + path)) {
  const fetch = (request, options) => typeof request === 'string'
    ? installFile(request, options)
    : serve(request, options)
  const listeners = new Map()
  const stores = new Map()
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map())
      const entries = stores.get(name)
      return {
        addAll: async (paths) => {
          const files = await Promise.all(paths.map(async (path) => {
            const response = await installFile(path)
            if (!response.ok) throw Error('Missing install asset: ' + path)
            return [keyOf(path), response]
          }))
          for (const [path, response] of files) entries.set(path, response)
        },
        match: async (request) => entries.get(keyOf(request))?.clone(),
        put: async (request, response) => entries.set(keyOf(request), response),
      }
    },
    async match(request, options) {
      for (const [name, entries] of stores) {
        if (options?.cacheName !== undefined && options.cacheName !== name) continue
        const response = entries.get(keyOf(request))
        if (response) return response.clone()
      }
    },
  }
  const self = {
    location: { origin },
    addEventListener: (name, handler) => listeners.set(name, handler),
    skipWaiting() {},
    clients: { claim() {} },
  }
  runInNewContext(source, { self, caches, URL, Response, fetch })
  return {
    caches,
    async fire(name, event = {}, lifetime = []) {
      let response
      listeners.get(name)({
        ...event,
        waitUntil: (promise) => lifetime.push(promise),
        respondWith: (promise) => { response = promise },
      })
      return name === 'fetch' ? response : Promise.all(lifetime)
    },
  }
}

test('activation clears stale companion versions without deleting sibling apps’ caches', async () => {
  const { caches, fire } = worker()
  await fire('install')
  const [current] = await caches.keys()
  await caches.open('dsh-companion-v0')
  await caches.open('dsh-companion-videos')
  await (await caches.open('sibling-app')).put('/notes', new Response('saved offline'))
  await fire('activate')
  assert.deepEqual(await caches.keys(), [current, 'dsh-companion-videos', 'sibling-app'])
  assert.equal(await (await caches.match('/notes')).text(), 'saved offline')
})

test('offline fetch reads the companion cache for exact URLs and navigation fallback', async () => {
  const { caches, fire } = worker()
  // CacheStorage.match would see this older sibling cache first, including at shared URLs.
  const sibling = await caches.open('sibling-app')
  await sibling.put('/companion.html', new Response('sibling shell'))
  await sibling.put('/assets/sibling.js', new Response('sibling asset'))
  await fire('install')
  const offline = (path, mode) => fire('fetch', { request: { url: keyOf(path), method: 'GET', mode } })
  assert.equal(await (await offline('/companion.html', 'navigate')).text(), 'companion /companion.html')
  assert.equal(await (await offline('/companion.html?view=latest', 'navigate')).text(), 'companion /companion.html')
  assert.equal((await offline('/assets/sibling.js', 'cors')).type, 'error')
})

test('an uncached offline navigation returns a network error response', async () => {
  const { fire } = worker()
  const response = await fire('fetch', { request: { url: keyOf('/companion.html?view=latest'), method: 'GET', mode: 'navigate' } })
  assert.equal(response?.type, 'error')
})

test('HTTP errors and partial responses never replace a working offline copy', async () => {
  let networkResponse
  const { fire } = worker(async () => {
    if (!networkResponse) throw Error('offline')
    return networkResponse.clone()
  })
  const request = (path) => fire('fetch', { request: { url: keyOf(path), method: 'GET' } })

  await fire('install')
  for (const status of [404, 503, 206]) {
    networkResponse = new Response('not a complete shell', { status })
    assert.equal((await request('/companion.html')).status, status, 'preserve the network response')
    networkResponse = null
    const cached = await request('/companion.html')
    assert.equal(cached.status, 200)
    assert.equal(await cached.text(), 'companion /companion.html')
  }

  networkResponse = new Response('missing', { status: 404 })
  assert.equal((await request('/assets/absent.js')).status, 404)
  networkResponse = null
  assert.equal((await request('/assets/absent.js')).type, 'error')
})

test('a complete online asset remains available offline', async () => {
  let online = true
  const { fire } = worker(async () => {
    if (!online) throw Error('offline')
    return new Response('complete asset')
  })
  const asset = { url: keyOf('/assets/companion.js'), method: 'GET' }
  assert.equal(await (await fire('fetch', { request: asset })).text(), 'complete asset')
  online = false
  assert.equal(await (await fire('fetch', { request: asset })).text(), 'complete asset')
})

test('the network response streams while the fetch event keeps its offline write alive', async () => {
  let online = true
  const { fire, caches } = worker(async () => {
    if (!online) throw Error('offline')
    return new Response('complete asset')
  })
  const open = caches.open.bind(caches)
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  caches.open = async (name) => {
    const cache = await open(name)
    return {
      ...cache,
      async put(request, response) {
        started.resolve()
        await gate.promise
        return cache.put(request, response)
      },
    }
  }

  const request = { url: keyOf('/assets/delayed.js'), method: 'GET' }
  const lifetime = []
  try {
    const response = await fire('fetch', { request }, lifetime)
    assert.equal(await response.text(), 'complete asset')
    await started.promise
    assert.equal(lifetime.length, 1, 'cache write must extend the fetch event lifetime')
    let finished = false
    const completion = Promise.all(lifetime).then(() => { finished = true })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(finished, false, 'the event must stay alive until put settles')
    gate.resolve()
    await completion
  } finally {
    gate.resolve()
  }
  online = false
  assert.equal(await (await fire('fetch', { request })).text(), 'complete asset')
})

test('a cache storage failure does not turn a good online response into an error', async () => {
  const { fire, caches } = worker(async () => new Response('online only'))
  caches.open = async () => { throw Error('storage unavailable') }
  const lifetime = []
  const request = { url: keyOf('/assets/online-only.js'), method: 'GET' }
  assert.equal(await (await fire('fetch', { request }, lifetime)).text(), 'online only')
  await Promise.all(lifetime)
})

test('first offline reload can load the entry module, preloaded chunks and stylesheet', async () => {
  const assets = ['/assets/companion-abc.js', '/assets/shared-def.js', '/assets/companion-xyz.css']
  const html = `<script type="module" crossorigin src="${assets[0]}"></script>
    <link rel="modulepreload" crossorigin href="${assets[1]}">
    <link rel="stylesheet" crossorigin href="${assets[2]}">`
  const { fire } = worker(undefined, (path) => new Response(path === '/companion.html' ? html : 'file:' + path))
  await fire('install')
  await fire('activate')

  // No controlled online fetches: the first navigation after installation is offline.
  async function offline(path, mode) {
    return fire('fetch', { request: { url: keyOf(path), method: 'GET', mode } })
  }
  assert.equal(await (await offline('/companion.html', 'navigate')).text(), html)
  for (const path of assets) assert.equal(await (await offline(path, 'cors')).text(), 'file:' + path)
  assert.equal((await offline('/assets/unrelated.js', 'cors')).type, 'error')
})

test('a missing boot asset rejects installation before replacing the cached page', async () => {
  let html = '<script type="module" src="/assets/first.js"></script>'
  const first = html
  const { fire } = worker(undefined, (path) => path === '/assets/missing.js'
    ? new Response('missing', { status: 404 })
    : new Response(path === '/companion.html' ? html : 'file:' + path))
  await fire('install')
  html = '<script type="module" src="/assets/missing.js"></script>'
  await assert.rejects(fire('install'), /Missing install asset/)
  const old = await fire('fetch', { request: { url: keyOf('/companion.html'), method: 'GET', mode: 'navigate' } })
  assert.equal(await old.text(), first)
})

for (const page of ['/companion.html', '/companion.html?view=latest']) {
  test(`a live refresh of ${page} promotes only a bootable offline shell`, async () => {
    const html = (name) => `<script type="module" src="/assets/${name}.js"></script>`
    let online = true
    let ready = false
    const { fire } = worker(async () => {
      if (!online) throw Error('offline')
      return new Response(html('new'))
    }, (path) => {
      if (path === '/companion.html') return new Response(html('old'))
      if (path === '/assets/new.js' && !ready) return new Response('unavailable', { status: 503 })
      return new Response('file:' + path)
    })
    await fire('install')
    const request = (path, mode) => ({ url: keyOf(path), method: 'GET', mode })
    const navigate = (lifetime = []) => fire('fetch', { request: request(page, 'navigate') }, lifetime)
    const asset = (name) => fire('fetch', { request: request('/assets/' + name + '.js', 'cors') })

    for (const expected of ['old', 'new']) {
      online = true
      ready = expected === 'new'
      const lifetime = []
      assert.equal(await (await navigate(lifetime)).text(), html('new'), 'preserve the live response')
      await Promise.all(lifetime)
      online = false
      assert.equal(await (await navigate()).text(), html(expected), 'only promote a complete shell')
      assert.equal(await (await asset(expected)).text(), 'file:/assets/' + expected + '.js')
    }
  })
}

for (const [outcome, expected] of [['complete', 'new'], ['missing asset', 'old'], ['failed put', 'old'], ['other query', 'old']]) {
  test('an older refresh finishes last after a newer shell: ' + outcome, async () => {
    const html = name => '<script type="module" src="/assets/' + name + '.js"></script>'
    const slow = Promise.withResolvers()
    const started = Promise.withResolvers()
    let version = 'old'
    let online = true
    const { fire, caches } = worker(async () => {
      if (!online) throw Error('offline')
      return new Response(html(version))
    }, async path => {
      if (path === '/assets/old.js') { started.resolve(); await slow.promise }
      if (path === '/assets/new.js' && outcome === 'missing asset') return new Response(null, { status: 503 })
      return new Response(path === '/companion.html' ? html('initial') : 'file:' + path)
    })
    await fire('install')
    const open = caches.open.bind(caches)
    caches.open = async name => {
      const cache = await open(name)
      return { ...cache, async put(request, response) {
        if (outcome === 'failed put' && await response.clone().text() === html('new')) throw Error('full cache')
        return cache.put(request, response)
      } }
    }
    const request = path => ({ url: keyOf(path), method: 'GET', mode: 'navigate' })
    const page = request('/companion.html')
    const later = outcome === 'other query' ? request('/companion.html?view=latest') : page
    const oldWrites = [], newWrites = []
    try {
      assert.equal(await (await fire('fetch', { request: page }, oldWrites)).text(), html('old'))
      await started.promise
      version = 'new'
      assert.equal(await (await fire('fetch', { request: later }, newWrites)).text(), html('new'))
      await Promise.all(newWrites)
    } finally { slow.resolve() }
    await Promise.all(oldWrites)
    online = false
    assert.equal(await (await fire('fetch', { request: page })).text(), html(expected))
    if (later !== page) assert.equal(await (await fire('fetch', { request: later })).text(), html('new'))
  })
}
