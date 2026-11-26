// Phase 3 — server-side push-token ownership. One phone = one FCM token. When a
// different account signs in on the same phone and registers that token, the
// previous account's device record with the same token must be disabled on the
// SERVER, so the phone never receives the previous account's notifications —
// even if the client-side cleanup on sign-out didn't run (other sign-out path,
// offline, crash, old app build). Firestore emulator + the real modules
// (deviceOwnership.js, notification engine) with a fake FCM sender.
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
const { FieldValue, Timestamp } = require('firebase-admin/firestore')
const app = admin.initializeApp({ projectId: PROJECT }, 'phase3-device-ownership')
const db = app.firestore()
const { makeNotificationEngine } = require(path.join(FUNCTIONS, 'notifications', 'engine.js'))
const ownership = () => require(path.join(FUNCTIONS, 'deviceOwnership.js')).makeDeviceOwnership({ db, FieldValue })

const sent = []
const messaging = { async sendEachForMulticast(msg) { sent.push(msg); return { successCount: msg.tokens.length, failureCount: 0, responses: msg.tokens.map(() => ({ success: true })) } } }
const engine = makeNotificationEngine({ db, messaging, FieldValue, now: () => Date.now(), callActionUrl: 'https://example.test/callAction' })
const dev = (uid, id) => db.doc(`users/${uid}/devices/${id}`)
const data = async (ref) => (await ref.get()).data()
// What the trigger receives for a device write.
const write = async (uid, id, fields) => {
  const before = (await dev(uid, id).get()).data() || null
  await dev(uid, id).set({ platform: 'android', createdAt: Timestamp.now(), ...fields }, { merge: true })
  const after = await data(dev(uid, id))
  return ownership().onDeviceWritten({ before, after, params: { uid, deviceId: id } })
}

beforeEach(async () => {
  sent.length = 0
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  for (const u of ['alice', 'bob', 'cy']) await db.doc(`users/${u}`).set({ displayName: u, verifiedCampus: true })
})
afterAll(() => app.delete())

describe('push-token ownership', () => {
  test('reproduction: before, the same token under two accounts means the phone gets BOTH accounts\' notifications', async () => {
    // Raw state the bug leaves behind (no trigger run): Alice never released the phone, Bob registered it.
    await dev('alice', 'phone-1').set({ fcmToken: 'TOKEN-PHONE', enabled: true })
    await dev('bob', 'phone-1').set({ fcmToken: 'TOKEN-PHONE', enabled: true })
    await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'cy', data: {} })
    expect(sent.some((s) => s.tokens.includes('TOKEN-PHONE'))).toBe(true) // Alice's notification reaches Bob's phone
  })

  test("when Bob registers the phone's token, Alice's record with that token is disabled; Bob's stays enabled", async () => {
    await write('alice', 'phone-1', { fcmToken: 'TOKEN-PHONE', enabled: true })
    const r = await write('bob', 'phone-1', { fcmToken: 'TOKEN-PHONE', enabled: true })
    expect(r.disabled).toBe(1)
    expect(await data(dev('alice', 'phone-1'))).toMatchObject({ enabled: false, disabledReason: 'token-reassigned' })
    expect(await data(dev('bob', 'phone-1'))).toMatchObject({ enabled: true })
    sent.length = 0
    await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'cy', data: {} })
    expect(sent.some((s) => s.tokens.includes('TOKEN-PHONE'))).toBe(false) // Alice's notifications no longer reach the phone
    await engine.notify({ recipientUid: 'bob', type: 'follow', actorUid: 'cy', data: {} })
    expect(sent.some((s) => s.tokens.includes('TOKEN-PHONE'))).toBe(true) // Bob's do
  })

  test('only the SAME token is affected: other devices of either account keep working', async () => {
    await write('alice', 'phone-1', { fcmToken: 'TOKEN-PHONE', enabled: true })
    await write('alice', 'tablet-1', { fcmToken: 'TOKEN-TABLET', enabled: true })
    await write('bob', 'laptop-1', { fcmToken: 'TOKEN-OTHER', enabled: true })
    await write('bob', 'phone-1', { fcmToken: 'TOKEN-PHONE', enabled: true })
    expect((await data(dev('alice', 'tablet-1'))).enabled).toBe(true)
    expect((await data(dev('bob', 'laptop-1'))).enabled).toBe(true)
  })

  test('Alice signing back in on the phone takes the token back (and Bob\'s record is disabled)', async () => {
    await write('alice', 'phone-1', { fcmToken: 'TOKEN-PHONE', enabled: true })
    await write('bob', 'phone-1', { fcmToken: 'TOKEN-PHONE', enabled: true })
    await write('alice', 'phone-1', { fcmToken: 'TOKEN-PHONE', enabled: true })
    expect((await data(dev('alice', 'phone-1'))).enabled).toBe(true)
    expect(await data(dev('bob', 'phone-1'))).toMatchObject({ enabled: false, disabledReason: 'token-reassigned' })
  })

  test('no-ops: a disabled record, a record without a token, and an unchanged token do nothing', async () => {
    await write('alice', 'phone-1', { fcmToken: 'TOKEN-PHONE', enabled: true })
    expect((await write('bob', 'phone-1', { fcmToken: 'TOKEN-PHONE', enabled: false })).disabled).toBe(0)
    expect((await write('cy', 'phone-9', { enabled: true })).disabled).toBe(0)
    expect((await data(dev('alice', 'phone-1'))).enabled).toBe(true)
    const r = await ownership().onDeviceWritten({ before: { fcmToken: 'T', enabled: true }, after: { fcmToken: 'T', enabled: true, lastSeenAt: 1 }, params: { uid: 'alice', deviceId: 'phone-1' } })
    expect(r.disabled).toBe(0)
  })
})
