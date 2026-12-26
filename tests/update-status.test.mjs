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
async function openPage(t) {
  const elements = new Map()
  const reads = []
  let publish
  let close
  globalThis.document = {
    querySelector(selector) {
      if (!elements.has(selector)) {
        elements.set(selector, {
          dataset: {}, style: { setProperty() {} },
          addEventListener() {}, setAttribute() {}, removeAttribute() {},
        })
      }
      return elements.get(selector)
    },
  }
  globalThis.window = { addEventListener(name, handler) { if (name === 'pagehide') close = handler } }
  globalThis.updateFixture = {
    async listen(name, handler) {
      assert.equal(name, 'update-status')
      publish = handler
      return () => {}
    },
    invoke(name) {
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
    elements, initial: reads[0], close,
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
