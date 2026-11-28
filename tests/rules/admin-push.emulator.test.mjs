// Pre-deployment feature 1 · Admin push notifications (functions/functions/adminPush.js)
// against the Firestore emulator with the REAL firestore.rules. FCM is faked
// (FCM can't be emulated): we assert exactly what would be sent, to whom, and
// that nothing private is in it.
//  - rules: no client (not even an admin) can read/write admin push tokens,
//    events or throttle state; user device tokens stay where they were;
//  - registration needs an active enrolled device owned by the session's uid;
//    token reassignment between admin devices; unregister; revoke;
//  - delivery re-checks the device at send time; stale tokens are disabled;
//  - idempotent per event; throttled per kind with a "N new" count;
//  - payload: fixed generic copy + opaque ids only (no names/reasons/text);
//  - trigger adapters map each source to the right kind/section;
//  - index.js: register/unregister callables refuse without a valid session.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import path from 'node:path'
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore'
import { denied, FUNCTIONS, makeHarness, requireFn } from './phase4a-helpers.mjs'

const h = makeHarness('admin-push')
const { adb, as, FieldValue } = h
const { Timestamp } = requireFn('firebase-admin/firestore')
const { makeAdminPush, ADMIN_PUSH_KINDS, reportKind } = requireFn(path.join(FUNCTIONS, 'adminPush.js'))

const DEV_A = 'a'.repeat(32)
const DEV_B = 'b'.repeat(32)
const TOKEN_A = 'tokA_' + 'x'.repeat(140)
const TOKEN_B = 'tokB_' + 'y'.repeat(140)

function fakeMessaging({ failTokens = {} } = {}) {
  const sent = []
  return {
    sent,
    sendEachForMulticast: async (msg) => {
      sent.push(msg)
      return { responses: msg.tokens.map((t) => (failTokens[t] ? { success: false, error: { code: failTokens[t] } } : { success: true })) }
    }
  }
}
let clock = 1_800_000_000_000
const push = (messaging) => makeAdminPush({ db: adb, messaging, FieldValue, Timestamp, now: () => clock })
const session = (deviceId, uid = 'owner') => ({ createdByUid: uid, deviceId })

beforeEach(async () => {
  await h.reset()
  clock += 10 * 60 * 1000
  await adb.doc(`adminDevices/${DEV_A}`).set({ ownerUid: 'owner', status: 'active', label: 'Phone' })
  await adb.doc(`adminDevices/${DEV_B}`).set({ ownerUid: 'owner', status: 'active', label: 'Laptop' })
})
afterAll(() => h.close())

describe('rules: admin push data is server-only', () => {
  test('no client can read or write admin push tokens, events or throttle state', async () => {
    await adb.doc(`adminPushDevices/${DEV_A}`).set({ adminUid: 'owner', fcmToken: TOKEN_A, enabled: true })
    await adb.doc('adminPushEvents/e1').set({ kind: 'user_report' })
    await adb.doc('adminPushState/user_report').set({ pending: 0 })
    for (const uid of ['owner', 'mallory']) {
      const c = as(uid)
      await denied(getDoc(doc(c, `adminPushDevices/${DEV_A}`)))
      await denied(getDocs(collection(c, 'adminPushDevices')))
      await denied(setDoc(doc(c, `adminPushDevices/${DEV_B}`), { adminUid: uid, fcmToken: TOKEN_B, enabled: true }))
      await denied(getDoc(doc(c, 'adminPushEvents/e1')))
      await denied(setDoc(doc(c, 'adminPushEvents/forged'), { kind: 'user_report' }))
      await denied(setDoc(doc(c, 'adminPushState/user_report'), { lastSentAt: 0 }))
    }
  })
})

describe('registration', () => {
  test('registers the enrolled device of the session; same token moving to another admin device disables the old record', async () => {
    const p = push(fakeMessaging())
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A, platform: 'android' })
    expect((await adb.doc(`adminPushDevices/${DEV_A}`).get()).data()).toMatchObject({ adminUid: 'owner', fcmToken: TOKEN_A, enabled: true, platform: 'android' })
    await p.registerDevice(session(DEV_B), { fcmToken: TOKEN_A })
    expect((await adb.doc(`adminPushDevices/${DEV_A}`).get()).data()).toMatchObject({ enabled: false, disabledReason: 'token-reassigned' })
    expect((await adb.doc(`adminPushDevices/${DEV_B}`).get()).data()).toMatchObject({ enabled: true })
  })
  test('token refresh updates the same device record', async () => {
    const p = push(fakeMessaging())
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A })
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_B })
    const all = await adb.collection('adminPushDevices').get()
    expect(all.size).toBe(1)
    expect(all.docs[0].data().fcmToken).toBe(TOKEN_B)
  })
  test('refuses a revoked device, a device owned by someone else, and junk tokens', async () => {
    const p = push(fakeMessaging())
    await adb.doc(`adminDevices/${DEV_B}`).update({ status: 'revoked' })
    await expect(p.registerDevice(session(DEV_B), { fcmToken: TOKEN_B })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(p.registerDevice(session(DEV_A, 'mallory'), { fcmToken: TOKEN_B })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(p.registerDevice(session(DEV_A), { fcmToken: 'short' })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(p.registerDevice(session(DEV_A), { fcmToken: 'x'.repeat(30) + ' <script>' })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(p.registerDevice({ createdByUid: 'owner', deviceId: '../users/x' }, { fcmToken: TOKEN_A })).rejects.toMatchObject({ code: 'failed-precondition' })
    expect((await adb.collection('adminPushDevices').get()).size).toBe(0)
  })
  test('unregister (sign-out) and device revocation stop delivery', async () => {
    const m = fakeMessaging()
    const p = push(m)
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A })
    await p.registerDevice(session(DEV_B), { fcmToken: TOKEN_B })
    await p.unregisterDevice(session(DEV_A))
    await p.disableForDevice(DEV_B, 'device-revoked')
    const r = await p.notify({ kind: 'user_report', itemId: 'r1', eventId: 'report_r1' })
    expect(r.recipients).toBe(0)
    expect(m.sent).toEqual([])
  })
})

describe('delivery', () => {
  test('sends one generic, PII-free push to every active admin device, with an opaque item id to open', async () => {
    const m = fakeMessaging()
    const p = push(m)
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A })
    await p.registerDevice(session(DEV_B), { fcmToken: TOKEN_B })
    const r = await p.notify({ kind: 'profile_photo', itemId: 'sub123', eventId: 'photo_sub123' })
    expect(r).toMatchObject({ recipients: 2, sent: 2, failed: 0 })
    const msg = m.sent[0]
    expect(msg.tokens.sort()).toEqual([TOKEN_A, TOKEN_B].sort())
    expect(msg.notification).toEqual({ title: 'Profile photo to review', body: 'A new profile photo is waiting for review.' })
    expect(msg.data).toEqual({ type: 'admin_attention', kind: 'profile_photo', section: 'profile-photos', itemId: 'sub123', eventId: 'photo_sub123' })
    expect(msg.android).toMatchObject({ priority: 'high', notification: { channelId: 'admin_attention', tag: 'admin_profile_photo' } })
    // nothing but strings in data (FCM requirement) and no URLs/images
    expect(Object.values(msg.data).every((v) => typeof v === 'string')).toBe(true)
    expect(JSON.stringify(msg)).not.toMatch(/https?:|imageUrl|image|email|@/)
  })
  test('every kind uses fixed copy without user data', () => {
    for (const [kind, spec] of Object.entries(ADMIN_PUSH_KINDS)) {
      expect(spec.title.length).toBeLessThan(40)
      expect(spec.one).not.toMatch(/\{|\$/)
      expect(spec.many(3)).toMatch(/^3 /)
      expect(typeof spec.section).toBe('string')
      expect(kind).toMatch(/^[a-z_]+$/)
    }
  })
  test('re-checks the device at send time: a record whose device was revoked or re-owned is skipped and disabled', async () => {
    const m = fakeMessaging()
    const p = push(m)
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A })
    await p.registerDevice(session(DEV_B), { fcmToken: TOKEN_B })
    await adb.doc(`adminDevices/${DEV_B}`).update({ status: 'revoked' })
    await adb.doc(`adminDevices/${DEV_A}`).update({ ownerUid: 'someone-else' })
    const r = await p.notify({ kind: 'user_report', itemId: 'r1', eventId: 'report_r1' })
    expect(r.recipients).toBe(0)
    expect(m.sent).toEqual([])
    expect((await adb.doc(`adminPushDevices/${DEV_A}`).get()).data().disabledReason).toBe('device-not-active')
  })
  test('expired/invalid FCM tokens are disabled; valid ones keep working', async () => {
    const m = fakeMessaging({ failTokens: { [TOKEN_B]: 'messaging/registration-token-not-registered' } })
    const p = push(m)
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A })
    await p.registerDevice(session(DEV_B), { fcmToken: TOKEN_B })
    const r = await p.notify({ kind: 'content_report', itemId: 'r9', eventId: 'report_r9' })
    expect(r).toMatchObject({ sent: 1, failed: 1 })
    expect((await adb.doc(`adminPushDevices/${DEV_B}`).get()).data()).toMatchObject({ enabled: false, disabledReason: 'token-invalid' })
    expect((await adb.doc(`adminPushDevices/${DEV_A}`).get()).data().enabled).toBe(true)
  })
  test('a transport error is recorded, never thrown (no retry storm), and the event is not re-sent', async () => {
    const p = push({ sendEachForMulticast: async () => { throw Object.assign(new Error('boom'), { code: 'messaging/internal-error' }) } })
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A })
    await expect(p.notify({ kind: 'user_report', itemId: 'r1', eventId: 'report_r1' })).resolves.toMatchObject({ error: true })
    expect((await adb.doc('adminPushEvents/report_r1').get()).data().status).toBe('send-error')
  })
  test('no messaging (emulator) = dry run, recorded on the event', async () => {
    const p = push(null)
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A })
    await p.notify({ kind: 'brand_application', itemId: 'u1', eventId: 'brand_u1_1' })
    expect((await adb.doc('adminPushEvents/brand_u1_1').get()).data()).toMatchObject({ status: 'dry-run', recipients: 1 })
  })
})

describe('idempotency and throttling', () => {
  test('the same event (trigger retry / duplicate invocation) never sends twice', async () => {
    const m = fakeMessaging()
    const p = push(m)
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A })
    await p.notify({ kind: 'user_report', itemId: 'r1', eventId: 'report_r1' })
    clock += 5 * 60 * 1000
    const again = await p.notify({ kind: 'user_report', itemId: 'r1', eventId: 'report_r1' })
    expect(again).toEqual({ skipped: 'duplicate' })
    expect(m.sent).toHaveLength(1)
  })
  test('a burst of one kind becomes one push; the next one after the window says how many arrived', async () => {
    const m = fakeMessaging()
    const p = push(m)
    await p.registerDevice(session(DEV_A), { fcmToken: TOKEN_A })
    await p.notify({ kind: 'user_report', itemId: 'r1', eventId: 'report_r1' })
    for (let i = 2; i <= 4; i++) {
      clock += 1000
      expect(await p.notify({ kind: 'user_report', itemId: `r${i}`, eventId: `report_r${i}` })).toEqual({ coalesced: true })
    }
    // a different kind is not throttled by it
    await p.notify({ kind: 'profile_photo', itemId: 's1', eventId: 'photo_s1' })
    expect(m.sent).toHaveLength(2)
    clock += 2 * 60 * 1000
    await p.notify({ kind: 'user_report', itemId: 'r5', eventId: 'report_r5' })
    expect(m.sent).toHaveLength(3)
    expect(m.sent[2].notification.body).toBe('4 new user reports.')
  })
})

describe('trigger adapters', () => {
  test('each source maps to the right kind / section, and only actionable states notify', async () => {
    const p = push(null)
    expect(reportKind('product')).toBe('marketplace_report')
    expect(reportKind('user')).toBe('user_report')
    expect(reportKind('post')).toBe('content_report')
    expect(reportKind('app_problem')).toBe('app_problem')
    await p.onReportCreated({ after: { targetType: 'product', reason: 'Scam', details: 'secret details' }, params: { reportId: 'rp1' } })
    const ev = (await adb.doc('adminPushEvents/report_rp1').get()).data()
    expect(ev).toMatchObject({ kind: 'marketplace_report', itemId: 'rp1' })
    expect(JSON.stringify(ev)).not.toMatch(/Scam|secret details/)
    await p.onPhotoSubmissionCreated({ after: { status: 'pending', uid: 'bob' }, params: { submissionId: 's1' } })
    expect((await adb.doc('adminPushEvents/photo_s1').get()).exists).toBe(true)
    expect(await p.onPhotoSubmissionCreated({ after: { status: 'cancelled' }, params: { submissionId: 's2' } })).toBeNull()
    // brand application: only the transition INTO submitted
    expect(await p.onBrandApplicationWritten({ before: { status: 'submitted' }, after: { status: 'submitted' }, params: { uid: 'u1' } })).toBeNull()
    expect(await p.onBrandApplicationWritten({ before: null, after: { status: 'draft' }, params: { uid: 'u1' } })).toBeNull()
    await p.onBrandApplicationWritten({ before: { status: 'draft' }, after: { status: 'submitted', brandName: 'Chai Co', submittedAt: Timestamp.fromMillis(5) }, params: { uid: 'u1' } })
    const brand = (await adb.doc('adminPushEvents/brand_u1_5').get()).data()
    expect(brand).toMatchObject({ kind: 'brand_application' })
    expect(JSON.stringify(brand)).not.toMatch(/Chai Co/)
    await p.onVerificationRequestCreated({ after: { status: 'pending' }, params: { requestId: 'v1' } })
    await p.onCollegeRequestCreated({ after: { status: 'pending' }, params: { requestId: 'c1' } })
    await p.onAchievementCreated({ after: { status: 'pending' }, params: { uid: 'bob', submissionId: 'a1' } })
    for (const id of ['verify_v1', 'college_c1', 'achv_bob_a1']) expect((await adb.doc(`adminPushEvents/${id}`).get()).exists).toBe(true)
  })
})

describe('index.js wiring', () => {
  test('register/unregister callables refuse without a valid device-bound Admin session', async () => {
    process.env.GCLOUD_PROJECT = 'demo-campinity-rules'
    process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: 'demo-campinity-rules' })
    const fns = requireFn(path.join(FUNCTIONS, 'index.js'))
    for (const name of ['adminRegisterPushDevice', 'adminUnregisterPushDevice']) {
      await expect(fns[name].run({ data: { sessionToken: 'forged', fcmToken: TOKEN_A }, auth: { uid: 'owner' }, rawRequest: { headers: {} } })).rejects.toBeTruthy()
      await expect(fns[name].run({ data: { fcmToken: TOKEN_A }, auth: { uid: 'mallory' }, rawRequest: { headers: {} } })).rejects.toBeTruthy()
    }
    expect((await adb.collection('adminPushDevices').get()).size).toBe(0)
  })
  test('ordinary clients cannot create a notification by any other path: triggers are server-side Firestore events only', () => {
    const fns = requireFn(path.join(FUNCTIONS, 'index.js'))
    for (const name of ['adminPushOnPhotoSubmission', 'adminPushOnReport', 'adminPushOnVerificationRequest', 'adminPushOnCollegeRequest', 'adminPushOnAchievement']) {
      expect(fns[name].__endpoint.eventTrigger).toBeTruthy()
      expect(fns[name].__endpoint.callableTrigger).toBeUndefined()
    }
  })
})
