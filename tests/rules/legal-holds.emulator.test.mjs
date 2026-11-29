// Phase 2B — legal holds for photo-review records and verification documents
// (functions/functions/legalHolds.js; docs/LEGAL_HOLD_WORKFLOW.md), local only:
//  - Admin-only (device-bound Admin session), reason required both ways;
//  - the hold, its history entry and the audit-log entry are one transaction;
//  - clients can never set or clear a hold (rules);
//  - the DRAFT retention sweeps skip held records — including a hold placed
//    after the sweep listed the record. Nothing here is scheduled or deployed.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { connectFirestoreEmulator, doc, getFirestore, setDoc, updateDoc } from 'firebase/firestore'
import { seedDevice, seedSession, withProof } from './adminTestAuth.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
process.env.GCLOUD_PROJECT = PROJECT
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` })

const fns = require(path.join(FUNCTIONS, 'index.js'))
const admin = require('firebase-admin')
const db = admin.firestore()
const { Timestamp, FieldValue } = admin.firestore
const retention = require(path.join(FUNCTIONS, 'retentionDraft.js'))
const { makeLegalHolds, REASON_MIN, REASON_MAX } = require(path.join(FUNCTIONS, 'legalHolds.js'))

const DAY = 24 * 60 * 60 * 1000
const REASON = 'Appeal received from the student on 2026-11-20'
const apps = []
function as(uid) {
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `lh-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return c
}
const data = async (p) => (await db.doc(p).get()).data()
const audit = async (targetId) => (await db.collection('moderationActions').where('targetId', '==', targetId).get()).docs.map((d) => d.data())
function fakeBucket(initial) {
  const files = new Set(initial)
  return {
    files,
    file: (name) => ({ delete: async () => { if (!files.has(name)) { const e = new Error('No such object'); e.code = 404; throw e } files.delete(name) } })
  }
}

let now, DEV, SESSION
const call = (name, payload = {}, { token = SESSION, key = DEV.privateKey } = {}) =>
  fns[name].run({ data: withProof({ sessionToken: token, ...payload }, key), auth: { uid: 'admin-uid' }, rawRequest: { headers: {} } })

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  now = Date.now()
  DEV = await seedDevice(db, Timestamp, { uid: 'admin-uid' })
  SESSION = await seedSession(db, Timestamp, { uid: 'admin-uid', deviceId: DEV.deviceId })
  await db.doc('users/ana').set({ displayName: 'Ana', verifiedCampus: true })
  await db.doc('verificationRequests/v1').set({ uid: 'ana', status: 'approved', reviewedAt: Timestamp.fromMillis(now - 200 * DAY), createdAt: Timestamp.fromMillis(now - 201 * DAY), documentPath: 'verificationDocuments/ana/id.jpg' })
  await db.doc('verificationRequests/vp').set({ uid: 'ana', status: 'pending', createdAt: Timestamp.fromMillis(now - DAY), documentPath: 'verificationDocuments/ana/id2.jpg' })
  await db.doc('profilePhotoSubmissions/p1').set({ uid: 'ana', target: 'photo', status: 'rejected', reviewedAt: Timestamp.fromMillis(now - 120 * DAY), createdAt: Timestamp.fromMillis(now - 121 * DAY), reviewPath: 'photoReviews/ana/p1.jpg' })
  await db.doc('profilePhotoSubmissions/pp').set({ uid: 'ana', target: 'photo', status: 'pending', createdAt: Timestamp.fromMillis(now - DAY), reviewPath: 'photoReviews/ana/pp.jpg' })
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await admin.app().delete().catch(() => {}) })

describe('authorization', () => {
  test('no session / unknown session token is refused and changes nothing', async () => {
    await expect(fns.adminSetRecordHold.run({ data: { kind: 'verification', recordId: 'v1', hold: true, reason: REASON }, auth: { uid: 'admin-uid' }, rawRequest: { headers: {} } })).rejects.toBeTruthy()
    await expect(call('adminSetRecordHold', { kind: 'verification', recordId: 'v1', hold: true, reason: REASON }, { token: 'f'.repeat(64) })).rejects.toBeTruthy()
    await expect(fns.adminListRecordHolds.run({ data: {}, auth: { uid: 'admin-uid' }, rawRequest: { headers: {} } })).rejects.toBeTruthy()
    expect((await data('verificationRequests/v1')).legalHold).toBeUndefined()
    expect(await audit('v1')).toHaveLength(0)
  })
  test('a request signed by a different device key is refused', async () => {
    const other = await seedDevice(db, Timestamp, { uid: 'admin-uid' })
    await expect(call('adminSetRecordHold', { kind: 'verification', recordId: 'v1', hold: true, reason: REASON }, { key: other.privateKey })).rejects.toBeTruthy()
    expect((await data('verificationRequests/v1')).legalHold).toBeUndefined()
  })
  test('clients — even the record owner — can never set or clear a hold (rules)', async () => {
    const ana = as('ana')
    await expect(updateDoc(doc(ana, 'verificationRequests/v1'), { legalHold: false })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(updateDoc(doc(ana, 'profilePhotoSubmissions/p1'), { legalHold: true })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(setDoc(doc(ana, 'profilePhotoSubmissions/new'), { uid: 'ana', legalHold: false })).rejects.toMatchObject({ code: 'permission-denied' })
  })
})

describe('validation', () => {
  test.each([
    [{ kind: 'users', recordId: 'v1', hold: true, reason: REASON }, 'invalid-argument'],
    [{ kind: 'verification', recordId: '../x', hold: true, reason: REASON }, 'invalid-argument'],
    [{ kind: 'verification', recordId: 'v1', hold: 'yes', reason: REASON }, 'invalid-argument'],
    [{ kind: 'verification', recordId: 'v1', hold: true, reason: 'short' }, 'invalid-argument'],
    [{ kind: 'verification', recordId: 'v1', hold: true, reason: 'x'.repeat(REASON_MAX + 1) }, 'invalid-argument'],
    [{ kind: 'verification', recordId: 'v1', hold: true, reason: ' '.repeat(REASON_MIN + 5) }, 'invalid-argument'],
    [{ kind: 'verification', recordId: 'missing', hold: true, reason: REASON }, 'not-found']
  ])('%o → %s', async (payload, code) => {
    await expect(call('adminSetRecordHold', payload)).rejects.toMatchObject({ code })
    expect(await audit(payload.recordId)).toHaveLength(0)
  })
})

describe('place / release, with history and audit trail', () => {
  test('placing a hold records it on the record and in the audit log', async () => {
    await expect(call('adminSetRecordHold', { kind: 'verification', recordId: 'v1', hold: true, reason: `  ${REASON}  ` })).resolves.toEqual({ kind: 'verification', recordId: 'v1', legalHold: true })
    const r = await data('verificationRequests/v1')
    expect(r).toMatchObject({ legalHold: true, legalHoldReason: REASON, legalHoldSetBy: 'admin-uid', status: 'approved', documentPath: 'verificationDocuments/ana/id.jpg' })
    expect(r.legalHoldHistory).toEqual([expect.objectContaining({ action: 'placed', byAdminUid: 'admin-uid', reason: REASON })])
    const log = await audit('v1')
    expect(log).toEqual([expect.objectContaining({ adminUid: 'admin-uid', action: 'legal_hold_placed', targetType: 'verification', targetUid: 'ana', reason: REASON, viaAdminSession: true })])
  })
  test('placing twice / releasing a record that is not held is refused, with no extra audit entry', async () => {
    await expect(call('adminSetRecordHold', { kind: 'photoReview', recordId: 'p1', hold: false, reason: REASON })).rejects.toMatchObject({ code: 'failed-precondition' })
    await call('adminSetRecordHold', { kind: 'photoReview', recordId: 'p1', hold: true, reason: REASON })
    await expect(call('adminSetRecordHold', { kind: 'photoReview', recordId: 'p1', hold: true, reason: REASON })).rejects.toMatchObject({ code: 'failed-precondition' })
    expect(await audit('p1')).toHaveLength(1)
  })
  test('release keeps the history and logs the release reason; the record itself is untouched', async () => {
    await call('adminSetRecordHold', { kind: 'photoReview', recordId: 'p1', hold: true, reason: REASON })
    await call('adminSetRecordHold', { kind: 'photoReview', recordId: 'p1', hold: false, reason: 'Appeal closed, decision upheld' })
    const s = await data('profilePhotoSubmissions/p1')
    expect(s).toMatchObject({ legalHold: false, legalHoldReleasedBy: 'admin-uid', status: 'rejected', reviewPath: 'photoReviews/ana/p1.jpg' })
    expect(s.legalHoldHistory.map((h) => h.action)).toEqual(['placed', 'released'])
    expect((await audit('p1')).map((a) => a.action).sort()).toEqual(['legal_hold_placed', 'legal_hold_released'])
  })
  test('history is capped (50) — the audit log keeps every entry', async () => {
    const holds = makeLegalHolds({ db, FieldValue, HttpsError: class extends Error { constructor(code, m) { super(m); this.code = code } } })
    for (let i = 0; i < 26; i++) {
      await holds.setHold({ adminUid: 'admin-uid', kind: 'photoReview', recordId: 'p1', hold: true, reason: REASON })
      await holds.setHold({ adminUid: 'admin-uid', kind: 'photoReview', recordId: 'p1', hold: false, reason: REASON })
    }
    expect((await data('profilePhotoSubmissions/p1')).legalHoldHistory).toHaveLength(50)
    expect(await audit('p1')).toHaveLength(52)
  }, 60000)
  test('list: only records on hold, both kinds, newest first; released ones drop out', async () => {
    await call('adminSetRecordHold', { kind: 'verification', recordId: 'v1', hold: true, reason: REASON })
    await new Promise((r) => setTimeout(r, 5))
    await call('adminSetRecordHold', { kind: 'photoReview', recordId: 'p1', hold: true, reason: REASON })
    let { items } = await call('adminListRecordHolds')
    expect(items.map((h) => `${h.kind}:${h.id}`)).toEqual(['photoReview:p1', 'verification:v1'])
    expect(items[0]).toMatchObject({ uid: 'ana', status: 'rejected', reason: REASON, setBy: 'admin-uid' })
    expect((await call('adminListRecordHolds', { kind: 'verification' })).items).toHaveLength(1)
    await call('adminSetRecordHold', { kind: 'verification', recordId: 'v1', hold: false, reason: REASON })
    ;({ items } = await call('adminListRecordHolds'))
    expect(items.map((h) => h.id)).toEqual(['p1'])
    await expect(call('adminListRecordHolds', { kind: 'users' })).rejects.toMatchObject({ code: 'invalid-argument' })
  })
  test('the review queues show the hold state', async () => {
    await call('adminSetRecordHold', { kind: 'verification', recordId: 'vp', hold: true, reason: REASON })
    await call('adminSetRecordHold', { kind: 'photoReview', recordId: 'pp', hold: true, reason: REASON })
    const { requests } = await call('adminListVerificationRequests')
    expect(requests.find((r) => r.id === 'vp')).toMatchObject({ legalHold: true, legalHoldReason: REASON })
    const { items } = await call('adminListPhotoSubmissions', { status: 'pending' })
    expect(items.find((i) => i.id === 'pp')).toMatchObject({ legalHold: true, legalHoldReason: REASON })
  })
})

describe('achievement certificates are preserved (owner decision 2026-11-29; pending legal review)', () => {
  test('both draft sweeps, run for real, leave certificate files and records untouched — even very old, rejected ones', async () => {
    const cert = 'achievementCertificates/ana/s1/1700000000000-cert.pdf'
    await db.doc('users/ana/achievementSubmissions/s1').set({ status: 'rejected', documentPath: cert, submittedAt: Timestamp.fromMillis(now - 400 * DAY), reviewedAt: Timestamp.fromMillis(now - 399 * DAY) })
    await db.doc('users/ana/verifiedAchievements/a1').set({ title: 'Hackathon winner', documentPath: 'achievementCertificates/ana/a1/cert.pdf', verifiedAt: Timestamp.fromMillis(now - 400 * DAY) })
    // A malformed verification record pointing at a certificate must not reach it either.
    await db.doc('verificationRequests/v3').set({ uid: 'ana', status: 'rejected', reviewedAt: Timestamp.fromMillis(now - 300 * DAY), documentPath: cert })
    const bucket = fakeBucket([cert, 'achievementCertificates/ana/a1/cert.pdf', 'verificationDocuments/ana/id.jpg', 'photoReviews/ana/p1.jpg'])
    await retention.makeVerificationDocRetention({ db, bucket, FieldValue, now: () => now }).run({ dryRun: false, confirm: retention.CONFIRM_VERIFICATION })
    await retention.makePhotoReviewRetention({ db, bucket, now: () => now }).run({ dryRun: false, confirm: retention.CONFIRM_PHOTO })
    expect(bucket.files.has(cert)).toBe(true)
    expect(bucket.files.has('achievementCertificates/ana/a1/cert.pdf')).toBe(true)
    expect((await db.doc('users/ana/achievementSubmissions/s1').get()).exists).toBe(true)
    expect((await db.doc('users/ana/verifiedAchievements/a1').get()).exists).toBe(true)
    expect(bucket.files.has('verificationDocuments/ana/id.jpg')).toBe(false) // the sweep did run (unheld, 200 days old)
  })
})

describe('deletion safeguards in the DRAFT retention sweeps (not scheduled)', () => {
  test('a held verification record keeps its documents; an unheld one is eligible', async () => {
    await db.doc('verificationRequests/v2').set({ uid: 'ana', status: 'rejected', reviewedAt: Timestamp.fromMillis(now - 200 * DAY), documentPath: 'verificationDocuments/ana/v2.jpg' })
    await call('adminSetRecordHold', { kind: 'verification', recordId: 'v1', hold: true, reason: REASON })
    const bucket = fakeBucket(['verificationDocuments/ana/id.jpg', 'verificationDocuments/ana/v2.jpg'])
    const r = await retention.makeVerificationDocRetention({ db, bucket, FieldValue, now: () => now }).run({ dryRun: false, confirm: retention.CONFIRM_VERIFICATION })
    expect(r.skippedHold).toBe(1)
    expect(r.eligible.map((e) => e.id)).toEqual(['v2'])
    expect(bucket.files.has('verificationDocuments/ana/id.jpg')).toBe(true)
    expect(bucket.files.has('verificationDocuments/ana/v2.jpg')).toBe(false)
    expect((await data('verificationRequests/v1')).documentPath).toBe('verificationDocuments/ana/id.jpg')
  })
  test('a hold placed AFTER the sweep listed the record still wins (re-read before delete)', async () => {
    const bucket = fakeBucket(['verificationDocuments/ana/id.jpg'])
    // The listing query returns v1 unheld, then an Admin places the hold before the sweep deletes.
    const racingDb = {
      // The sweep claims each record in a transaction (Phase 2E): use the real one.
      runTransaction: (fn) => db.runTransaction(fn),
      collection: (name) => ({
        where: (...w) => ({
          limit: (n) => ({
            get: async () => {
              const snap = await db.collection(name).where(...w).limit(n).get()
              await call('adminSetRecordHold', { kind: 'verification', recordId: 'v1', hold: true, reason: REASON })
              return snap
            }
          })
        })
      })
    }
    const r = await retention.makeVerificationDocRetention({ db: racingDb, bucket, FieldValue, now: () => now }).run({ dryRun: false, confirm: retention.CONFIRM_VERIFICATION })
    expect(r.eligible.map((e) => e.id)).toEqual(['v1']) // listed before the hold…
    expect(r.deletedFiles).toBe(0) // …but nothing deleted
    expect(r.skippedHold).toBe(1)
    expect(bucket.files.has('verificationDocuments/ana/id.jpg')).toBe(true)
    expect(await data('verificationRequests/v1')).toMatchObject({ legalHold: true, documentPath: 'verificationDocuments/ana/id.jpg' })
  })
  test('a held photo-review record is not deleted; after release it becomes eligible again (dry run)', async () => {
    await call('adminSetRecordHold', { kind: 'photoReview', recordId: 'p1', hold: true, reason: REASON })
    const bucket = fakeBucket(['photoReviews/ana/p1.jpg'])
    const sweep = retention.makePhotoReviewRetention({ db, bucket, now: () => now })
    const r = await sweep.run({ dryRun: false, confirm: retention.CONFIRM_PHOTO })
    expect(r).toMatchObject({ skippedHold: 1, deleted: 0 })
    expect((await db.doc('profilePhotoSubmissions/p1').get()).exists).toBe(true)
    await call('adminSetRecordHold', { kind: 'photoReview', recordId: 'p1', hold: false, reason: 'Appeal closed, decision upheld' })
    const dry = await sweep.run()
    expect(dry.eligible.map((e) => e.id)).toEqual(['p1'])
    expect((await db.doc('profilePhotoSubmissions/p1').get()).exists).toBe(true) // dry run deletes nothing
  })
})
