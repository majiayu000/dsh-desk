import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { setImmediate as nextTurn } from 'node:timers/promises'
import test from 'node:test'

// Exercise the module mounted by update.html; only the Tauri bridge and DOM are fixtures.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tauri-apps/api/core' || specifier === '@tauri-apps/api/event') {
      const method = specifier.endsWith('/core') ? 'invoke' : 'listen'
      return { shortCircuit: true, url: `data:text/javascript,export const ${method} = (...args) => globalThis.updateFixture.${method}(...args)` }
    }
    if (specifier === './update.css') return { shortCircuit: true, url: 'data:text/javascript,' }
    return nextResolve(specifier, context)
  },
})
test.after(() => hooks.deregister())

let pageNumber = 0
async function openPage(t, setPreference, { failListen = false } = {}) {
  const elements = new Map()
  const reads = []
  const handlers = new Map()
  let publish
  let close
  globalThis.document = {
    querySelector(selector) {
      if (!elements.has(selector)) {
        elements.set(selector, {
          dataset: {}, style: { setProperty() {} },
          addEventListener(name, handler) { handlers.set(`${selector}:${name}`, handler) }, setAttribute() {}, removeAttribute() {},
        })
      }
      return elements.get(selector)
    },
  }
  const timers = new Map()
  let nextTimer = 0
  globalThis.window = {
    addEventListener(name, handler) { if (name === 'pagehide') close = handler },
    setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer },
    clearTimeout(id) { timers.delete(id) },
  }
  globalThis.updateFixture = {
    async listen(name, handler) {
      assert.equal(name, 'update-status')
      if (failListen) {
        failListen = false
        throw new Error('fixture: first subscription failed')
      }
      publish = handler
      return () => {}
    },
    invoke(name, args) {
      if (name === 'set_update_auto_download') return setPreference(args)
      assert.equal(name, 'get_update_status')
      const read = Promise.withResolvers()
      reads.push(read)
      return read.promise
    },
  }
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
    delete globalThis.updateFixture
  })
  await import('../src/update.ts?updatePage=' + ++pageNumber)
  assert.equal(reads.length, 1)
  return {
    elements, initial: reads[0], close, reads, timers,
    changeAutoDownload(checked) {
      elements.get('#auto-download').checked = checked
      return handlers.get('#auto-download:change')()
    },
    refresh() {
      const previous = reads.length
      publish()
      assert.equal(reads.length, previous + 1)
      return reads.at(-1)
    },
  }
}

const ready = {
  phase: 'ready', currentVersion: '1.0.0', availableVersion: '1.1.0', notes: null,
  downloadedBytes: 100, totalBytes: 100, checkedAt: null,
  autoDownload: false, downloadReady: true, error: null,
}

test('a late startup error cannot replace a newer ready state or its install action', async (t) => {
  const { initial, refresh, elements } = await openPage(t)
  refresh().resolve(ready)
  await nextTurn()
  assert.equal(elements.get('#status-orbit').dataset.phase, 'ready')
  initial.reject(new Error('obsolete startup read'))
  await nextTurn()
  assert.equal(elements.get('#status-orbit').dataset.phase, 'ready')
  assert.equal(elements.get('#primary-action').textContent, '重启并安装')
})

test('a current read failure is visible when no status has been rendered', async (t) => {
  for (const fromEvent of [false, true]) {
    await t.test(fromEvent ? 'event supersedes startup' : 'startup only', async (t) => {
      const { initial, refresh, elements } = await openPage(t)
      const current = fromEvent ? refresh() : initial
      current.reject(new Error('current read failed'))
      if (fromEvent) initial.resolve(ready)
      await nextTurn()
      assert.equal(elements.get('#status-orbit').dataset.phase, 'error')
      assert.match(elements.get('#status-detail').textContent, /current read failed/)
    })
  }
})

test('closing the window also invalidates a pending read failure', async (t) => {
  const { initial, close, elements } = await openPage(t)
  close()
  initial.reject(new Error('closed window'))
  await nextTurn()
  assert.equal(elements.get('#status-orbit').dataset.phase, undefined)
})

test('a delayed preference reply cannot replace a newer install-ready state', async (t) => {
  const preference = Promise.withResolvers()
  const { initial, changeAutoDownload, refresh, elements, reads } = await openPage(t, ({ enabled }) => {
    assert.equal(enabled, true)
    return preference.promise
  })
  const available = { ...ready, phase: 'available', downloadReady: false, downloadedBytes: 0 }
  initial.resolve(available)
  await nextTurn()
  const change = changeAutoDownload(true)
  const latest = { ...ready, autoDownload: true }
  refresh().resolve(latest)
  await nextTurn()
  assert.equal(elements.get('#primary-action').textContent, '重启并安装')

  preference.resolve({ ...available, autoDownload: true })
  await nextTurn()
  assert.equal(elements.get('#status-orbit').dataset.phase, 'ready')
  reads.at(-1).resolve(latest)
  await change
  assert.equal(elements.get('#status-orbit').dataset.phase, 'ready')
  assert.equal(elements.get('#primary-action').textContent, '重启并安装')
  assert.equal(elements.get('#auto-download').checked, true)
  assert.equal(elements.get('#auto-download').disabled, false)
})

test('a preference write without an event reconciles from the current status', async (t) => {
  const initialState = { ...ready, phase: 'available', downloadReady: false, downloadedBytes: 0 }
  const current = { ...initialState, phase: 'downloading', autoDownload: true }
  const { initial, changeAutoDownload, elements, reads } = await openPage(t, async () => ({
    ...initialState, autoDownload: true,
  }))
  initial.resolve(initialState)
  await nextTurn()
  const change = changeAutoDownload(true)
  await nextTurn()
  reads.at(-1).resolve(current)
  await change
  assert.equal(elements.get('#status-orbit').dataset.phase, 'downloading')
  assert.equal(elements.get('#auto-download').checked, true)
})

test('a preference reply after pagehide does not start a read or update the closed page', async (t) => {
  const preference = Promise.withResolvers()
  const { initial, changeAutoDownload, elements, close, reads } = await openPage(t, () => preference.promise)
  initial.resolve(ready)
  await nextTurn()
  const change = changeAutoDownload(true)
  close()
  preference.resolve({ ...ready, phase: 'downloading', downloadReady: false, autoDownload: true })
  await change
  assert.equal(reads.length, 1)
  assert.equal(elements.get('#status-orbit').dataset.phase, 'ready')
})

test('subscription failure still reads status and reconnects to live updates', async (t) => {
  const { initial, elements, reads, timers, refresh } = await openPage(t, undefined, { failListen: true })
  initial.resolve(ready)
  await nextTurn()
  assert.equal(elements.get('#primary-action').textContent, '重启并安装')
  assert.equal(timers.size, 1)
  const [id, retry] = [...timers][0]
  timers.delete(id)
  retry()
  await nextTurn()
  assert.equal(reads.length, 2, 'reconnect must catch up on missed events')
  reads[1].resolve(ready)
  refresh().resolve({ ...ready, phase: 'upToDate', availableVersion: null, downloadReady: false })
  await nextTurn()
  assert.equal(elements.get('#status-orbit').dataset.phase, 'upToDate')
  assert.equal(timers.size, 0)
})

test('closing the updater cancels its pending subscription retry', async (t) => {
  const { initial, elements, close, timers } = await openPage(t, undefined, { failListen: true })
  assert.equal(timers.size, 1)
  close()
  assert.equal(timers.size, 0)
  initial.resolve(ready)
  await nextTurn()
  assert.equal(elements.get('#status-orbit').dataset.phase, undefined)
})

test('a confirmed preference survives a failed catch-up read', async (t) => {
  for (const enabled of [true, false]) {
    await t.test(enabled ? 'enable' : 'disable', async (t) => {
      const before = { ...ready, autoDownload: !enabled }
      const saved = { ...before, autoDownload: enabled }
      const page = await openPage(t, async () => saved)
      page.initial.resolve(before)
      await nextTurn()
      const change = page.changeAutoDownload(enabled)
      await nextTurn()
      assert.equal(page.reads.length, 2)
      page.reads[1].reject(new Error('catch-up unavailable'))
      await change
      assert.equal(page.elements.get('#auto-download').checked, enabled)
      assert.equal(page.elements.get('#auto-download').disabled, false)
      assert.equal(page.elements.get('#primary-action').textContent, '重启并安装')
    })
  }
})

test('failed preference writes still restore the last confirmed setting', async (t) => {
  const page = await openPage(t, async () => { throw new Error('save rejected') })
  page.initial.resolve(ready)
  await nextTurn()
  await page.changeAutoDownload(true)
  assert.equal(page.elements.get('#auto-download').checked, false)
  assert.equal(page.reads.length, 1)
})

test('a newer status owns the preference when catch-up fails', async (t) => {
  const reply = Promise.withResolvers()
  const page = await openPage(t, () => reply.promise)
  const old = { ...ready, phase: 'available', downloadReady: false }
  page.initial.resolve(old)
  await nextTurn()
  const change = page.changeAutoDownload(true)
  page.refresh().resolve(ready)
  await nextTurn()
  reply.resolve({ ...old, autoDownload: true })
  await nextTurn()
  assert.equal(page.reads.length, 3)
  page.reads[2].reject(new Error('catch-up unavailable'))
  await change
  assert.equal(page.elements.get('#auto-download').checked, false)
  assert.equal(page.elements.get('#primary-action').textContent, '重启并安装')
})
