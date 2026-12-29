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
async function openLauncher(t, { listenFailures = 0 } = {}) {
  const nodes = new Map()
  const calls = []
  const response = Promise.withResolvers()
  const retryResponse = Promise.withResolvers()
  let reads = 0
  const body = { dataset: {} }
  let publish
  globalThis.document = {
    body,
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, {
        dataset: {}, addEventListener(name, handler) { this[name] = handler },
      })
      return nodes.get(selector)
    },
  }
  globalThis.launcherFixture = {
    async listen(name, handler) {
      assert.equal(name, 'runtime-status')
      calls.push('listen')
      if (listenFailures > 0) {
        listenFailures--
        throw new Error('cannot subscribe')
      }
      publish = (payload) => handler({ payload })
      return () => {}
    },
    invoke(name) {
      calls.push(name)
      if (name === 'restart_runtime') return Promise.resolve()
      assert.equal(name, 'get_runtime_status')
      return reads++ === 0 ? response.promise : retryResponse.promise
    },
  }
  t.after(() => {
    delete globalThis.document
    delete globalThis.launcherFixture
  })
  await import('../src/main.ts?launcher=' + ++page)
  await nextTurn()
  return { body, nodes, publish: (payload) => publish(payload), response, retryResponse, calls }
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

test('a failed status subscription offers reconnection before any runtime restart', async (t) => {
  const { body, nodes, publish, response, calls } = await openLauncher(t, { listenFailures: 2 })
  const retry = nodes.get('#retry')
  assert.equal(body.dataset.phase, 'failed')
  assert.equal(nodes.get('#actions').hidden, false)
  assert.equal(nodes.get('#progress').hidden, true)
  assert.match(nodes.get('#status-detail').textContent, /cannot subscribe/)
  assert.equal(retry.textContent, '重新连接')
  assert.deepEqual(calls, ['listen'])

  await retry.click()
  assert.equal(retry.disabled, false)
  assert.equal(retry.textContent, '重新连接')
  assert.deepEqual(calls, ['listen', 'listen'])

  response.resolve(starting)
  await retry.click()
  assert.equal(body.dataset.phase, 'starting')
  assert.equal(nodes.get('#actions').hidden, true)
  assert.deepEqual(calls, ['listen', 'listen', 'listen', 'get_runtime_status'])

  publish(failed)
  assert.equal(body.dataset.phase, 'failed')
  assert.equal(retry.textContent, '重新启动')
  await retry.click()
  assert.equal(calls.at(-1), 'restart_runtime')
})

test('retrying a failed status read neither restarts the runtime nor adds a listener', async (t) => {
  const { body, nodes, response, retryResponse, calls } = await openLauncher(t)
  response.reject(new Error('cannot read'))
  await nextTurn()
  const retry = nodes.get('#retry')
  const click = retry.click()
  assert.deepEqual(calls, ['listen', 'get_runtime_status', 'get_runtime_status'])
  assert.equal(retry.textContent, '重新读取状态')
  retryResponse.resolve(starting)
  await click
  assert.equal(body.dataset.phase, 'starting')
  assert.equal(nodes.get('#actions').hidden, true)
})

test('a real runtime failure supersedes pending read recovery and allows explicit restart', async (t) => {
  const { body, nodes, publish, response, retryResponse, calls } = await openLauncher(t)
  response.reject(new Error('cannot read'))
  await nextTurn()
  const retry = nodes.get('#retry')
  const click = retry.click()
  assert.deepEqual(calls, ['listen', 'get_runtime_status', 'get_runtime_status'])
  publish(failed)
  retryResponse.reject(new Error('late read failure'))
  await click
  assert.equal(body.dataset.phase, 'failed')
  assert.equal(nodes.get('#status-detail').textContent, 'fixture: Fixture failure')
  assert.equal(retry.textContent, '重新启动')
  await retry.click()
  assert.equal(calls.at(-1), 'restart_runtime')
})
