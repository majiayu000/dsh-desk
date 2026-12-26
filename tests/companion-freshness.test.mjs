import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createDeviceIdentity, deriveSessionKey, encryptTaskSnapshot } from '../src/cross-device/protocol.ts'

// Load the production page entry point; only its stylesheet and browser APIs are stubbed.
const css = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('/companion/style.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})
test.after(() => css.deregister())

function success(result) {
  const request = { result }
  queueMicrotask(() => request.onsuccess())
  return request
}

let pageNumber = 0
async function openPage(t, initial, fetch, { navigator = {}, afterImport } = {}) {
  let saved = structuredClone(initial)
  const nodes = new Map()
  const element = () => ({
    dataset: {}, textContent: '', addEventListener() {}, append() {}, replaceChildren() {},
  })
  const scheduled = Promise.withResolvers()
  for (const [key, value] of Object.entries({
    document: {
      querySelector(selector) {
        if (!nodes.has(selector)) nodes.set(selector, element())
        return nodes.get(selector)
      },
      createElement: element,
    },
    navigator,
    location: { hash: '' },
    window: { addEventListener() {}, setTimeout() { scheduled.resolve(); return 1 } },
    indexedDB: {
      open: () => success({
        close() {},
        transaction() {
          const tx = {
            objectStore: () => ({
              get: () => success(structuredClone(saved)),
              put(value) {
                saved = structuredClone(value)
                queueMicrotask(() => tx.oncomplete())
              },
            }),
          }
          return tx
        },
      }),
    },
    fetch,
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    })
  }
  await import('../src/companion/main.ts?page=' + ++pageNumber)
  await afterImport?.(nodes)
  await scheduled.promise
  return { saved, label: nodes.get('#updated-at').textContent }
}

const now = Date.UTC(2026, 6, 10, 10)
const task = {
  taskId: 'task-identity-freshness01', alias: 'Example', state: 'running', stage: 'Working',
  startedAt: new Date(now - 60_000).toISOString(), elapsedSeconds: 60,
}
const session = {
  id: 'active', relayUrl: 'https://relay.example', mailboxId: 'mailbox-identity-freshness',
  desktopId: 'desktop-identity-freshness', readToken: 'fixture', lastSequence: 0,
  snapshots: [task],
}
const offline = async () => { throw Error('offline') }
const reply = (messages) => async () => ({ ok: true, json: async () => ({ messages }) })
const labelAt = (time) => '上次收到任务更新：' + new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'medium',
}).format(time)

test('restoring legacy snapshots offline never invents a receipt time', async (t) => {
  const result = await openPage(t, session, offline)
  assert.equal(result.label, '任务更新时间未知')
})

test('an empty poll keeps the saved receipt date and time', async (t) => {
  const prior = now - 3 * 86_400_000
  const result = await openPage(t, { ...session, lastSnapshotAt: prior }, reply([]))
  assert.equal(result.label, labelAt(prior))
  assert.equal(result.saved.lastSnapshotAt, prior)
})

test('an empty first poll does not claim a task update', async (t) => {
  const result = await openPage(t, { ...session, snapshots: [] }, reply([]))
  assert.equal(result.label, '尚无任务更新')
})

test('a newly accepted snapshot saves the receipt time with the snapshots', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const desktop = await createDeviceIdentity(session.desktopId)
  const phone = await createDeviceIdentity('phone-identity-freshness')
  const nonce = 'MDEyMzQ1Njc4OWFiY2RlZg'
  const pairing = 'pairing-identity-freshness'
  const sender = await deriveSessionKey(desktop.privateKey, phone.publicKey, nonce, pairing)
  const receiver = await deriveSessionKey(phone.privateKey, desktop.publicKey, nonce, pairing)
  const message = await encryptTaskSnapshot(sender, task, {
    senderDeviceId: session.desktopId, mailboxId: session.mailboxId, sequence: 1,
  }, now)
  const result = await openPage(t, { ...session, snapshots: [], key: receiver }, reply([message]))
  assert.equal(result.saved.lastSequence, 1)
  assert.deepEqual(result.saved.snapshots, [task])
  assert.equal(result.saved.lastSnapshotAt, now)
  assert.equal(result.label, labelAt(now))
})

test('a pending service worker registration does not delay restored tasks or polling', async (t) => {
  const registration = Promise.withResolvers()
  let script
  let polls = 0
  let whilePending
  const { label } = await openPage(t, session, async () => {
    polls++
    throw Error('offline')
  }, {
    navigator: { serviceWorker: { register(path) { script = path; return registration.promise } } },
    async afterImport(nodes) {
      await new Promise((resolve) => setImmediate(resolve))
      whilePending = {
        tasksVisible: nodes.get('#task-panel').hidden === false,
        label: nodes.get('#updated-at').textContent,
        polls,
      }
      registration.reject(Error('worker update unavailable'))
    },
  })

  assert.equal(script, '/companion-sw.js')
  assert.deepEqual(whilePending, { tasksVisible: true, label: '任务更新时间未知', polls: 1 })
  assert.equal(label, '任务更新时间未知')
})
