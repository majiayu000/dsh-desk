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
async function openPage(t, initial, fetch, {
  navigator = {}, afterImport, additionalPolls = 0, failWrites = 0, failureEvent = 'onerror',
  beforeWriteCommit, beforeDeleteCommit, afterFirstPoll,
} = {}) {
  let saved = structuredClone(initial)
  const nodes = new Map()
  const element = () => ({
    dataset: {}, textContent: '', listeners: new Map(), append() {}, replaceChildren() {},
    addEventListener(name, handler) { this.listeners.set(name, handler) },
  })
  let scheduled = Promise.withResolvers()
  let nextPoll
  let writes = 0
  let openDatabases = 0
  let deletes = 0
  let scheduledPolls = 0
  let replaced = false
  for (const [key, value] of Object.entries({
    document: {
      querySelector(selector) {
        if (!nodes.has(selector)) nodes.set(selector, element())
        return nodes.get(selector)
      },
      createElement: element,
    },
    navigator,
    location: { hash: '', replace() { replaced = true } },
    window: {
      addEventListener() {}, clearTimeout() {},
      setTimeout(callback) { scheduledPolls++; nextPoll = callback; scheduled.resolve(); return 1 },
    },
    indexedDB: {
      open() {
        openDatabases++
        return success({
          close() { openDatabases-- },
          transaction() {
            const tx = {
              objectStore: () => ({
                get: () => success(structuredClone(saved)),
                put(value) {
                  const pending = structuredClone(value)
                  const attempt = ++writes
                  queueMicrotask(async () => {
                    if (attempt <= failWrites) {
                      tx.error = new Error('Temporary database write failure')
                      tx[failureEvent]?.()
                    } else {
                      await beforeWriteCommit?.(attempt)
                      saved = pending
                      tx.oncomplete()
                    }
                  })
                },
                delete() {
                  deletes++
                  queueMicrotask(async () => {
                    try {
                      await beforeDeleteCommit?.()
                      saved = null
                      tx.oncomplete()
                    } catch (error) {
                      tx.error = error
                      tx[failureEvent]?.()
                    }
                  })
                },
              }),
            }
            return tx
          },
        })
      },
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
  const initiallySaved = structuredClone(saved)
  await afterFirstPoll?.({
    startPoll() { nextPoll() },
    disconnect() { return nodes.get('#disconnect-button').listeners.get('click')() },
    get saved() { return structuredClone(saved) },
    get writes() { return writes },
    get deletes() { return deletes },
    get scheduledPolls() { return scheduledPolls },
    get replaced() { return replaced },
    get connection() { return nodes.get('#connection-label').textContent },
    get updatedLabel() { return nodes.get('#updated-at').textContent },
    get emptyStateHidden() { return nodes.get('#empty-state').hidden },
    get error() { return nodes.get('#error-banner').textContent },
  })
  const pollSaves = []
  for (let index = 0; index < additionalPolls; index++) {
    scheduled = Promise.withResolvers()
    nextPoll()
    await scheduled.promise
    pollSaves.push(structuredClone(saved))
  }
  return {
    saved, label: nodes.get('#updated-at').textContent,
    initiallySaved, pollSaves, writes, openDatabases,
  }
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

async function completedMessage() {
  const desktop = await createDeviceIdentity(session.desktopId)
  const phone = await createDeviceIdentity('phone-identity-freshness')
  const nonce = 'MDEyMzQ1Njc4OWFiY2RlZg'
  const pairing = 'pairing-identity-freshness'
  const sender = await deriveSessionKey(desktop.privateKey, phone.publicKey, nonce, pairing)
  const receiver = await deriveSessionKey(phone.privateKey, desktop.publicKey, nonce, pairing)
  const completed = { ...task, state: 'completed', stage: 'Done' }
  const message = await encryptTaskSnapshot(sender, completed, {
    senderDeviceId: session.desktopId, mailboxId: session.mailboxId, sequence: 1,
  }, now)
  return { receiver, completed, message }
}

test('a failed cache write is retried even when the relay goes offline', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const { receiver, completed, message } = await completedMessage()
  const prior = now - 60_000
  const cursors = []
  const result = await openPage(t, {
    ...session, key: receiver, lastSnapshotAt: prior,
  }, async (url) => {
    cursors.push(new URL(url).searchParams.get('after'))
    if (cursors.length === 1) return { ok: true, json: async () => ({ messages: [message] }) }
    if (cursors.length === 2) throw Error('offline')
    return { ok: true, json: async () => ({ messages: [] }) }
  }, { failWrites: 1, additionalPolls: 2 })

  assert.equal(result.initiallySaved.lastSequence, 0)
  assert.deepEqual(result.initiallySaved.snapshots, [task])
  const afterOfflineRetry = result.pollSaves[0]
  assert.equal(afterOfflineRetry.lastSequence, 1, 'offline retry must persist the accepted cursor')
  assert.deepEqual(afterOfflineRetry.snapshots, [completed], 'retry must persist the latest task state')
  assert.equal(afterOfflineRetry.lastSnapshotAt, now, 'retry must preserve the original receipt time')
  assert.deepEqual(result.saved, afterOfflineRetry, 'the empty poll must not replace the recovered cache')
  assert.equal(result.label, labelAt(now))
  assert.deepEqual(cursors, ['0', '1', '1'])
  assert.equal(result.writes, 2, 'empty poll after successful retry must not write again')
  assert.equal(result.openDatabases, 0, 'failed transactions must not leak database connections')
})

test('accepted tasks stay visible when cache persistence fails and the relay goes offline', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const { receiver, message } = await completedMessage()
  let polls = 0
  const result = await openPage(t, { ...session, key: receiver, snapshots: [] }, async () => {
    if (++polls === 1) return { ok: true, json: async () => ({ messages: [message] }) }
    throw Error('offline')
  }, {
    failWrites: 1, additionalPolls: 1,
    afterFirstPoll(page) {
      assert.equal(page.error, 'Temporary database write failure')
      assert.equal(page.saved.lastSequence, 0, 'the old cache must not be mistaken for a commit')
      assert.equal(page.emptyStateHidden, true, 'the task list must leave its empty state')
      assert.equal(page.updatedLabel, labelAt(now), 'the received snapshot must be rendered before persistence')
    },
  })
  assert.equal(result.label, labelAt(now))
  assert.equal(result.saved.lastSequence, 1)
})

test('commit aborts without request errors release both polling and disconnect', { timeout: 5_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const { receiver, message } = await completedMessage()
  let attempts = 0
  const result = await openPage(t, { ...session, key: receiver }, reply([message]), {
    failWrites: 1,
    failureEvent: 'onabort',
    beforeDeleteCommit() {
      if (++attempts === 1) throw Error('Delete aborted')
    },
    async afterFirstPoll(page) {
      assert.equal(page.error, 'Temporary database write failure')
      assert.equal(page.saved.lastSequence, 0)
      await page.disconnect()
      assert.equal(page.error, 'Delete aborted')
      assert.equal(page.replaced, false)
      await page.disconnect()
      assert.equal(page.replaced, true)
    },
  })
  assert.equal(result.saved, null)
  assert.equal(result.openDatabases, 0)
})

test('disconnect waits for an in-flight cache retry before clearing the session', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const { receiver, message } = await completedMessage()
  const retryStarted = Promise.withResolvers()
  const allowRetry = Promise.withResolvers()
  let polls = 0
  await openPage(t, { ...session, key: receiver }, async () => {
    if (++polls === 1) return { ok: true, json: async () => ({ messages: [message] }) }
    throw Error('offline')
  }, {
    failWrites: 1,
    async beforeWriteCommit(attempt) {
      assert.equal(attempt, 2)
      retryStarted.resolve()
      await allowRetry.promise
    },
    async afterFirstPoll(page) {
      page.startPoll()
      await retryStarted.promise
      const disconnect = page.disconnect()
      await new Promise((resolve) => setImmediate(resolve))
      assert.equal(page.deletes, 0, 'disconnect cannot delete before the outstanding put settles')
      allowRetry.resolve()
      await disconnect
      assert.equal(page.saved, null, 'the pending retry must not recreate the deleted pairing')
      assert.equal(page.deletes, 1)
      assert.equal(page.scheduledPolls, 1, 'the completed poll must not restart after disconnect')
      assert.equal(page.replaced, true)
    },
  })
})

test('a failed relay poll cannot start a dirty cache retry during disconnect', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const { receiver, message } = await completedMessage()
  const relayStarted = Promise.withResolvers()
  const relayReply = Promise.withResolvers()
  const deleteStarted = Promise.withResolvers()
  const allowDelete = Promise.withResolvers()
  let polls = 0
  await openPage(t, { ...session, key: receiver }, async () => {
    if (++polls === 1) return { ok: true, json: async () => ({ messages: [message] }) }
    relayStarted.resolve()
    return relayReply.promise
  }, {
    failWrites: 1,
    async beforeDeleteCommit() {
      deleteStarted.resolve()
      await allowDelete.promise
    },
    async afterFirstPoll(page) {
      page.startPoll()
      await relayStarted.promise
      const disconnect = page.disconnect()
      await deleteStarted.promise
      relayReply.reject(Error('offline'))
      await new Promise((resolve) => setImmediate(resolve))
      assert.equal(page.writes, 1, 'no retry may queue behind a pending delete')
      allowDelete.resolve()
      await disconnect
      assert.equal(page.saved, null)
      assert.equal(page.scheduledPolls, 1, 'disconnect cancels further polling')
      assert.equal(page.replaced, true)
    },
  })
})

for (const relayFails of [false, true]) {
  test(`failed disconnect stays paused when an outstanding relay read ${relayFails ? 'fails' : 'succeeds'}`, async (t) => {
    const reading = Promise.withResolvers()
    const finishRead = Promise.withResolvers()
    let polls = 0
    let deletes = 0
    await openPage(t, session, async () => {
      if (++polls === 2) { reading.resolve(); await finishRead.promise }
      return { ok: true, json: async () => ({ messages: [] }) }
    }, {
      beforeDeleteCommit() {
        if (++deletes === 1) throw Error('Delete failed')
      },
      async afterFirstPoll(page) {
        page.startPoll()
        await reading.promise
        await page.disconnect()
        assert.equal(page.error, 'Delete failed')
        if (relayFails) finishRead.reject(Error('Late relay failure'))
        else finishRead.resolve()
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(page.scheduledPolls, 1, 'the outstanding read must not restart polling')
        assert.equal(page.error, 'Delete failed', 'retain the actionable local cleanup error')
        assert.deepEqual(page.saved, session)
        await page.disconnect()
        assert.equal(page.replaced, true)
        assert.equal(page.saved, null)
        assert.equal(page.deletes, 2)
      },
    })
  })
}

test('a failed clear leaves the pairing intact and permits retrying disconnect', async (t) => {
  let attempts = 0
  await openPage(t, session, reply([]), {
    beforeDeleteCommit() {
      if (++attempts === 1) throw Error('Temporary database delete failure')
    },
    async afterFirstPoll(page) {
      await page.disconnect()
      assert.deepEqual(page.saved, session)
      assert.equal(page.replaced, false)
      assert.equal(page.error, 'Temporary database delete failure')
      await page.disconnect()
      assert.equal(page.saved, null)
      assert.equal(page.replaced, true)
    },
  })
})

for (const stage of ['headers', 'body']) {
  test(`a stalled relay ${stage} read times out and the next poll resumes`, async (t) => {
    const controllers = []
    const budgets = []
    t.mock.method(AbortSignal, 'timeout', (milliseconds) => {
      const controller = new AbortController()
      controllers.push(controller)
      budgets.push(milliseconds)
      return controller.signal
    })
    const stalled = Promise.withResolvers()
    const requests = []
    const initial = { ...session, lastSequence: 7, lastSnapshotAt: now }
    const result = await openPage(t, initial, async (url, { signal }) => {
      requests.push({ cursor: new URL(url).searchParams.get('after'), signal })
      if (requests.length > 1) return { ok: true, json: async () => ({ messages: [] }) }
      const wait = () => {
        stalled.resolve()
        return new Promise((_, reject) => signal?.addEventListener(
          'abort', () => reject(signal.reason), { once: true },
        ))
      }
      return stage === 'headers' ? wait() : { ok: true, json: wait }
    }, {
      async afterImport() {
        await stalled.promise
        assert.ok(requests[0].signal instanceof AbortSignal, 'the stalled request needs a deadline')
        assert.deepEqual(budgets, [15_000])
        controllers[0].abort(new Error('Synthetic relay read deadline'))
      },
      afterFirstPoll(page) {
        assert.equal(page.error, 'Synthetic relay read deadline')
        assert.deepEqual(page.saved, initial)
        assert.equal(page.scheduledPolls, 1)
      },
      additionalPolls: 1,
    })
    assert.deepEqual(requests.map(({ cursor }) => cursor), ['7', '7'])
    assert.deepEqual(budgets, [15_000, 15_000])
    assert.equal(requests[1].signal.aborted, false)
    assert.deepEqual(result.saved, initial)
    assert.equal(result.writes, 0)
  })
}
