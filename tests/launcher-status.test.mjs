import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { setImmediate as nextTurn } from 'node:timers/promises'
import test from 'node:test'

// Import the same entry point as index.html, substituting only its platform boundaries.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tauri-apps/api/core' || specifier === '@tauri-apps/api/event') {
      const name = specifier.endsWith('/core') ? 'invoke' : 'listen'
      return {
        url: `data:text/javascript,export const ${name} = (...args) => globalThis.launcherFixture.${name}(...args)`,
        shortCircuit: true,
      }
    }
    if (specifier === './style.css') return { url: 'data:text/javascript,', shortCircuit: true }
    return nextResolve(specifier, context)
  },
})
test.after(() => hooks.deregister())

let page = 0
async function openLauncher(t) {
  const nodes = new Map()
  const requested = Promise.withResolvers()
  const response = Promise.withResolvers()
  const body = { dataset: {} }
  let publish
  globalThis.document = {
    body,
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, { dataset: {}, addEventListener() {} })
      return nodes.get(selector)
    },
  }
  globalThis.launcherFixture = {
    async listen(name, handler) {
      assert.equal(name, 'runtime-status')
      publish = (payload) => handler({ payload })
      return () => {}
    },
    invoke(name) {
      assert.equal(name, 'get_runtime_status')
      requested.resolve()
      return response.promise
    },
  }
  t.after(() => {
    delete globalThis.document
    delete globalThis.launcherFixture
  })
  await import('../src/main.ts?launcher=' + ++page)
  await requested.promise
  return { body, nodes, publish, response }
}

const starting = { phase: 'starting', message: 'Starting fixture', errorCode: null, url: null }
const failed = { phase: 'failed', message: 'Fixture failure', errorCode: 'fixture', url: null }

test('a newer failure keeps its retry controls when the initial status reply arrives late', async (t) => {
  const { body, nodes, publish, response } = await openLauncher(t)
  publish(failed)
  response.resolve(starting)
  await nextTurn()
  assert.equal(body.dataset.phase, 'failed')
  assert.equal(nodes.get('#actions').hidden, false)
  assert.equal(nodes.get('#status-detail').textContent, 'fixture: Fixture failure')
})

test('a stale startup read error does not replace a live runtime update', async (t) => {
  const { body, nodes, publish, response } = await openLauncher(t)
  publish(starting)
  response.reject(new Error('late read failure'))
  await nextTurn()
  assert.equal(body.dataset.phase, 'starting')
  assert.equal(nodes.get('#status-detail').textContent, 'Starting fixture')
})

test('without a live event the launcher renders the initial snapshot or read error', async (t) => {
  for (const reject of [false, true]) {
    await t.test(reject ? 'read error' : 'snapshot', async (t) => {
      const { body, nodes, response } = await openLauncher(t)
      if (reject) response.reject(new Error('cannot read'))
      else response.resolve(starting)
      await nextTurn()
      assert.equal(body.dataset.phase, reject ? 'failed' : 'starting')
      assert.equal(nodes.get('#status-detail').textContent,
        reject ? 'desktop-ipc-failed: cannot read' : 'Starting fixture')
    })
  }
})
