// Phase 3.5: push-token ownership under real event delivery. Firestore triggers
// are at-least-once and unordered: an event can arrive late, twice (retries),
// or while another account's event for the same token is being processed. The
// trigger must never disable the record that CURRENTLY owns the token (the most
// recent enabled registration). Each event's payload is a snapshot from when it
// fired, so the handler has to re-read current state before acting.
// Firestore emulator + the real deviceOwnership.js + the real notification engine.
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

vi.setConfig({ testTimeout: 60000, hookTimeout: 90000 })

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { FieldValue } = require('firebase-admin/firestore')
const app = admin.initializeApp({ projectId: PROJECT }, 'phase3_5-device-ownership-races')
const db = app.firestore()
const { makeNotificationEngine } = require(path.join(FUNCTIONS, 'notifications', 'engine.js'))
const { makeDeviceOwnership } = require(path.join(FUNCTIONS, 'deviceOwnership.js'))
const ownership = makeDeviceOwnership({ db, FieldValue })

const sent = []
const messaging = { async sendEachForMulticast(msg) { sent.push(msg); return { successCount: msg.tokens.length, failureCount: 0, responses: msg.tokens.map(() => ({ success: true })) } } }
const engine = makeNotificationEngine({ db, messaging, FieldValue, now: () => Date.now(), callActionUrl: 'https://example.test/callAction' })
const dev = (uid, id) => db.doc(`users/${uid}/devices/${id}`)
const data = async (ref) => (await ref.get()).data()
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

// What the app does (deviceService.registerDevice): every registration writes
// enabled + token + server timestamps. Returns the trigger EVENT for that write
// (a snapshot of the document as it was right after it), without running it.
async function register(uid, id, token) {
  const ref = dev(uid, id)
  const before = (await ref.get()).data() || null
  await ref.set({ platform: 'android', fcmToken: token, enabled: true, updatedAt: FieldValue.serverTimestamp(), lastSeenAt: FieldValue.serverTimestamp() }, { merge: true })
  await pause(5) // distinct server timestamps, as between two real registrations
  return { before, after: await data(ref), params: { uid, deviceId: id } }
}
// What logOut does on the phone (deviceService.disableDevice).
async function release(uid, id) {
  await dev(uid, id).update({ enabled: false, updatedAt: FieldValue.serverTimestamp() })
}
const run = (event) => ownership.onDeviceWritten(event)
const enabled = async (uid, id) => (await data(dev(uid, id)))?.enabled
async function pushReaches(uid, token) {
  sent.length = 0
  await engine.notify({ recipientUid: uid, type: 'follow', actorUid: 'cy', data: {} })
  return sent.some((s) => s.tokens.includes(token))
}

beforeEach(async () => {
  sent.length = 0
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  for (const u of ['alice', 'bob', 'cy']) await db.doc(`users/${u}`).set({ displayName: u, verifiedCampus: true })
})
afterAll(() => app.delete())

describe('push-token ownership: delayed, duplicate and out-of-order events', () => {
  test("out of order: Alice's OLD registration event processed after Bob's must not disable Bob (the current owner)", async () => {
    const aliceEvent = await register('alice', 'phone', 'T')
    const bobEvent = await register('bob', 'phone', 'T')
    await run(bobEvent) // Bob takes the token
    expect(await enabled('alice', 'phone')).toBe(false)
    const late = await run(aliceEvent) // delayed / retried delivery of Alice's earlier event
    expect(late.disabled).toBe(0)
    expect(await enabled('bob', 'phone')).toBe(true)
    expect(await pushReaches('bob', 'T')).toBe(true)
    expect(await pushReaches('alice', 'T')).toBe(false)
  })

  test("out of order, before Bob's event is processed: Alice's stale event is superseded and does nothing; Bob's then wins", async () => {
    const aliceEvent = await register('alice', 'phone', 'T')
    const bobEvent = await register('bob', 'phone', 'T')
    expect((await run(aliceEvent)).disabled).toBe(0) // Bob's newer registration owns the token
    expect(await enabled('bob', 'phone')).toBe(true)
    expect((await run(bobEvent)).disabled).toBe(1)
    expect(await enabled('alice', 'phone')).toBe(false)
    expect(await enabled('bob', 'phone')).toBe(true)
  })

  test('duplicate delivery of the same event is idempotent', async () => {
    await register('alice', 'phone', 'T')
    const bobEvent = await register('bob', 'phone', 'T')
    expect((await run(bobEvent)).disabled).toBe(1)
    expect((await run(bobEvent)).disabled).toBe(0)
    expect((await run(bobEvent)).disabled).toBe(0)
    expect(await data(dev('alice', 'phone'))).toMatchObject({ enabled: false, disabledReason: 'token-reassigned' })
    expect(await enabled('bob', 'phone')).toBe(true)
  })

  test('concurrent: both events processed at the same time leave exactly the newest registration enabled', async () => {
    const aliceEvent = await register('alice', 'phone', 'T')
    const bobEvent = await register('bob', 'phone', 'T')
    await Promise.all([run(aliceEvent), run(bobEvent), run(aliceEvent), run(bobEvent)])
    expect(await enabled('alice', 'phone')).toBe(false)
    expect(await enabled('bob', 'phone')).toBe(true)
  })

  test('three accounts on the same phone, events delivered in reverse: only the last account keeps the token', async () => {
    const a = await register('alice', 'phone', 'T')
    const b = await register('bob', 'phone', 'T')
    const c = await register('cy', 'phone', 'T')
    for (const e of [c, b, a, b, c]) await run(e)
    expect(await enabled('alice', 'phone')).toBe(false)
    expect(await enabled('bob', 'phone')).toBe(false)
    expect(await enabled('cy', 'phone')).toBe(true)
  })

  test("never disables a token that has since been reassigned: Bob's late event after Alice took the phone back", async () => {
    await register('alice', 'phone', 'T')
    const bobEvent = await register('bob', 'phone', 'T')
    await run(bobEvent)
    const aliceAgain = await register('alice', 'phone', 'T') // Alice signs in again on the phone
    await run(aliceAgain)
    expect(await enabled('bob', 'phone')).toBe(false)
    expect((await run(bobEvent)).disabled).toBe(0) // retry of Bob's old event
    expect(await enabled('alice', 'phone')).toBe(true)
    expect(await pushReaches('alice', 'T')).toBe(true)
  })

  test("a stale event whose record has since been released, deleted or moved to another token does nothing", async () => {
    await register('alice', 'phone', 'T')
    const bobEvent = await register('bob', 'phone', 'T')
    await release('bob', 'phone') // Bob signed out before the event was processed
    expect((await run(bobEvent)).disabled).toBe(0)
    expect(await enabled('alice', 'phone')).toBe(true)

    const bobEvent2 = await register('bob', 'phone', 'T')
    await register('bob', 'phone', 'T2') // the phone got a new FCM token
    expect((await run(bobEvent2)).disabled).toBe(0)
    expect(await enabled('alice', 'phone')).toBe(true)

    const bobEvent3 = await register('bob', 'tablet', 'T')
    await dev('bob', 'tablet').delete()
    expect((await run(bobEvent3)).disabled).toBe(0)
    expect(await enabled('alice', 'phone')).toBe(true)
  })

  test('unchanged behaviour: the same account owning the token on two records is never touched; unrelated tokens are untouched', async () => {
    await register('alice', 'phone', 'T')
    await register('alice', 'old-install', 'T')
    await register('alice', 'tablet', 'TAB')
    const bobEvent = await register('bob', 'laptop', 'LAP')
    const aliceEvent = await register('alice', 'phone', 'T')
    expect((await run(aliceEvent)).disabled).toBe(0)
    expect((await run(bobEvent)).disabled).toBe(0)
    for (const [u, d] of [['alice', 'phone'], ['alice', 'old-install'], ['alice', 'tablet'], ['bob', 'laptop']]) expect(await enabled(u, d)).toBe(true)
  })
})
