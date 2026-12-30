import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import test from 'node:test'
import {
  assertTaskSnapshot,
  createDeviceIdentity,
  deriveSessionKey,
  encryptTaskSnapshot,
  type EncryptedEnvelope,
  type TaskSnapshot,
} from '../src/cross-device/protocol.ts'
import { applyEnvelopes } from '../src/cross-device/feed.ts'

const now = Date.parse('2026-08-15T00:00:00.000Z')

function tamperCiphertext(ciphertext: string): string {
  const bytes = Buffer.from(ciphertext, 'base64url')
  bytes[0] ^= 1
  return bytes.toString('base64url')
}

test('ciphertext tampering changes a decoded byte for every possible first byte', () => {
  for (let firstByte = 0; firstByte <= 255; firstByte += 1) {
    const original = Buffer.from([firstByte, 0x12, 0x34, 0x56])
    const ciphertext = original.toString('base64url')
    const tampered = tamperCiphertext(ciphertext)
    assert.notEqual(tampered, ciphertext)
    assert.deepEqual(Buffer.from(tampered, 'base64url'), Buffer.from([firstByte ^ 1, 0x12, 0x34, 0x56]))
  }
})

interface Session {
  desktopKey: CryptoKey
  phoneKey: CryptoKey
  desktopId: string
  mailboxId: string
}

async function establishSession(seed: string): Promise<Session> {
  const desktop = await createDeviceIdentity(`desktop-identity-${seed}`)
  const phone = await createDeviceIdentity(`phone-identity-${seed.padEnd(5, '0')}`)
  const nonce = 'MDEyMzQ1Njc4OWFiY2RlZg'
  const pairingId = `pairing-identity-${seed}`
  return {
    desktopKey: await deriveSessionKey(desktop.privateKey, phone.publicKey, nonce, pairingId),
    phoneKey: await deriveSessionKey(phone.privateKey, desktop.publicKey, nonce, pairingId),
    desktopId: desktop.deviceId,
    mailboxId: `mailbox-identity-${seed}`,
  }
}

function snapshot(id: string, alias: string): TaskSnapshot {
  return {
    taskId: id,
    alias,
    state: 'running',
    stage: '构建快照',
    startedAt: new Date(now - 30_000).toISOString(),
    elapsedSeconds: 30,
  }
}

test('an expired envelope no longer wedges the poll cursor', async () => {
  const session = await establishSession('feed01')
  const expired = await encryptTaskSnapshot(session.desktopKey, snapshot('task-identity-feed00001', '过期快照'), {
    mailboxId: session.mailboxId,
    senderDeviceId: session.desktopId,
    sequence: 1,
  }, now - 10 * 60_000)
  const valid = await encryptTaskSnapshot(session.desktopKey, snapshot('task-identity-feed00002', '有效快照'), {
    mailboxId: session.mailboxId,
    senderDeviceId: session.desktopId,
    sequence: 2,
  }, now)

  const tasks = new Map<string, TaskSnapshot>()
  const result = await applyEnvelopes(
    { key: session.phoneKey, mailboxId: session.mailboxId, senderDeviceId: session.desktopId, lastSequence: 0 },
    tasks,
    [expired, valid],
    now + 1_000,
  )

  assert.equal(result.skipped, 1)
  assert.equal(result.accepted, 1)
  assert.equal(result.lastSequence, 2, 'the cursor must advance past the poisoned envelope')
  assert.equal(tasks.has('task-identity-feed00001'), false)
  assert.equal(tasks.get('task-identity-feed00002')?.alias, '有效快照')
})

test('an unauthenticated high sequence does not move the durable cursor', async () => {
  const session = await establishSession('feed00')
  const forged: EncryptedEnvelope = {
    ...(await encryptTaskSnapshot(session.desktopKey, snapshot('task-identity-feed00000', '伪造游标'), {
      mailboxId: session.mailboxId,
      senderDeviceId: session.desktopId,
      sequence: 2,
    }, now)),
  }
  forged.header = { ...forged.header, sequence: 9_999 }
  forged.ciphertext = tamperCiphertext(forged.ciphertext)
  const valid = await encryptTaskSnapshot(session.desktopKey, snapshot('task-identity-feed00009', '真实快照'), {
    mailboxId: session.mailboxId,
    senderDeviceId: session.desktopId,
    sequence: 2,
  }, now)

  const tasks = new Map<string, TaskSnapshot>()
  const result = await applyEnvelopes(
    { key: session.phoneKey, mailboxId: session.mailboxId, senderDeviceId: session.desktopId, lastSequence: 1 },
    tasks,
    [forged, valid],
    now + 1_000,
  )

  assert.equal(result.accepted, 1)
  assert.equal(result.skipped, 1)
  assert.equal(result.lastSequence, 2, 'a forged header sequence must not hide later authentic messages')
  assert.equal(tasks.get('task-identity-feed00009')?.alias, '真实快照')
})

test('a tampered envelope is skipped without starving newer messages', async () => {
  const session = await establishSession('feed02')
  const poisoned: EncryptedEnvelope = {
    ...(await encryptTaskSnapshot(session.desktopKey, snapshot('task-identity-feed00003', '被篡改'), {
      mailboxId: session.mailboxId,
      senderDeviceId: session.desktopId,
      sequence: 4,
    }, now)),
  }
  poisoned.ciphertext = tamperCiphertext(poisoned.ciphertext)
  const valid = await encryptTaskSnapshot(session.desktopKey, snapshot('task-identity-feed00004', '后续快照'), {
    mailboxId: session.mailboxId,
    senderDeviceId: session.desktopId,
    sequence: 5,
  }, now)

  const tasks = new Map<string, TaskSnapshot>()
  const result = await applyEnvelopes(
    { key: session.phoneKey, mailboxId: session.mailboxId, senderDeviceId: session.desktopId, lastSequence: 3 },
    tasks,
    [valid, poisoned],
    now + 1_000,
  )

  assert.equal(result.accepted, 1)
  assert.equal(result.skipped, 1)
  assert.equal(result.lastSequence, 5)
  assert.equal(tasks.has('task-identity-feed00003'), false)
  assert.equal(tasks.has('task-identity-feed00004'), true)
})

test('out-of-order delivery is applied in sequence order', async () => {
  const session = await establishSession('feed03')
  const first = await encryptTaskSnapshot(session.desktopKey, snapshot('task-identity-feed00005', '第一条'), {
    mailboxId: session.mailboxId,
    senderDeviceId: session.desktopId,
    sequence: 6,
  }, now)
  const second = await encryptTaskSnapshot(session.desktopKey, snapshot('task-identity-feed00006', '第二条'), {
    mailboxId: session.mailboxId,
    senderDeviceId: session.desktopId,
    sequence: 7,
  }, now)

  const tasks = new Map<string, TaskSnapshot>()
  const result = await applyEnvelopes(
    { key: session.phoneKey, mailboxId: session.mailboxId, senderDeviceId: session.desktopId, lastSequence: 5 },
    tasks,
    [second, first],
    now + 1_000,
  )

  assert.equal(result.accepted, 2)
  assert.equal(result.skipped, 0)
  assert.equal(result.lastSequence, 7)
  assert.equal(tasks.size, 2)
})

const taskId = 'task-identity-feed00007'
for (const [field, value] of [
  ['taskId', [taskId]], ['taskId', 1234567890123456],
  ['errorCode', ['queue-full']], ['errorCode', 42], ['errorCode', null], ['errorCode', false],
] as const) {
  test(`task snapshot rejects non-string ${field}: ${JSON.stringify(value)}`, () => {
    const payload = JSON.parse(JSON.stringify({ ...snapshot(taskId, 'Fixture'), [field]: value }))
    assert.throws(() => assertTaskSnapshot(payload), field === 'taskId' ? /taskId/ : /errorCode/)
  })
}
test('task snapshot keeps string IDs and optional string error codes', () => {
  const valid = snapshot('1234567890123456', 'Fixture')
  assert.doesNotThrow(() => assertTaskSnapshot(valid))
  assert.doesNotThrow(() => assertTaskSnapshot({ ...valid, errorCode: 'queue-full' }))
})
