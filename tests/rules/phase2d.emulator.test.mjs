// Phase 2D — pre-deployment safety fixes, against the Firestore emulator:
//  F6  account deletion never deletes a verification record on legal hold (or
//      its files); releasing the hold later completes the owner's deletion;
//  F8  evidence holds use the unified legal-hold path (reason + atomic audit),
//      and the 180-day evidence purge can't race a hold;
//  F10 the stale-ring backstop doesn't send "Missed call" for old calls; the
//      read-only retention preview counts without writing.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { seedDevice, seedSession, withProof } from './adminTestAuth.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const SCRIPTS = path.join(here, '..', '..', 'functions', 'scripts')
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
const { makeAccountDeletion } = require(path.join(FUNCTIONS, 'accountDeletion.js'))
const { makeLegalHolds } = require(path.join(FUNCTIONS, 'legalHolds.js'))
const { makeModerationEvidence } = require(path.join(FUNCTIONS, 'moderationEvidence.js'))
const { makeNotificationTriggers, MISSED_CALL_NOTIFY_MAX_AGE_MS } = require(path.join(FUNCTIONS, 'notifications', 'triggers.js'))
const { preview } = require(path.join(SCRIPTS, 'retention-preview.cjs'))

class HttpsError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details } }
const DAY = 24 * 60 * 60 * 1000
const REASON = 'Appeal received from the student on 2026-11-20'
const data = async (p) => (await db.doc(p).get()).data()
const exists = async (p) => (await db.doc(p).get()).exists
const auditFor = async (targetId) => (await db.collection('moderationActions').where('targetId', '==', targetId).get()).docs.map((d) => d.data())

/** Fake bucket for both account deletion (getFiles by prefix) and holds (file().delete). */
function fakeBucket(names) {
  const files = new Set(names)
  const remove = async (name) => { files.delete(name) }
  return {
    files,
    async getFiles({ prefix }) { return [[...files].filter((n) => n.startsWith(prefix)).map((name) => ({ name, delete: () => remove(name) }))] },
    file: (name) => ({ delete: () => remove(name) })
  }
}
function fakeAuth({ failOnce = false } = {}) {
  const deleted = []
  let failed = false
  return {
    deleted,
    async deleteUser(uid) { if (failOnce && !failed) { failed = true; throw new Error('auth backend unavailable') } deleted.push(uid) },
    async getUser(uid) { if (deleted.includes(uid)) { const e = new Error('no user record'); e.code = 'auth/user-not-found'; throw e } return { uid } }
  }
}
const freshAuth = (uid) => ({ auth: { uid, token: { auth_time: Math.floor(Date.now() / 1000) - 30 } }, data: {} })

let DEV, SESSION
const call = (name, payload = {}) => fns[name].run({ data: withProof({ sessionToken: SESSION, ...payload }, DEV.privateKey), auth: { uid: 'admin-uid' }, rawRequest: { headers: {} } })
const holds = (bucket = null) => makeLegalHolds({ db, FieldValue, HttpsError, bucket })

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  DEV = await seedDevice(db, Timestamp, { uid: 'admin-uid' })
  SESSION = await seedSession(db, Timestamp, { uid: 'admin-uid', deviceId: DEV.deviceId })
})
afterAll(async () => { await admin.app().delete().catch(() => {}) })

describe('F6: account deletion respects legal holds on verification records', () => {
  const FILES = ['verificationDocuments/bob/held.jpg', 'verificationDocuments/bob/old.jpg', 'studentIds/bob', 'profileImages/bob', 'verificationDocuments/alice/a.jpg']
  beforeEach(async () => {
    await db.doc('users/bob').set({ displayName: 'Bob' })
    await db.doc('verificationRequests/vHeld').set({ uid: 'bob', status: 'rejected', documentPath: 'verificationDocuments/bob/held.jpg', idCardUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/studentIds%2Fbob?alt=media' })
    await db.doc('verificationRequests/vOld').set({ uid: 'bob', status: 'approved', documentPath: 'verificationDocuments/bob/old.jpg' })
    await db.doc('verificationRequests/vAlice').set({ uid: 'alice', status: 'pending', documentPath: 'verificationDocuments/alice/a.jpg' })
    await call('adminSetRecordHold', { kind: 'verification', recordId: 'vHeld', hold: true, reason: REASON })
  })

  test('the held record and its files are kept, marked and audit-logged; everything else of the user is deleted', async () => {
    const bucket = fakeBucket(FILES)
    const res = await makeAccountDeletion({ db, bucket, auth: fakeAuth(), FieldValue, HttpsError }).handle(freshAuth('bob'))
    expect(res.ok).toBe(true)
    expect(await exists('verificationRequests/vOld')).toBe(false)
    expect(await data('verificationRequests/vHeld')).toMatchObject({ legalHold: true, uid: 'bob', ownerAccountDeletedAtMs: expect.any(Number) })
    expect(bucket.files.has('verificationDocuments/bob/held.jpg')).toBe(true)
    expect(bucket.files.has('studentIds/bob')).toBe(true) // referenced by the held record
    expect(bucket.files.has('verificationDocuments/bob/old.jpg')).toBe(false)
    expect(bucket.files.has('profileImages/bob')).toBe(false)
    expect(bucket.files.has('verificationDocuments/alice/a.jpg')).toBe(true) // never another user's
    expect(await exists('verificationRequests/vAlice')).toBe(true)
    // The user's app isn't told which record was held (decision D9); the server-only job record is.
    expect(res.counts).not.toHaveProperty('retainedUnderLegalHold')
    expect((await data('accountDeletions/bob')).counts.retainedUnderLegalHold).toEqual(['vHeld'])
    const kept = (await auditFor('vHeld')).filter((a) => a.action === 'account_deletion_kept_for_legal_hold')
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ targetUid: 'bob', targetType: 'verification', viaAdminSession: false })
  })

  test('a retried deletion (failed at the last step) keeps the record and writes no second audit entry', async () => {
    const bucket = fakeBucket(FILES)
    const auth = fakeAuth({ failOnce: true })
    const engine = makeAccountDeletion({ db, bucket, auth, FieldValue, HttpsError })
    await expect(engine.handle(freshAuth('bob'))).rejects.toMatchObject({ code: 'internal' })
    await expect(engine.handle(freshAuth('bob'))).resolves.toMatchObject({ ok: true })
    expect(await exists('verificationRequests/vHeld')).toBe(true)
    expect((await auditFor('vHeld')).filter((a) => a.action === 'account_deletion_kept_for_legal_hold')).toHaveLength(1)
  })

  test('a hold placed after the deletion listed the records still wins (each record re-read in its own transaction)', async () => {
    let listed = 0
    const racing = new Proxy(db, {
      get(target, prop) {
        if (prop !== 'collection') { const v = target[prop]; return typeof v === 'function' ? v.bind(target) : v }
        return (name) => {
          const real = target.collection(name)
          if (name !== 'verificationRequests') return real
          return new Proxy(real, {
            get(t, p) {
              if (p !== 'where') { const v = t[p]; return typeof v === 'function' ? v.bind(t) : v }
              return (...w) => {
                const q = t.where(...w)
                return new Proxy(q, {
                  get(qt, qp) {
                    if (qp !== 'get') { const v = qt[qp]; return typeof v === 'function' ? v.bind(qt) : v }
                    return async () => {
                      const snap = await qt.get()
                      if (listed++ === 0) await call('adminSetRecordHold', { kind: 'verification', recordId: 'vOld', hold: true, reason: REASON })
                      return snap
                    }
                  }
                })
              }
            }
          })
        }
      }
    })
    const bucket = fakeBucket(FILES)
    await makeAccountDeletion({ db: racing, bucket, auth: fakeAuth(), FieldValue, HttpsError }).handle(freshAuth('bob'))
    expect(await data('verificationRequests/vOld')).toMatchObject({ legalHold: true, ownerAccountDeletedAtMs: expect.any(Number) })
    expect(bucket.files.has('verificationDocuments/bob/old.jpg')).toBe(true)
  })

  test('releasing the hold afterwards completes the deletion: the record and its own files go; a file another held record uses stays', async () => {
    await db.doc('verificationRequests/vHeld2').set({ uid: 'bob', status: 'approved', idCardUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/studentIds%2Fbob?alt=media' })
    await call('adminSetRecordHold', { kind: 'verification', recordId: 'vHeld2', hold: true, reason: REASON })
    const bucket = fakeBucket(FILES)
    await makeAccountDeletion({ db, bucket, auth: fakeAuth(), FieldValue, HttpsError }).handle(freshAuth('bob'))
    const listed = (await holds().listHolds({ kind: 'verification' })).items
    expect(listed.every((h) => h.ownerAccountDeleted)).toBe(true)

    const r = await holds(bucket).setHold({ adminUid: 'admin-uid', kind: 'verification', recordId: 'vHeld', hold: false, reason: 'Appeal closed, decision upheld' })
    expect(r).toMatchObject({ legalHold: false, recordDeleted: true, filesNotDeleted: 0 })
    expect(await exists('verificationRequests/vHeld')).toBe(false)
    expect(bucket.files.has('verificationDocuments/bob/held.jpg')).toBe(false)
    expect(bucket.files.has('studentIds/bob')).toBe(true) // vHeld2 still holds it
    const rel = (await auditFor('vHeld')).find((a) => a.action === 'legal_hold_released')
    expect(rel).toMatchObject({ completedAccountDeletion: true, adminUid: 'admin-uid', reason: 'Appeal closed, decision upheld' })

    await holds(bucket).setHold({ adminUid: 'admin-uid', kind: 'verification', recordId: 'vHeld2', hold: false, reason: 'Second matter closed as well' })
    expect(await exists('verificationRequests/vHeld2')).toBe(false)
    expect(bucket.files.has('studentIds/bob')).toBe(false)
  })

  test('without any hold, account deletion behaves exactly as before (all verification records and files deleted)', async () => {
    await call('adminSetRecordHold', { kind: 'verification', recordId: 'vHeld', hold: false, reason: 'Released before the deletion' })
    const bucket = fakeBucket(FILES)
    await makeAccountDeletion({ db, bucket, auth: fakeAuth(), FieldValue, HttpsError }).handle(freshAuth('bob'))
    expect(await exists('verificationRequests/vHeld')).toBe(false)
    expect(await exists('verificationRequests/vOld')).toBe(false)
    expect([...bucket.files].filter((n) => n.includes('bob'))).toEqual([])
  })
})

describe('F8: evidence holds use the unified legal-hold workflow', () => {
  const seedCase = (id, extra = {}) => db.doc(`moderationEvidence/${id}`).set({ caseId: id, targetType: 'post', targetId: 'p1', ownerUid: 'alice', media: [{ path: `moderationEvidence/${id}/0-a.jpg` }], createdAtMs: Date.now() - 200 * DAY, retainUntilMs: Date.now() - 20 * DAY, legalHold: false, status: 'active', ...extra })

  test('adminSetEvidenceHold now needs a reason; the hold, its history and the audit entry are written together', async () => {
    await seedCase('case-1')
    await expect(call('adminSetEvidenceHold', { caseId: 'case-1', hold: true })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(call('adminSetEvidenceHold', { caseId: 'case-1', hold: true, reason: 'short' })).rejects.toMatchObject({ code: 'invalid-argument' })
    expect((await data('moderationEvidence/case-1')).legalHold).toBe(false)
    expect(await auditFor('case-1')).toHaveLength(0)

    await expect(call('adminSetEvidenceHold', { caseId: 'case-1', hold: true, reason: 'Police request, reference 42' })).resolves.toEqual({ ok: true })
    const e = await data('moderationEvidence/case-1')
    expect(e).toMatchObject({ legalHold: true, legalHoldReason: 'Police request, reference 42', legalHoldSetBy: 'admin-uid' })
    expect(e.legalHoldHistory).toHaveLength(1)
    expect(await auditFor('case-1')).toEqual([expect.objectContaining({ action: 'evidence_hold_set', targetType: 'moderationEvidence', targetUid: 'alice', reason: 'Police request, reference 42', viaAdminSession: true })])
    await expect(call('adminSetEvidenceHold', { caseId: 'case-1', hold: true, reason: 'Police request, reference 42' })).rejects.toMatchObject({ code: 'failed-precondition' })
    await expect(call('adminSetEvidenceHold', { caseId: 'nope', hold: true, reason: 'Police request, reference 42' })).rejects.toMatchObject({ code: 'not-found' })
    // The Legal holds page lists evidence holds too, through the same endpoint.
    expect((await call('adminListRecordHolds', {})).items.map((h) => `${h.kind}:${h.id}`)).toEqual(['evidence:case-1'])
    await call('adminSetRecordHold', { kind: 'evidence', recordId: 'case-1', hold: false, reason: 'Police matter closed' })
    expect((await auditFor('case-1')).map((a) => a.action).sort()).toEqual(['evidence_hold_released', 'evidence_hold_set'])
  })

  test('the purge re-reads each case: a hold placed after the listing still wins', async () => {
    await seedCase('case-2')
    const bucket = fakeBucket(['moderationEvidence/case-2/0-a.jpg'])
    const racing = new Proxy(db, {
      get(target, prop) {
        if (prop !== 'collection') { const v = target[prop]; return typeof v === 'function' ? v.bind(target) : v }
        return (name) => ({
          ...target.collection(name),
          doc: (id) => target.collection(name).doc(id),
          where: (...w) => ({
            limit: (n) => ({
              get: async () => {
                const snap = await target.collection(name).where(...w).limit(n).get()
                await holds().setHold({ adminUid: 'admin-uid', kind: 'evidence', recordId: 'case-2', hold: true, reason: REASON })
                return snap
              }
            })
          })
        })
      }
    })
    const r = await makeModerationEvidence({ db: racing, bucket }).cleanupExpired()
    expect(r).toEqual({ deleted: 0, held: 1 })
    expect(await exists('moderationEvidence/case-2')).toBe(true)
    expect(bucket.files.has('moderationEvidence/case-2/0-a.jpg')).toBe(true)
  })

  test('a case whose purge has started can no longer be held; unheld expired cases are purged', async () => {
    await seedCase('case-3', { purgeStartedAtMs: Date.now() - 1000 })
    await expect(holds().setHold({ adminUid: 'admin-uid', kind: 'evidence', recordId: 'case-3', hold: true, reason: REASON })).rejects.toMatchObject({ code: 'failed-precondition' })
    await seedCase('case-4')
    const bucket = fakeBucket(['moderationEvidence/case-3/0-a.jpg', 'moderationEvidence/case-4/0-a.jpg'])
    expect(await makeModerationEvidence({ db, bucket }).cleanupExpired()).toEqual({ deleted: 2, held: 0 })
    expect(bucket.files.size).toBe(0)
  })
})

describe('F10: first-run safety of the scheduled jobs', () => {
  function fakeEngine() {
    const calls = { notify: [], cancelRing: [] }
    return { calls, notify: async (x) => { calls.notify.push(x) }, cancelRing: async (x) => { calls.cancelRing.push(x) }, ringCall: async () => {} }
  }
  test('a call stuck "ringing" for long is closed WITHOUT a "Missed call" notification; a recent one still notifies', async () => {
    const nowMs = Date.now()
    const engine = fakeEngine()
    const t = makeNotificationTriggers({ db, engine, now: () => nowMs })
    const old = { status: 'missed', callerUid: 'a', calleeUid: 'b', createdAt: Timestamp.fromMillis(nowMs - MISSED_CALL_NOTIFY_MAX_AGE_MS - 60_000) }
    await t.onCallUpdated({ before: { ...old, status: 'ringing' }, after: old, params: { callId: 'c-old' } })
    expect(engine.calls.cancelRing).toHaveLength(1) // the ring is still cancelled
    expect(engine.calls.notify).toHaveLength(0)
    const recent = { status: 'missed', callerUid: 'a', calleeUid: 'b', createdAt: Timestamp.fromMillis(nowMs - 3 * 60_000) }
    await t.onCallUpdated({ before: { ...recent, status: 'ringing' }, after: recent, params: { callId: 'c-new' } })
    expect(engine.calls.notify).toEqual([expect.objectContaining({ type: 'call_missed', recipientUid: 'b' })])
  })

  test('the retention preview counts what the first runs would affect, and writes nothing', async () => {
    const nowMs = Date.now()
    await db.doc('stories/s-old').set({ userId: 'a', expiresAt: Timestamp.fromMillis(nowMs - 10 * DAY) })
    await db.doc('stories/s-reported').set({ userId: 'a', expiresAt: Timestamp.fromMillis(nowMs - 10 * DAY) })
    await db.doc('reports/r1').set({ targetType: 'story', targetId: 's-reported', status: 'pending' })
    await db.doc('stories/s-new').set({ userId: 'a', expiresAt: Timestamp.fromMillis(nowMs - DAY) })
    await db.doc('radarLocations/a').set({ updatedAt: Timestamp.fromMillis(nowMs - 2 * 60 * 60 * 1000) })
    await db.doc('moderationEvidence/e1').set({ retainUntilMs: nowMs - DAY, legalHold: true })
    await db.doc('moderationEvidence/e2').set({ retainUntilMs: nowMs - DAY, legalHold: false })
    await db.doc('calls/c1').set({ status: 'ringing', createdAt: Timestamp.fromMillis(nowMs - 30 * DAY) })
    await db.doc('calls/c2').set({ status: 'ringing', createdAt: Timestamp.fromMillis(nowMs - 5 * 60_000) })
    await db.doc('calls/c3').set({ status: 'ringing', createdAt: Timestamp.fromMillis(nowMs - 30_000) })
    const before = (await db.collection('moderationActions').get()).size
    const p = await preview({ db, nowMs })
    expect(p.stories).toMatchObject({ due: 2, keptForPendingReport: 1 })
    expect(p.radar).toEqual({ due: 1 })
    expect(p.evidence).toEqual({ expired: 2, onLegalHold: 1, wouldDelete: 1 })
    expect(p.staleRings).toEqual({ stillRinging: 3, wouldBeMarkedMissed: 2, ofWhichNotifiedAsMissed: 1, ofWhichClosedSilently: 1 })
    expect(p.quarantine).toHaveProperty('skipped')
    // Nothing changed.
    expect(await exists('stories/s-old')).toBe(true)
    expect((await data('calls/c1')).status).toBe('ringing')
    expect((await db.collection('moderationActions').get()).size).toBe(before)
  })
})
