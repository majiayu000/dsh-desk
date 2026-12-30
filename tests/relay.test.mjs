import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { fork, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  assertRelayListenSafe,
  createRelayServer,
  isLoopbackBindHost,
} from '../relay/server.mjs'

async function request(base, path, options = {}) {
  const response = await fetch(`${base}${path}`, options)
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

test('relay accepts only opaque envelopes and separates capabilities', async (context) => {
  const server = createRelayServer({ allowedOrigin: 'https://companion.example.test', adminToken: 'a'.repeat(43) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  context.after(() => server.close())
  const address = server.address()
  assert(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`

  assert.equal((await request(base, '/healthz')).status, 200)
  assert.equal((await request(base, '/v1/mailboxes', { method: 'POST' })).status, 401)
  const created = await request(base, '/v1/mailboxes', {
    method: 'POST',
    headers: { Authorization: `Bearer ${'a'.repeat(43)}` },
  })
  assert.equal(created.status, 201)
  const { mailboxId, pairingId, readToken, writeToken, pairingToken } = created.body

  const pairing = {
    deviceId: 'phone-identity-00001',
    deviceName: 'My phone',
    fingerprint: 'fingerprint-00000001',
    publicKey: { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) },
  }
  const pairPath = `/v1/pairings/${pairingId}/response`
  assert.equal((await request(base, pairPath, {
    method: 'POST',
    headers: { Authorization: `Bearer ${pairingToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(pairing),
  })).status, 202)
  assert.equal((await request(base, pairPath, {
    method: 'POST',
    headers: { Authorization: `Bearer ${pairingToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(pairing),
  })).status, 401)
  assert.deepEqual((await request(base, pairPath, {
    headers: { Authorization: `Bearer ${writeToken}` },
  })).body, pairing)

  const envelope = {
    header: {
      protocolVersion: 1,
      messageId: 'message-identity-0001',
      mailboxId,
      senderDeviceId: 'desktop-identity-0001',
      sequence: 1,
      kind: 'task.snapshot',
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    },
    iv: 'a'.repeat(16),
    ciphertext: 'b'.repeat(64),
  }
  const messagePath = `/v1/mailboxes/${mailboxId}/messages`
  assert.equal((await request(base, messagePath, {
    method: 'POST',
    headers: { Authorization: `Bearer ${readToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(envelope),
  })).status, 401)
  assert.equal((await request(base, messagePath, {
    method: 'POST',
    headers: { Authorization: `Bearer ${writeToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...envelope, prompt: 'relay must reject plaintext fields' }),
  })).status, 400)
  assert.equal((await request(base, messagePath, {
    method: 'POST',
    headers: { Authorization: `Bearer ${writeToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(envelope),
  })).status, 202)
  const messages = await request(base, `${messagePath}?after=0`, {
    headers: { Authorization: `Bearer ${readToken}` },
  })
  assert.deepEqual(messages.body.messages, [envelope])
  assert.equal(JSON.stringify(messages.body).includes('relay must reject'), false)
})

test('relay rejects an expired one-time pairing capability', async (context) => {
  const server = createRelayServer({ pairingTtlMs: 1 })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  context.after(() => server.close())
  const address = server.address()
  assert(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  const created = await request(base, '/v1/mailboxes', { method: 'POST' })
  await new Promise((resolve) => setTimeout(resolve, 5))
  const response = await request(base, `/v1/pairings/${created.body.pairingId}/response`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${created.body.pairingToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: 'phone-identity-00002',
      deviceName: 'Expired phone',
      fingerprint: 'fingerprint-00000002',
      publicKey: { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) },
    }),
  })
  assert.equal(response.status, 401)
})

test('relay bounds mailbox storage and reclaims idle capacity', async (context) => {
  let currentTime = 1_000
  const server = createRelayServer({
    maxMailboxes: 2,
    mailboxIdleTtlMs: 1_000,
    now: () => currentTime,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  context.after(() => server.close())
  const address = server.address()
  assert(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`

  const first = await request(base, '/v1/mailboxes', { method: 'POST' })
  const second = await request(base, '/v1/mailboxes', { method: 'POST' })
  assert.equal(first.status, 201)
  assert.equal(second.status, 201)
  assert.deepEqual(
    await request(base, '/v1/mailboxes', { method: 'POST' }),
    { status: 503, body: { error: 'mailbox-capacity-reached' } },
  )

  currentTime += 1_000
  assert.equal((await request(base, '/v1/mailboxes', { method: 'POST' })).status, 201)
  assert.equal((await request(base, `/v1/mailboxes/${first.body.mailboxId}/messages`)).status, 404)
  assert.equal((await request(base, `/v1/pairings/${second.body.pairingId}/response`)).status, 404)
})

test('relay rejects invalid resource limits before listening', () => {
  assert.throws(() => createRelayServer({ maxMailboxes: 0 }), /maxMailboxes/u)
  assert.throws(() => createRelayServer({ mailboxIdleTtlMs: 0 }), /mailboxIdleTtlMs/u)
  assert.throws(() => createRelayServer({ pairingTtlMs: 0 }), /pairingTtlMs/u)
  assert.throws(() => createRelayServer({ now: 1 }), /now/u)
})

test('listen safety treats loopback as token-optional and wildcards as non-loopback', () => {
  assert.equal(isLoopbackBindHost('127.0.0.1'), true)
  assert.equal(isLoopbackBindHost('127.0.0.2'), true)
  assert.equal(isLoopbackBindHost('localhost'), false)
  assert.equal(isLoopbackBindHost('::1'), true)
  assert.equal(isLoopbackBindHost('[::1]'), false)
  assert.equal(isLoopbackBindHost(' 127.0.0.1 '), false)
  assert.equal(isLoopbackBindHost('127.01.0.1'), false)
  assert.equal(isLoopbackBindHost('0.0.0.0'), false)
  assert.equal(isLoopbackBindHost('::'), false)
  assert.equal(isLoopbackBindHost('192.168.1.10'), false)

  assert.doesNotThrow(() => assertRelayListenSafe({ host: '127.0.0.1', adminToken: null }))
  assert.doesNotThrow(() => assertRelayListenSafe({
    host: '0.0.0.0',
    adminToken: 'a'.repeat(43),
  }))
  assert.doesNotThrow(() => assertRelayListenSafe({
    host: '::',
    adminToken: null,
    allowInsecure: true,
  }))
  assert.throws(
    () => assertRelayListenSafe({ host: '0.0.0.0', adminToken: null }),
    /RELAY_ADMIN_TOKEN/u,
  )
  assert.throws(
    () => assertRelayListenSafe({ host: '::', adminToken: null }),
    /non-loopback/u,
  )
  assert.throws(
    () => assertRelayListenSafe({ host: '10.0.0.5', adminToken: null }),
    /RELAY_ALLOW_INSECURE/u,
  )
})

test('relay validates envelope expiry after the request body completes', async (context) => {
  const times = [0, 1_000, 1_400, 1_600]
  const server = createRelayServer({ now: () => times.shift() ?? 1_600 })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  context.after(() => server.close())
  const address = server.address()
  assert(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  const created = await request(base, '/v1/mailboxes', { method: 'POST' })
  const envelope = {
    header: {
      protocolVersion: 1,
      messageId: 'message-identity-0002',
      mailboxId: created.body.mailboxId,
      senderDeviceId: 'desktop-identity-0002',
      sequence: 1,
      kind: 'task.snapshot',
      createdAt: new Date(1_000).toISOString(),
      expiresAt: new Date(1_500).toISOString(),
    },
    iv: 'a'.repeat(16),
    ciphertext: 'b'.repeat(64),
  }

  const response = await request(base, `/v1/mailboxes/${created.body.mailboxId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${created.body.writeToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(envelope),
  })
  assert.deepEqual(response, { status: 400, body: { error: 'invalid-envelope' } })
})

test('relay rechecks one-time pairing expiry after the request body completes', async (context) => {
  const times = [0, 1_000, 1_100, 1_300]
  const server = createRelayServer({ pairingTtlMs: 200, now: () => times.shift() ?? 1_300 })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  context.after(() => server.close())
  const address = server.address()
  assert(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  const created = await request(base, '/v1/mailboxes', { method: 'POST' })

  const response = await request(base, `/v1/pairings/${created.body.pairingId}/response`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${created.body.pairingToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: 'phone-identity-00003',
      deviceName: 'Late phone',
      fingerprint: 'fingerprint-00000003',
      publicKey: { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) },
    }),
  })
  assert.deepEqual(response, { status: 401, body: { error: 'pairing-capability-invalid' } })
})

// Exercise the CLI with real sockets while keeping resolver results deterministic.
async function startRelay(context, host, { adminToken = '', allowInsecure = '', port = 0 } = {}) {
  const preload = `
    import dns from 'node:dns'
    import { Server } from 'node:net'
    const lookup = dns.lookup
    dns.lookup = (host, options, callback) => {
      if (['[::1]', 'localhost', ' 127.0.0.1 '].includes(host)) {
        const address = { address: '0.0.0.0', family: 4 }
        process.nextTick(() => callback(null, options.all ? [address] : address.address, 4))
        return
      }
      return lookup(host, options, callback)
    }
    const listen = Server.prototype.listen
    Server.prototype.listen = function (...args) {
      this.once('listening', () => process.send({ address: this.address() }))
      return listen.apply(this, args)
    }
  `
  const child = fork(fileURLToPath(new URL('../relay/server.mjs', import.meta.url)), [], {
    execArgv: ['--import', `data:text/javascript,${encodeURIComponent(preload)}`],
    env: {
      ...process.env,
      RELAY_HOST: host,
      RELAY_PORT: String(port),
      RELAY_ADMIN_TOKEN: adminToken,
      RELAY_ALLOW_INSECURE: allowInsecure,
      NODE_OPTIONS: '',
    },
    silent: true,
  })
  let stdout = ''
  let stderr = ''
  const announcement = new Promise((resolve) => {
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      if (stdout.includes('\n')) resolve()
    })
  })
  child.stderr.on('data', (chunk) => { stderr += chunk })
  const closed = once(child, 'close')
  context.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
  })
  let timer
  try {
    const result = await Promise.race([
      once(child, 'message').then(async ([message]) => {
        await announcement
        return { address: message.address }
      }),
      closed.then(([code]) => ({ code })),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('relay startup timed out')), 10_000)
      }),
    ])
    return { ...result, stdout, stderr }
  } finally {
    clearTimeout(timer)
  }
}

for (const host of ['[::1]', 'localhost', ' 127.0.0.1 ']) {
  test(`relay CLI rejects DNS-backed token-optional host ${JSON.stringify(host)}`, async (context) => {
    const result = await startRelay(context, host)
    if (result.address) {
      const response = await request(`http://127.0.0.1:${result.address.port}`, '/v1/mailboxes', { method: 'POST' })
      assert.fail(`unsafe relay bound ${result.address.address} and returned ${response.status}`)
    }
    assert.equal(result.code, 1)
    assert.match(result.stderr, /Refusing to bind.*RELAY_ADMIN_TOKEN/u)
    assert.doesNotMatch(result.stdout, /listening/u)
  })
}

for (const host of ['127.0.0.1', '::1']) {
  test(`relay CLI permits literal loopback ${host} without an admin token`, async (context) => {
    const result = await startRelay(context, host)
    assert.equal(result.address?.address, host, result.stderr)
    const base = `http://${host === '::1' ? '[::1]' : host}:${result.address.port}`
    assert.equal(result.stdout.split(/\r?\n/u)[0], `DSH Desk opaque relay listening on ${base}`)
    assert.equal((await request(base, '/v1/mailboxes', { method: 'POST' })).status, 201)
  })
}

test('relay CLI keeps admin authentication on a DNS-resolved non-loopback bind', async (context) => {
  const adminToken = 'a'.repeat(43)
  const result = await startRelay(context, '[::1]', { adminToken })
  assert.equal(result.address?.address, '0.0.0.0', result.stderr)
  const base = `http://127.0.0.1:${result.address.port}`
  assert.equal((await request(base, '/v1/mailboxes', { method: 'POST' })).status, 401)
  assert.equal((await request(base, '/v1/mailboxes', {
    method: 'POST', headers: { Authorization: `Bearer ${adminToken}` },
  })).status, 201)
})

test('relay CLI preserves the explicit insecure escape hatch', async (context) => {
  const result = await startRelay(context, '[::1]', { allowInsecure: '1' })
  assert.equal(result.address?.address, '0.0.0.0', result.stderr)
  assert.equal((await request(`http://127.0.0.1:${result.address.port}`, '/v1/mailboxes', { method: 'POST' })).status, 201)
})

test('relay CLI reports a listen error and exits before serving', async (context) => {
  const occupied = createRelayServer()
  occupied.listen(0, '127.0.0.1')
  await once(occupied, 'listening')
  context.after(() => occupied.close())
  const { code, stderr, stdout } = await startRelay(context, '127.0.0.1', { port: occupied.address().port })
  assert.equal(code, 1)
  assert.match(stderr, /EADDRINUSE/u)
  assert.doesNotMatch(stderr, /Unhandled 'error' event/u)
  assert.doesNotMatch(stdout, /listening/u)
})

test('relay CLI treats blank ports as unset and preserves explicit zero', () => {
  const cli = fileURLToPath(new URL('../relay/server.mjs', import.meta.url))
  // Capture the number passed by the real CLI, without opening a socket.
  const probe = `
    import { Server } from 'node:net'
    import { pathToFileURL } from 'node:url'
    Server.prototype.listen = function (port) { console.log('requested-port=' + port); return this }
    await import(pathToFileURL(process.argv[1]).href)
  `
  for (const [raw, expected] of [[undefined, 8787], ['', 8787], ['  \t', 8787], ['0', 0], ['18787', 18787]]) {
    const env = { ...process.env, RELAY_HOST: '127.0.0.1', RELAY_ADMIN_TOKEN: '', RELAY_ALLOW_INSECURE: '' }
    if (raw === undefined) delete env.RELAY_PORT
    else env.RELAY_PORT = raw
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', probe, cli], {
      env, encoding: 'utf8', timeout: 10_000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), 'requested-port=' + expected, JSON.stringify(raw))
  }
})
